//! Samples from an aligned pair, and choosing which pairs to sample.
//!
//! Each sample is one small patch of the picture as two colours: the develop's (linear light, sRGB primaries) and the
//! camera JPEG's at the same place (linear light, sRGB primaries, negatives kept). Patches are averaged over 3 x 3
//! pixels so single-pixel noise does not reach the tone fit, and are taken only from the usable interior (`align`).
//!
//! The owner's library is thousands of pairs, mostly one camera at a few ISOs, so pairs are chosen stratified by ISO
//! (whole stops), exposure (2 EV bands) and scene (low key, middle, high key): round-robin across the strata, so a
//! thousand frames of one afternoon cannot drown out the rest.

use super::align::{usable, Plane, Shift};
use super::json::Json;
use std::collections::BTreeMap;

/// One patch: develop colour and camera JPEG colour, both linear sRGB primaries.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sample {
    pub dev: [f32; 3],
    pub jpeg: [f32; 3],
}

/// Detail and noise measured on one pair (ratios JPEG ÷ develop; see `fit_detail_noise`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DetailNoise {
    /// Fine, medium and coarse band ratios.
    pub bands: [f64; 3],
    /// Luminance and colour noise ratios.
    pub noise: [f64; 2],
}

/// Everything kept from one pair: no paths, no dates, only an opaque id and the numbers.
#[derive(Clone, Debug, PartialEq)]
pub struct PairSamples {
    /// Opaque id (hash), used for the cache and to split pairs for held-out checks.
    pub id: String,
    pub iso: u32,
    /// Exposure value of the capture at ISO 100, if known.
    pub ev: Option<f32>,
    /// Scene key: 0 low key, 1 middle, 2 high key.
    pub scene: u8,
    /// Share of samples with any JPEG channel clipped (white or black).
    pub clipped: f32,
    pub samples: Vec<Sample>,
    pub detail: Option<DetailNoise>,
}

/// An RGB picture as three planes, linear light.
pub struct Rgb3 {
    pub r: Plane,
    pub g: Plane,
    pub b: Plane,
}

impl Rgb3 {
    pub fn luminance(&self) -> Plane {
        let v = (0..self.r.v.len())
            .map(|i| 0.2126 * self.r.v[i] + 0.7152 * self.g.v[i] + 0.0722 * self.b.v[i])
            .collect();
        Plane::new(self.r.w, self.r.h, v)
    }
}

/// The encoded level (0..1, sRGB transfer) above which a JPEG channel is clipped white, and below which black.
pub const CLIP_HIGH: f64 = 250.0 / 255.0;
pub const CLIP_LOW: f64 = 2.0 / 255.0;

pub fn is_clipped(jpeg_linear: f32) -> bool {
    let e = crate::reference_jpeg::linear_to_srgb(jpeg_linear as f64);
    !(CLIP_LOW..CLIP_HIGH).contains(&e)
}

/// Take up to `target` samples on a regular grid over the usable interior. `jpeg(x, y)` is compared with the develop
/// at `(x + dx, y + dy)`.
pub fn extract(jpeg: &Rgb3, develop: &Rgb3, shift: &Shift, target: usize) -> Vec<Sample> {
    let (w, h) = (jpeg.r.w, jpeg.r.h);
    let step = (((w * h) as f64 / target.max(1) as f64).sqrt().floor() as usize).max(3);
    let mut out = Vec::new();
    let mut y = step / 2;
    while y < h {
        let mut x = step / 2;
        while x < w {
            if usable(x as f32, y as f32, w, h, shift) {
                let mut j = [0f32; 3];
                let mut d = [0f32; 3];
                let mut ok = true;
                'patch: for oy in -1i32..=1 {
                    for ox in -1i32..=1 {
                        let (px, py) = ((x as i32 + ox) as usize, (y as i32 + oy) as usize);
                        let (sx, sy) = (px as f32 + shift.dx, py as f32 + shift.dy);
                        for (c, (jp, dp)) in [(&jpeg.r, &develop.r), (&jpeg.g, &develop.g), (&jpeg.b, &develop.b)].iter().enumerate() {
                            match dp.bilinear(sx, sy) {
                                Some(v) => {
                                    d[c] += v / 9.0;
                                    j[c] += jp.at(px, py) / 9.0;
                                }
                                None => {
                                    ok = false;
                                    break 'patch;
                                }
                            }
                        }
                    }
                }
                if ok {
                    out.push(Sample { dev: d, jpeg: j });
                }
            }
            x += step;
        }
        y += step;
    }
    out
}

/// Scene key from the develop's samples: median log brightness below −4 stops is low key, above −1.5 high key.
pub fn scene_key(samples: &[Sample]) -> u8 {
    let mut l: Vec<f32> = samples
        .iter()
        .map(|s| (0.2126 * s.dev[0] + 0.7152 * s.dev[1] + 0.0722 * s.dev[2]).max(1e-5).log2())
        .collect();
    if l.is_empty() {
        return 1;
    }
    l.sort_by(|a, b| a.total_cmp(b));
    let m = l[l.len() / 2];
    if m < -4.0 { 0 } else if m > -1.5 { 2 } else { 1 }
}

/// Exposure value at ISO 100 from aperture, shutter time and ISO.
pub fn ev100(f_number: f64, exposure_time: f64, iso: u32) -> Option<f32> {
    if f_number <= 0.0 || exposure_time <= 0.0 || iso == 0 {
        return None;
    }
    Some(((f_number * f_number / exposure_time).log2() - (iso as f64 / 100.0).log2()) as f32)
}

/// What stratification needs about a pair before it is sampled.
#[derive(Clone, Debug)]
pub struct PairInfo {
    pub id: String,
    pub iso: u32,
    pub ev: Option<f32>,
    pub scene: u8,
}

/// Choose up to `budget` pairs, round-robin across ISO / exposure / scene strata. Deterministic: within a stratum
/// pairs are taken in id order.
pub fn stratify(pairs: &[PairInfo], budget: usize) -> Vec<String> {
    let mut strata: BTreeMap<(i32, i32, u8), Vec<&PairInfo>> = BTreeMap::new();
    for p in pairs {
        let iso_stop = ((p.iso.max(1) as f64 / 100.0).log2().round()) as i32;
        let ev_band = p.ev.map(|e| (e / 2.0).floor() as i32).unwrap_or(i32::MIN);
        strata.entry((iso_stop, ev_band, p.scene)).or_default().push(p);
    }
    for v in strata.values_mut() {
        v.sort_by(|a, b| a.id.cmp(&b.id));
    }
    let mut out = Vec::new();
    let mut round = 0;
    while out.len() < budget {
        let mut took = false;
        for v in strata.values() {
            if let Some(p) = v.get(round) {
                out.push(p.id.clone());
                took = true;
                if out.len() == budget {
                    break;
                }
            }
        }
        if !took {
            break;
        }
        round += 1;
    }
    out
}

impl PairSamples {
    pub fn to_json(&self) -> Json {
        let flat = |f: &dyn Fn(&Sample) -> [f32; 3]| -> Json {
            Json::Arr(self.samples.iter().flat_map(|s| f(s)).map(|v| Json::Num(v as f64)).collect())
        };
        Json::obj(vec![
            ("id", Json::Str(self.id.clone())),
            ("iso", Json::Num(self.iso as f64)),
            ("ev", self.ev.map(|e| Json::Num(e as f64)).unwrap_or(Json::Null)),
            ("scene", Json::Num(self.scene as f64)),
            ("clipped", Json::Num(self.clipped as f64)),
            ("dev", flat(&|s| s.dev)),
            ("jpeg", flat(&|s| s.jpeg)),
            (
                "detail",
                self.detail
                    .map(|d| Json::obj(vec![("bands", Json::num_arr(&d.bands)), ("noise", Json::num_arr(&d.noise))]))
                    .unwrap_or(Json::Null),
            ),
        ])
    }

    pub fn from_json(j: &Json) -> Option<PairSamples> {
        let dev = j.get("dev")?.as_f64_vec()?;
        let jpeg = j.get("jpeg")?.as_f64_vec()?;
        if dev.len() != jpeg.len() || dev.len() % 3 != 0 {
            return None;
        }
        let samples = dev
            .chunks_exact(3)
            .zip(jpeg.chunks_exact(3))
            .map(|(d, p)| Sample { dev: [d[0] as f32, d[1] as f32, d[2] as f32], jpeg: [p[0] as f32, p[1] as f32, p[2] as f32] })
            .collect();
        let detail = match j.get("detail") {
            Some(Json::Null) | None => None,
            Some(d) => {
                let b = d.get("bands")?.as_f64_vec()?;
                let n = d.get("noise")?.as_f64_vec()?;
                Some(DetailNoise { bands: [*b.first()?, *b.get(1)?, *b.get(2)?], noise: [*n.first()?, *n.get(1)?] })
            }
        };
        Some(PairSamples {
            id: j.get("id")?.as_str()?.to_string(),
            iso: j.get("iso")?.as_f64()? as u32,
            ev: j.get("ev").and_then(Json::as_f64).map(|e| e as f32),
            scene: j.get("scene")?.as_f64()? as u8,
            clipped: j.get("clipped")?.as_f64()? as f32,
            samples,
            detail,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stratified_choice_spreads_across_iso_exposure_and_scene() {
        // 90 pairs at ISO 100 / one exposure / middle scene, 5 at ISO 6400, 5 high key.
        let mut pairs: Vec<PairInfo> =
            (0..90).map(|i| PairInfo { id: format!("a{i:03}"), iso: 100, ev: Some(12.0), scene: 1 }).collect();
        pairs.extend((0..5).map(|i| PairInfo { id: format!("b{i}"), iso: 6400, ev: Some(8.0), scene: 1 }));
        pairs.extend((0..5).map(|i| PairInfo { id: format!("c{i}"), iso: 100, ev: Some(12.0), scene: 2 }));
        let chosen = stratify(&pairs, 12);
        assert_eq!(chosen.len(), 12);
        assert_eq!(chosen.iter().filter(|id| id.starts_with('b')).count(), 4);
        assert_eq!(chosen.iter().filter(|id| id.starts_with('c')).count(), 4);
        assert_eq!(stratify(&pairs, 12), chosen, "deterministic");
        assert_eq!(stratify(&pairs, 1000).len(), 100);
    }

    #[test]
    fn pair_samples_round_trip_through_json() {
        let p = PairSamples {
            id: "0123abcd".into(),
            iso: 1000,
            ev: Some(9.5),
            scene: 2,
            clipped: 0.02,
            samples: vec![Sample { dev: [0.1, 0.2, 0.3], jpeg: [-0.05, 0.5, 0.25] }],
            detail: Some(DetailNoise { bands: [1.2, 1.1, 1.0], noise: [0.44, 0.19] }),
        };
        let back = PairSamples::from_json(&Json::parse(&p.to_json().to_text()).unwrap()).unwrap();
        assert_eq!(back, p);
    }

    #[test]
    fn exposure_value_and_scene_key() {
        assert!((ev100(8.0, 1.0 / 125.0, 100).unwrap() - 12.97).abs() < 0.01);
        assert_eq!(ev100(0.0, 1.0, 100), None);
        let dark = vec![Sample { dev: [0.01; 3], jpeg: [0.01; 3] }; 5];
        let bright = vec![Sample { dev: [0.6; 3], jpeg: [0.6; 3] }; 5];
        assert_eq!(scene_key(&dark), 0);
        assert_eq!(scene_key(&bright), 2);
    }
}

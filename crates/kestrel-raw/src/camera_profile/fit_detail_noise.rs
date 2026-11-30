//! The camera's sharpening and noise handling, as ratios to the develop and their trend with ISO.
//!
//! Per pair, on the aligned pictures (both in the same tonal domain, i.e. the develop already taken through the fitted
//! tone curve):
//!
//! * detail per band: fine (pixel scale), medium and coarse bands are differences of box blurs (radius 0/1, 1/3,
//!   3/8). On textured areas the JPEG's band is regressed on the develop's, giving how much the camera sharpens (above
//!   1) or smooths (below 1) at that scale;
//! * noise: on flat areas (lowest third of local contrast) the fine band's spread in the JPEG divided by the develop's,
//!   separately for luminance (equal-weight mean of R, G, B) and colour (R − G and B − G).
//!
//! Across pairs each ratio is fitted as a straight line in log ratio against ISO stops (Theil–Sen, so odd frames do not
//! steer it), and reported as its value at ISO 1000 and the factor per ISO stop. On the owner's Nikon Z 8 probe, for
//! example, luminance noise came out at about 0.38 to 0.50 at ISO 1000 changing ×0.80 per stop, colour noise at 0.16 to
//! 0.22 changing ×0.66 to 0.68 per stop, and fine sharpening falling ×0.86 per stop.

use super::align::Plane;
use super::robust::theil_sen;
use super::sample::{DetailNoise, Rgb3};

fn box_blur(p: &Plane, r: usize) -> Plane {
    if r == 0 {
        return p.clone();
    }
    let (w, h) = (p.w, p.h);
    let mut tmp = vec![0f32; w * h];
    for y in 0..h {
        let mut acc = 0f64;
        let row = &p.v[y * w..(y + 1) * w];
        // Running sum with clamped edges.
        for k in 0..=2 * r {
            acc += row[(k as i64 - r as i64).clamp(0, w as i64 - 1) as usize] as f64;
        }
        for x in 0..w {
            tmp[y * w + x] = (acc / (2 * r + 1) as f64) as f32;
            let out = (x as i64 - r as i64).clamp(0, w as i64 - 1) as usize;
            let inn = (x as i64 + r as i64 + 1).clamp(0, w as i64 - 1) as usize;
            acc += row[inn] as f64 - row[out] as f64;
        }
    }
    let mut out = vec![0f32; w * h];
    for x in 0..w {
        let mut acc = 0f64;
        for k in 0..=2 * r {
            acc += tmp[(k as i64 - r as i64).clamp(0, h as i64 - 1) as usize * w + x] as f64;
        }
        for y in 0..h {
            out[y * w + x] = (acc / (2 * r + 1) as f64) as f32;
            let o = (y as i64 - r as i64).clamp(0, h as i64 - 1) as usize;
            let i = (y as i64 + r as i64 + 1).clamp(0, h as i64 - 1) as usize;
            acc += tmp[i * w + x] as f64 - tmp[o * w + x] as f64;
        }
    }
    Plane::new(w, h, out)
}

/// Band radii: fine is the picture minus a radius-1 blur, medium radius 1 minus 3, coarse radius 3 minus 8.
const BANDS: [(usize, usize); 3] = [(0, 1), (1, 3), (3, 8)];

fn band(p: &Plane, (a, b): (usize, usize)) -> Plane {
    let (pa, pb) = (box_blur(p, a), box_blur(p, b));
    Plane::new(p.w, p.h, pa.v.iter().zip(&pb.v).map(|(x, y)| x - y).collect())
}

fn mean3(img: &Rgb3) -> Plane {
    Plane::new(img.r.w, img.r.h, (0..img.r.v.len()).map(|i| (img.r.v[i] + img.g.v[i] + img.b.v[i]) / 3.0).collect())
}
fn diff(a: &Plane, b: &Plane) -> Plane {
    Plane::new(a.w, a.h, a.v.iter().zip(&b.v).map(|(x, y)| x - y).collect())
}

/// Local contrast of the develop (spread of the medium band over a 9 x 9 neighbourhood), for choosing flat and
/// textured areas.
fn activity(lum: &Plane) -> Plane {
    let m = band(lum, (1, 8));
    let sq = Plane::new(m.w, m.h, m.v.iter().map(|v| v * v).collect());
    box_blur(&sq, 4)
}

/// Inner area only (16-pixel border dropped), as indices.
fn interior(w: usize, h: usize) -> impl Iterator<Item = usize> {
    (16..h.saturating_sub(16)).flat_map(move |y| (16..w.saturating_sub(16)).map(move |x| y * w + x))
}

/// Measure detail and noise ratios (JPEG ÷ develop) on one aligned pair in the same tonal domain.
pub fn measure(jpeg: &Rgb3, develop: &Rgb3) -> Option<DetailNoise> {
    let (w, h) = (develop.r.w, develop.r.h);
    if w < 64 || h < 64 || jpeg.r.w != w || jpeg.r.h != h {
        return None;
    }
    let (ld, lj) = (mean3(develop), mean3(jpeg));
    let act = activity(&ld);
    let mut idx: Vec<usize> = interior(w, h).collect();
    if idx.len() < 300 {
        return None;
    }
    idx.sort_by(|a, b| act.v[*a].total_cmp(&act.v[*b]));
    let third = idx.len() / 3;
    let flat = &idx[..third];
    let textured = &idx[idx.len() - third..];

    let mut bands = [1.0; 3];
    for (k, r) in BANDS.iter().enumerate() {
        let (bd, bj) = (band(&ld, *r), band(&lj, *r));
        let (mut dd, mut jd) = (0f64, 0f64);
        for &i in textured {
            dd += (bd.v[i] as f64).powi(2);
            jd += bj.v[i] as f64 * bd.v[i] as f64;
        }
        bands[k] = if dd > 1e-18 { jd / dd } else { 1.0 };
    }

    let spread = |p: &Plane, at: &[usize]| -> f64 {
        let f = band(p, BANDS[0]);
        let n = at.len() as f64;
        let mean = at.iter().map(|i| f.v[*i] as f64).sum::<f64>() / n;
        (at.iter().map(|i| (f.v[*i] as f64 - mean).powi(2)).sum::<f64>() / n).sqrt()
    };
    let ratio = |a: f64, b: f64| if b > 1e-12 { a / b } else { f64::NAN };
    let lum = ratio(spread(&lj, flat), spread(&ld, flat));
    let (crd, cbd) = (diff(&develop.r, &develop.g), diff(&develop.b, &develop.g));
    let (crj, cbj) = (diff(&jpeg.r, &jpeg.g), diff(&jpeg.b, &jpeg.g));
    let col_d = (spread(&crd, flat).powi(2) + spread(&cbd, flat).powi(2)).sqrt();
    let col_j = (spread(&crj, flat).powi(2) + spread(&cbj, flat).powi(2)).sqrt();
    let colour = ratio(col_j, col_d);
    if !lum.is_finite() || !colour.is_finite() {
        return None;
    }
    Some(DetailNoise { bands, noise: [lum, colour] })
}

/// A ratio's trend with ISO: its value at ISO 1000 and the factor per ISO stop.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct IsoTrend {
    pub at_iso_1000: f64,
    pub per_stop: f64,
}

impl IsoTrend {
    pub fn at(&self, iso: f64) -> f64 {
        self.at_iso_1000 * self.per_stop.powf((iso / 1000.0).log2())
    }
}

/// Fit ln(ratio) = a + b·log2(ISO/1000) with Theil–Sen. Needs at least two distinct ISOs.
pub fn iso_trend(points: &[(u32, f64)]) -> Option<IsoTrend> {
    let pts: Vec<(f64, f64)> = points
        .iter()
        .filter(|(iso, r)| *iso > 0 && *r > 0.0 && r.is_finite())
        .map(|(iso, r)| ((*iso as f64 / 1000.0).log2(), r.ln()))
        .collect();
    let distinct = {
        let mut x: Vec<i64> = pts.iter().map(|p| (p.0 * 100.0).round() as i64).collect();
        x.sort();
        x.dedup();
        x.len()
    };
    if distinct < 2 {
        return None;
    }
    let (a, b) = theil_sen(&pts)?;
    Some(IsoTrend { at_iso_1000: a.exp(), per_stop: b.exp() })
}

/// Detail and noise trends across pairs: [fine, medium, coarse] and [luminance noise, colour noise].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DetailNoiseFit {
    pub bands: [IsoTrend; 3],
    pub noise: [IsoTrend; 2],
}

pub fn fit(per_pair: &[(u32, DetailNoise)]) -> Option<DetailNoiseFit> {
    let trend = |f: &dyn Fn(&DetailNoise) -> f64| iso_trend(&per_pair.iter().map(|(iso, d)| (*iso, f(d))).collect::<Vec<_>>());
    Some(DetailNoiseFit {
        bands: [trend(&|d| d.bands[0])?, trend(&|d| d.bands[1])?, trend(&|d| d.bands[2])?],
        noise: [trend(&|d| d.noise[0])?, trend(&|d| d.noise[1])?],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::camera_profile::fit_colour::synth::Rng;

    /// A synthetic pair at one ISO. Left half: flat grey with the develop's noise (luminance noise common to all
    /// channels, colour noise summing to zero); the camera keeps `lum` and `col` of it. Right half: texture, coarse
    /// shapes plus pixel-scale detail the camera scales by `fine`.
    fn pair(rng: &mut Rng, iso: u32, lum: f64, col: f64, fine: f64) -> (Rgb3, Rgb3) {
        let (w, h) = (192usize, 128usize);
        let stops = (iso as f64 / 1000.0).log2();
        let sigma = 0.01 * (2f64).powf(stops / 2.0);
        let mut d = [vec![0f32; w * h], vec![0f32; w * h], vec![0f32; w * h]];
        let mut j = d.clone();
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                if x < w / 2 {
                    let ny = sigma * rng.gauss();
                    let q = [rng.gauss(), rng.gauss(), rng.gauss()].map(|v| v * sigma);
                    let qm = (q[0] + q[1] + q[2]) / 3.0;
                    for c in 0..3 {
                        d[c][i] = (0.4 + ny + q[c] - qm) as f32;
                        j[c][i] = (0.4 + lum * ny + col * (q[c] - qm)) as f32;
                    }
                } else {
                    let coarse = 0.4 + 0.15 * ((x as f64) * 0.11).sin() * ((y as f64) * 0.07).cos();
                    let detail = 0.06 * rng.gauss();
                    for c in 0..3 {
                        d[c][i] = (coarse + detail) as f32;
                        j[c][i] = (coarse + fine * detail) as f32;
                    }
                }
            }
        }
        let mk = |v: [Vec<f32>; 3]| {
            let [r, g, b] = v;
            Rgb3 { r: Plane::new(w, h, r), g: Plane::new(w, h, g), b: Plane::new(w, h, b) }
        };
        (mk(j), mk(d))
    }

    #[test]
    fn recovers_noise_and_sharpening_trends_with_iso() {
        let mut rng = Rng(99);
        let mut per = Vec::new();
        for iso in [250u32, 500, 1000, 2000, 4000, 8000, 12800] {
            for _ in 0..2 {
                let s = (iso as f64 / 1000.0).log2();
                let (j, d) = pair(&mut rng, iso, 0.44 * 0.80f64.powf(s), 0.19 * 0.67f64.powf(s), 1.5 * 0.86f64.powf(s));
                per.push((iso, measure(&j, &d).unwrap()));
            }
        }
        let f = fit(&per).unwrap();
        let [lum, col] = f.noise;
        assert!((lum.at_iso_1000 - 0.44).abs() < 0.03 && (lum.per_stop - 0.80).abs() < 0.02, "{lum:?}");
        assert!((col.at_iso_1000 - 0.19).abs() < 0.02 && (col.per_stop - 0.67).abs() < 0.02, "{col:?}");
        assert!((f.bands[0].per_stop - 0.86).abs() < 0.03, "{:?}", f.bands[0]);
        assert!((f.bands[0].at_iso_1000 - 1.5).abs() < 0.12, "{:?}", f.bands[0]);
        assert!((lum.at(2000.0) / lum.at(1000.0) - lum.per_stop).abs() < 1e-9);
    }

    #[test]
    fn one_iso_gives_no_trend() {
        assert!(iso_trend(&[(1000, 0.4), (1000, 0.5)]).is_none());
    }
}

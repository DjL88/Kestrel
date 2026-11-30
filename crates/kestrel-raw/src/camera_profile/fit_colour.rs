//! The camera's colour: a 3 x 3 matrix before the tone curves, optional per-hue corrections, and the joint fit.
//!
//! The model for one sample, developed colour x (linear, sRGB primaries) in pair p:
//!
//! ```text
//! jpeg_c = T_c( log2((M x)_c) + e_p )        c = R, G, B
//! ```
//!
//! M mixes the develop's colour into the camera's (saturation and hue rendering); each row sums to 1 so neutrals stay
//! neutral and the curves alone carry brightness and white-balance rendering. e_p is the pair's exposure offset
//! (`fit_tone`). The fit alternates: curves given M and offsets, offsets given curves, M given curves (weighted least
//! squares on relative error with Huber weights), until it settles.
//!
//! Some cameras twist particular hues (skies more cyan, skin warmer) in a way no matrix can. Twelve hue sectors, each
//! with a hue shift and a chroma scale in CIELAB, can follow that, but they are only kept if they help on photographs
//! they were not fitted on: the sectors are fitted on half the pairs and must lower the mean CIEDE2000 colour difference
//! on the other half by at least 0.3. Otherwise the profile stays with the simpler matrix.

use super::fit_tone::{fit_curve, Curve, TonePoint};
use super::robust::{huber_weight, mad_scale, pair_weights, weighted_median};
use super::sample::{is_clipped, PairSamples};
use crate::reference_jpeg::{linear_to_srgb, srgb_to_linear};

pub type Mat3 = [[f64; 3]; 3];
pub const IDENTITY: Mat3 = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
/// Number of hue sectors.
pub const SECTORS: usize = 12;
/// The held-out improvement (mean CIEDE2000) hue sectors must bring to be kept.
pub const SECTOR_MIN_GAIN: f64 = 0.3;
/// Alternations of the joint fit.
const ROUNDS: usize = 12;

pub fn mul(m: &Mat3, x: [f64; 3]) -> [f64; 3] {
    [0, 1, 2].map(|r| m[r][0] * x[0] + m[r][1] * x[1] + m[r][2] * x[2])
}

// ---------- CIELAB and CIEDE2000 ----------

/// Linear sRGB (D65) to CIELAB (D65 white).
pub fn lab(rgb: [f64; 3]) -> [f64; 3] {
    let m = [[0.412_456_4, 0.357_576_1, 0.180_437_5], [0.212_672_9, 0.715_152_2, 0.072_175_0], [0.019_333_9, 0.119_192, 0.950_304_1]];
    let xyz = mul(&m, rgb);
    let white = [0.950_47, 1.0, 1.088_83];
    let f = |t: f64| if t > 216.0 / 24389.0 { t.cbrt() } else { (24389.0 / 27.0 * t + 16.0) / 116.0 };
    let (fx, fy, fz) = (f(xyz[0] / white[0]), f(xyz[1] / white[1]), f(xyz[2] / white[2]));
    [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
}

/// CIELAB back to linear sRGB.
pub fn lab_to_linear(l: [f64; 3]) -> [f64; 3] {
    let fy = (l[0] + 16.0) / 116.0;
    let (fx, fz) = (fy + l[1] / 500.0, fy - l[2] / 200.0);
    let inv = |f: f64| if f.powi(3) > 216.0 / 24389.0 { f.powi(3) } else { (116.0 * f - 16.0) * 27.0 / 24389.0 };
    let xyz = [inv(fx) * 0.950_47, inv(fy), inv(fz) * 1.088_83];
    let m = [[3.240_454_2, -1.537_138_5, -0.498_531_4], [-0.969_266, 1.876_010_8, 0.041_556], [0.055_643_4, -0.204_025_9, 1.057_225_2]];
    mul(&m, xyz)
}

/// CIEDE2000 colour difference.
pub fn delta_e00(a: [f64; 3], b: [f64; 3]) -> f64 {
    let (l1, a1, b1) = (a[0], a[1], a[2]);
    let (l2, a2, b2) = (b[0], b[1], b[2]);
    let c1 = (a1 * a1 + b1 * b1).sqrt();
    let c2 = (a2 * a2 + b2 * b2).sqrt();
    let cb = 0.5 * (c1 + c2);
    let g = 0.5 * (1.0 - (cb.powi(7) / (cb.powi(7) + 25f64.powi(7))).sqrt());
    let (a1p, a2p) = ((1.0 + g) * a1, (1.0 + g) * a2);
    let (c1p, c2p) = ((a1p * a1p + b1 * b1).sqrt(), (a2p * a2p + b2 * b2).sqrt());
    let hp = |b: f64, a: f64| {
        if b == 0.0 && a == 0.0 {
            0.0
        } else {
            let h = b.atan2(a).to_degrees();
            if h < 0.0 { h + 360.0 } else { h }
        }
    };
    let (h1p, h2p) = (hp(b1, a1p), hp(b2, a2p));
    let dl = l2 - l1;
    let dc = c2p - c1p;
    let mut dh = 0.0;
    if c1p * c2p != 0.0 {
        dh = h2p - h1p;
        if dh > 180.0 {
            dh -= 360.0;
        } else if dh < -180.0 {
            dh += 360.0;
        }
    }
    let dhh = 2.0 * (c1p * c2p).sqrt() * (dh.to_radians() / 2.0).sin();
    let lbp = 0.5 * (l1 + l2);
    let cbp = 0.5 * (c1p + c2p);
    let hbp = if c1p * c2p == 0.0 {
        h1p + h2p
    } else if (h1p - h2p).abs() <= 180.0 {
        0.5 * (h1p + h2p)
    } else if h1p + h2p < 360.0 {
        0.5 * (h1p + h2p + 360.0)
    } else {
        0.5 * (h1p + h2p - 360.0)
    };
    let t = 1.0 - 0.17 * (hbp - 30.0).to_radians().cos() + 0.24 * (2.0 * hbp).to_radians().cos()
        + 0.32 * (3.0 * hbp + 6.0).to_radians().cos()
        - 0.20 * (4.0 * hbp - 63.0).to_radians().cos();
    let dtheta = 30.0 * (-((hbp - 275.0) / 25.0).powi(2)).exp();
    let rc = 2.0 * (cbp.powi(7) / (cbp.powi(7) + 25f64.powi(7))).sqrt();
    let sl = 1.0 + 0.015 * (lbp - 50.0).powi(2) / (20.0 + (lbp - 50.0).powi(2)).sqrt();
    let sc = 1.0 + 0.045 * cbp;
    let sh = 1.0 + 0.015 * cbp * t;
    let rt = -(2.0 * dtheta).to_radians().sin() * rc;
    ((dl / sl).powi(2) + (dc / sc).powi(2) + (dhh / sh).powi(2) + rt * (dc / sc) * (dhh / sh)).sqrt()
}

// ---------- Hue sectors ----------

/// Per-hue corrections in CIELAB: a hue shift (degrees) and a chroma scale at 12 sector centres (15°, 45°, ...),
/// interpolated around the circle.
#[derive(Clone, Debug, PartialEq)]
pub struct Sectors {
    pub hue_shift_deg: [f64; SECTORS],
    pub chroma_scale: [f64; SECTORS],
}

impl Sectors {
    fn at(&self, h: f64) -> (f64, f64) {
        let width = 360.0 / SECTORS as f64;
        let t = ((h - width / 2.0).rem_euclid(360.0)) / width;
        let i = t.floor() as usize % SECTORS;
        let j = (i + 1) % SECTORS;
        let f = t - t.floor();
        (
            self.hue_shift_deg[i] * (1.0 - f) + self.hue_shift_deg[j] * f,
            self.chroma_scale[i] * (1.0 - f) + self.chroma_scale[j] * f,
        )
    }
    /// Apply to a CIELAB colour. Greys (chroma below 2) are left alone, with a smooth fade up to chroma 8.
    pub fn apply(&self, l: [f64; 3]) -> [f64; 3] {
        let c = (l[1] * l[1] + l[2] * l[2]).sqrt();
        if c < 1e-9 {
            return l;
        }
        let h = l[2].atan2(l[1]).to_degrees();
        let (dh, k) = self.at(h);
        let fade = ((c - 2.0) / 6.0).clamp(0.0, 1.0);
        let (dh, k) = (dh * fade, 1.0 + (k - 1.0) * fade);
        let h2 = (h + dh).to_radians();
        [l[0], c * k * h2.cos(), c * k * h2.sin()]
    }
}

fn wrap180(d: f64) -> f64 {
    (d + 180.0).rem_euclid(360.0) - 180.0
}

/// Fit sectors from (predicted Lab, actual Lab, weight).
fn fit_sectors(points: &[([f64; 3], [f64; 3], f64)]) -> Sectors {
    let width = 360.0 / SECTORS as f64;
    let mut out = Sectors { hue_shift_deg: [0.0; SECTORS], chroma_scale: [1.0; SECTORS] };
    for s in 0..SECTORS {
        let centre = width * (s as f64 + 0.5);
        let mut dh = Vec::new();
        let mut kc = Vec::new();
        for (p, a, w) in points {
            let cp = (p[1] * p[1] + p[2] * p[2]).sqrt();
            let ca = (a[1] * a[1] + a[2] * a[2]).sqrt();
            if cp < 8.0 || ca < 2.0 {
                continue;
            }
            let hp = p[2].atan2(p[1]).to_degrees();
            let d = wrap180(hp - centre).abs();
            if d >= width {
                continue;
            }
            let kw = w * (1.0 - d / width);
            let ha = a[2].atan2(a[1]).to_degrees();
            dh.push((wrap180(ha - hp), kw));
            kc.push((ca / cp, kw));
        }
        if dh.len() >= 30 {
            out.hue_shift_deg[s] = weighted_median(&dh).unwrap_or(0.0).clamp(-30.0, 30.0);
            out.chroma_scale[s] = weighted_median(&kc).unwrap_or(1.0).clamp(0.5, 2.0);
        }
    }
    out
}

// ---------- The joint fit ----------

/// The fitted look of one camera style.
#[derive(Clone, Debug)]
pub struct LookFit {
    pub curves: [Curve; 3],
    pub matrix: Mat3,
    pub sectors: Option<Sectors>,
    /// Per pair exposure offset in stops (same order as the input pairs).
    pub offsets: Vec<f64>,
    /// RMS difference from the camera's JPEG, in JPEG levels, over the unclipped samples.
    pub tone_rms_levels: f64,
    /// Mean CIEDE2000 on held-out pairs without and with the hue sectors.
    pub held_out_de00: f64,
    pub held_out_de00_sectors: f64,
    /// The green curve's slope at mid-grey (level 118), in JPEG levels per stop.
    pub mid_slope_levels_per_stop: f64,
    /// Share of each pair's weight in the fit (same order as the input pairs).
    pub pair_share: Vec<f64>,
}

impl LookFit {
    /// The camera JPEG's encoded colour (0..1, sRGB transfer) predicted for a developed colour, without sectors.
    pub fn predict_encoded(&self, dev: [f64; 3], offset: f64) -> [f64; 3] {
        predict(&self.curves, &self.matrix, dev, offset)
    }
}

fn predict(curves: &[Curve; 3], m: &Mat3, dev: [f64; 3], e: f64) -> [f64; 3] {
    let z = mul(m, dev);
    [0, 1, 2].map(|c| curves[c].eval(z[c].max(1e-6).log2() + e))
}

fn encoded_to_lab(y: [f64; 3]) -> [f64; 3] {
    lab(y.map(|v| srgb_to_linear(v.max(0.0)) - if v < 0.0 { srgb_to_linear(-v) } else { 0.0 }))
}

/// Per-sample data prepared once.
struct Prepared {
    pair: usize,
    w: f64,
    dev: [f64; 3],
    /// Encoded JPEG levels (0..1).
    y: [f64; 3],
    clipped: [bool; 3],
}

fn prepare(pairs: &[PairSamples]) -> (Vec<Prepared>, Vec<f64>) {
    let counts: Vec<usize> = pairs.iter().map(|p| p.samples.len()).collect();
    let clipped: Vec<f32> = pairs.iter().map(|p| p.clipped).collect();
    let w = pair_weights(&counts, &clipped);
    let mut out = Vec::new();
    for (i, p) in pairs.iter().enumerate() {
        for s in &p.samples {
            out.push(Prepared {
                pair: i,
                w: w[i],
                dev: s.dev.map(|v| v as f64),
                y: s.jpeg.map(|v| linear_to_srgb(v as f64)),
                clipped: s.jpeg.map(is_clipped),
            });
        }
    }
    let totals: Vec<f64> = w.iter().zip(&counts).map(|(w, c)| w * *c as f64).collect();
    let sum: f64 = totals.iter().sum::<f64>().max(1e-12);
    (out, totals.iter().map(|t| t / sum).collect())
}

fn fit_curves(data: &[Prepared], m: &Mat3, e: &[f64]) -> Option<[Curve; 3]> {
    let mut curves = Vec::new();
    for c in 0..3 {
        let mut pts: Vec<TonePoint> = data
            .iter()
            .filter(|s| !s.clipped[c])
            .filter_map(|s| {
                let z = mul(m, s.dev)[c];
                (z > 1e-5).then(|| TonePoint { u: z.log2() + e[s.pair], y: s.y[c], w: s.w })
            })
            .collect();
        curves.push(fit_curve(&mut pts)?);
    }
    let [r, g, b]: [Curve; 3] = curves.try_into().ok()?;
    Some([r, g, b])
}

/// Each pair's exposure offset: the median, over its unclipped mid-tones, of how far (in stops) the curve says the
/// JPEG level is from where the develop put it. Anchored so the weighted median offset is zero.
fn fit_offsets(data: &[Prepared], curves: &[Curve; 3], m: &Mat3, pairs: usize, share: &[f64]) -> Vec<f64> {
    let mut per: Vec<Vec<f64>> = vec![Vec::new(); pairs];
    for s in data {
        let z = mul(m, s.dev);
        for c in 0..3 {
            if !s.clipped[c] && (0.15..=0.85).contains(&s.y[c]) && z[c] > 1e-5 {
                per[s.pair].push(curves[c].inverse(s.y[c]) - z[c].log2());
            }
        }
    }
    let raw: Vec<f64> = per.iter().map(|v| if v.len() >= 5 { super::robust::median(v).unwrap_or(0.0) } else { 0.0 }).collect();
    let anchor = weighted_median(&raw.iter().copied().zip(share.iter().copied()).collect::<Vec<_>>()).unwrap_or(0.0);
    raw.iter().map(|e| e - anchor).collect()
}

/// M given the curves and offsets: per row, weighted least squares on relative error with rows summing to 1.
fn fit_matrix(data: &[Prepared], curves: &[Curve; 3], e: &[f64], prev: &Mat3) -> Mat3 {
    let mut m = *prev;
    for c in 0..3 {
        let rows: Vec<(f64, [f64; 3], f64)> = data
            .iter()
            .filter(|s| !s.clipped.iter().any(|k| *k) && (0.03..=0.97).contains(&s.y[c]))
            .map(|s| ((curves[c].inverse(s.y[c]) - e[s.pair]).exp2(), s.dev, s.w))
            .collect();
        if rows.len() < 12 {
            continue;
        }
        let mut robust = vec![1.0; rows.len()];
        let mut row = m[c];
        for iter in 0..4 {
            let (mut a00, mut a01, mut a11, mut b0, mut b1) = (0.0, 0.0, 0.0, 0.0, 0.0);
            for ((t, x, w), r) in rows.iter().zip(&robust) {
                let ww = w * r / (t * t).max(1e-10);
                let p = [x[0] - x[2], x[1] - x[2]];
                let q = t - x[2];
                a00 += ww * p[0] * p[0];
                a01 += ww * p[0] * p[1];
                a11 += ww * p[1] * p[1];
                b0 += ww * p[0] * q;
                b1 += ww * p[1] * q;
            }
            let det = a00 * a11 - a01 * a01;
            if det.abs() < 1e-18 {
                break;
            }
            let m0 = (b0 * a11 - b1 * a01) / det;
            let m1 = (a00 * b1 - a01 * b0) / det;
            row = [m0, m1, 1.0 - m0 - m1];
            if iter == 3 {
                break;
            }
            let res: Vec<(f64, f64)> = rows
                .iter()
                .map(|(t, x, w)| ((t - (row[0] * x[0] + row[1] * x[1] + row[2] * x[2])) / t.max(1e-5), *w))
                .collect();
            let scale = mad_scale(&res, 0.002);
            for (r, (e, _)) in robust.iter_mut().zip(&res) {
                *r = huber_weight(*e, scale);
            }
        }
        m[c] = row;
    }
    m
}

/// Fit curves, offsets and matrix jointly; then decide on hue sectors with a held-out check.
pub fn fit_look(pairs: &[PairSamples]) -> Option<LookFit> {
    if pairs.is_empty() {
        return None;
    }
    let (data, share) = prepare(pairs);
    let mut m = IDENTITY;
    let mut e = vec![0.0; pairs.len()];
    let mut curves = fit_curves(&data, &m, &e)?;
    for _ in 0..ROUNDS {
        e = fit_offsets(&data, &curves, &m, pairs.len(), &share);
        curves = fit_curves(&data, &m, &e)?;
        m = fit_matrix(&data, &curves, &e, &m);
        curves = fit_curves(&data, &m, &e)?;
    }
    e = fit_offsets(&data, &curves, &m, pairs.len(), &share);
    curves = fit_curves(&data, &m, &e)?;

    // Quality: RMS in JPEG levels over unclipped channels.
    let (mut se, mut sw) = (0.0, 0.0);
    for s in &data {
        let p = predict(&curves, &m, s.dev, e[s.pair]);
        for c in 0..3 {
            if !s.clipped[c] {
                se += s.w * ((p[c] - s.y[c]) * 255.0).powi(2);
                sw += s.w;
            }
        }
    }
    let tone_rms_levels = if sw > 0.0 { (se / sw).sqrt() } else { f64::NAN };

    // Hue sectors: fitted on half the pairs (or half the samples with one pair), judged on the other half.
    let lab_points: Vec<([f64; 3], [f64; 3], f64, bool)> = data
        .iter()
        .enumerate()
        .filter(|(_, s)| !s.clipped.iter().any(|k| *k))
        .map(|(k, s)| {
            let held = if pairs.len() >= 2 { s.pair % 2 == 1 } else { k % 2 == 1 };
            (encoded_to_lab(predict(&curves, &m, s.dev, e[s.pair])), encoded_to_lab(s.y), s.w, held)
        })
        .collect();
    let train: Vec<([f64; 3], [f64; 3], f64)> = lab_points.iter().filter(|p| !p.3).map(|p| (p.0, p.1, p.2)).collect();
    let test: Vec<&([f64; 3], [f64; 3], f64, bool)> = lab_points.iter().filter(|p| p.3).collect();
    let sectors_half = fit_sectors(&train);
    let mean_de = |with: Option<&Sectors>| {
        let (mut s, mut w) = (0.0, 0.0);
        for p in &test {
            let pred = with.map(|x| x.apply(p.0)).unwrap_or(p.0);
            s += p.2 * delta_e00(pred, p.1);
            w += p.2;
        }
        if w > 0.0 { s / w } else { f64::NAN }
    };
    let held_out_de00 = mean_de(None);
    let held_out_de00_sectors = mean_de(Some(&sectors_half));
    let sectors = if held_out_de00 - held_out_de00_sectors >= SECTOR_MIN_GAIN {
        let all: Vec<([f64; 3], [f64; 3], f64)> = lab_points.iter().map(|p| (p.0, p.1, p.2)).collect();
        Some(fit_sectors(&all))
    } else {
        None
    };
    let mid_slope_levels_per_stop = curves[1].slope_at_level(118.0);
    Some(LookFit {
        curves,
        matrix: m,
        sectors,
        offsets: e,
        tone_rms_levels,
        held_out_de00,
        held_out_de00_sectors,
        mid_slope_levels_per_stop,
        pair_share: share,
    })
}

#[cfg(test)]
pub(crate) mod synth {
    //! A synthetic camera: known curves, matrix and optional hue twist, rendering synthetic developed colours.
    use super::*;
    use crate::camera_profile::sample::Sample;

    pub const TRUE_M: Mat3 = [[1.22, -0.16, -0.06], [-0.07, 1.14, -0.07], [0.02, -0.19, 1.17]];
    /// Per channel logistic curves in stops, ~57 levels/stop at mid-grey; slightly different centres (the camera's
    /// warmer rendering).
    pub fn true_curve(c: usize, u: f64) -> f64 {
        let centre = [-2.35, -2.4, -2.5][c];
        1.0 / (1.0 + (2f64).powf(-1.29 * (u - centre)))
    }

    pub struct Rng(pub u64);
    impl Rng {
        pub fn next(&mut self) -> f64 {
            self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (self.0 >> 11) as f64 / (1u64 << 53) as f64
        }
        pub fn gauss(&mut self) -> f64 {
            let (a, b) = (self.next().max(1e-12), self.next());
            (-2.0 * a.ln()).sqrt() * (std::f64::consts::TAU * b).cos()
        }
    }

    /// A synthetic pair: `n` developed colours spread over `lo..hi` stops of brightness, rendered by the true camera
    /// at `ev` stops of exposure on the sensor (the develop shows the sensor level scaled by `dev_gain` stops, which
    /// the fit must undo), with optional hue twist and JPEG noise of `noise` levels.
    pub fn pair(id: &str, rng: &mut Rng, n: usize, lo: f64, hi: f64, dev_gain: f64, twist: Option<&Sectors>, noise: f64) -> PairSamples {
        pair_sat(id, rng, n, lo, hi, dev_gain, twist, noise, 0.6)
    }

    /// As `pair`, with colours up to `sat_max` stops away from grey.
    #[allow(clippy::too_many_arguments)]
    pub fn pair_sat(
        id: &str,
        rng: &mut Rng,
        n: usize,
        lo: f64,
        hi: f64,
        dev_gain: f64,
        twist: Option<&Sectors>,
        noise: f64,
        sat_max: f64,
    ) -> PairSamples {
        let mut samples = Vec::new();
        let mut clipped = 0usize;
        for _ in 0..n {
            let level = lo + (hi - lo) * rng.next();
            // A colour around grey: saturation varies.
            let sat = sat_max * rng.next();
            let hue = std::f64::consts::TAU * rng.next();
            let raw = [
                (level + sat * hue.cos()).exp2(),
                (level + sat * (hue + 2.094).cos()).exp2(),
                (level + sat * (hue + 4.189).cos()).exp2(),
            ];
            let z = mul(&TRUE_M, raw);
            let mut y = [0, 1, 2].map(|c| true_curve(c, z[c].max(1e-9).log2()));
            if let Some(t) = twist {
                let l = t.apply(encoded_to_lab(y));
                y = lab_to_linear(l).map(linear_to_srgb);
            }
            let y = y.map(|v| (v + noise / 255.0 * rng.gauss()).clamp(0.0, 1.0));
            let jpeg = y.map(|v| srgb_to_linear(v) as f32);
            if jpeg.iter().any(|v| is_clipped(*v)) {
                clipped += 1;
            }
            let dev = raw.map(|v| (v * dev_gain.exp2()) as f32);
            samples.push(Sample { dev, jpeg });
        }
        PairSamples { id: id.into(), iso: 400, ev: None, scene: 1, clipped: clipped as f32 / n as f32, samples, detail: None }
    }

    pub fn max_curve_error_levels(fit: &LookFit) -> f64 {
        let mut worst: f64 = 0.0;
        for c in 0..3 {
            for k in 0..=400 {
                let u = -8.0 + 8.0 * k as f64 / 400.0;
                let t = true_curve(c, u);
                if (0.03..=0.95).contains(&t) {
                    worst = worst.max((fit.curves[c].eval(u) - t).abs() * 255.0);
                }
            }
        }
        worst
    }
}

#[cfg(test)]
mod tests {
    use super::synth::*;
    use super::*;

    fn standard_set(rng: &mut Rng, pairs: usize) -> Vec<PairSamples> {
        (0..pairs).map(|i| pair(&format!("n{i:03}"), rng, 1500, -8.0, 0.0, 0.0, None, 0.6)).collect()
    }

    #[test]
    fn ciede2000_matches_published_reference_pairs() {
        // Sharma, Wu and Dalal (2005), test data pairs 1, 7 and 17.
        let cases = [
            ([50.0, 2.6772, -79.7751], [50.0, 0.0, -82.7485], 2.0425),
            ([50.0, 0.0, 0.0], [50.0, -1.0, 2.0], 2.3669),
            ([50.0, 2.5, 0.0], [73.0, 25.0, -18.0], 27.1492),
        ];
        for (a, b, want) in cases {
            assert!((delta_e00(a, b) - want).abs() < 1e-3, "{a:?} {b:?}: {}", delta_e00(a, b));
        }
        let c = [0.2, 0.4, 0.1];
        let back = lab_to_linear(lab(c));
        assert!((back[0] - c[0]).abs() < 1e-6 && (back[2] - c[2]).abs() < 1e-6);
    }

    #[test]
    fn recovers_a_known_curve_and_matrix() {
        let mut rng = Rng(11);
        let pairs = standard_set(&mut rng, 24);
        let fit = fit_look(&pairs).unwrap();
        let worst = max_curve_error_levels(&fit);
        assert!(worst <= 1.0, "curve off by {worst} levels");
        for r in 0..3 {
            for c in 0..3 {
                assert!((fit.matrix[r][c] - TRUE_M[r][c]).abs() <= 0.01, "matrix {:?}", fit.matrix);
            }
        }
        for c in 0..3 {
            for w in fit.curves[c].values.windows(2) {
                assert!(w[1] > w[0], "curve {c} must rise");
            }
        }
        assert!((56.0..=58.5).contains(&fit.mid_slope_levels_per_stop), "{}", fit.mid_slope_levels_per_stop);
        assert!(fit.sectors.is_none(), "no hue twist, so no sectors: {} vs {}", fit.held_out_de00, fit.held_out_de00_sectors);
    }

    #[test]
    fn per_pair_develop_exposure_differences_are_removed() {
        // The develop shows each pair up to a stop brighter or darker; the camera's curve is the same.
        let mut rng = Rng(5);
        let gains = [-1.0, -0.6, -0.3, 0.0, 0.0, 0.0, 0.2, 0.5, 0.8, 1.0, 0.0, -0.2];
        let pairs: Vec<PairSamples> =
            gains.iter().enumerate().map(|(i, g)| pair(&format!("g{i:02}"), &mut rng, 1500, -8.0, 0.0, *g, None, 0.6)).collect();
        let fit = fit_look(&pairs).unwrap();
        assert!(max_curve_error_levels(&fit) <= 1.0, "{}", max_curve_error_levels(&fit));
        for (e, g) in fit.offsets.iter().zip(gains) {
            assert!((e + g).abs() < 0.05, "offset {e} for gain {g}");
        }
    }

    #[test]
    fn under_exposed_and_clipped_pairs_do_not_move_the_curve() {
        let mut rng = Rng(23);
        let base = standard_set(&mut rng, 10);
        let reference = fit_look(&base).unwrap();
        // Add 60% more pairs under-exposed by 1.5 stops (lower part of the same curve) and 15% heavily over-exposed,
        // clipped pairs (much of the JPEG at 255).
        let mut more = base.clone();
        let n = base.len();
        for i in 0..(n * 6 / 10).max(1) * 2 {
            more.push(pair(&format!("u{i:03}"), &mut rng, 1500, -9.5, -1.5, 0.0, None, 0.6));
        }
        for i in 0..((n * 15 / 100).max(1) * 2) {
            more.push(pair(&format!("c{i:03}"), &mut rng, 1500, -5.0, 2.5, 0.0, None, 0.6));
        }
        let fit = fit_look(&more).unwrap();
        let mut worst: f64 = 0.0;
        for c in 0..3 {
            for k in 0..=400 {
                let u = -8.0 + 8.0 * k as f64 / 400.0;
                if (0.03..=0.95).contains(&true_curve(c, u)) {
                    worst = worst.max((fit.curves[c].eval(u) - reference.curves[c].eval(u)).abs() * 255.0);
                }
            }
        }
        assert!(worst <= 0.5, "curve moved {worst} levels");
        // The clipped pairs were recognised and count half.
        let clipped_share: f64 = fit.pair_share.iter().zip(&more).filter(|(_, p)| p.id.starts_with('c')).map(|(s, _)| *s).sum();
        let normal_share: f64 = fit.pair_share.iter().zip(&more).filter(|(_, p)| p.id.starts_with('n')).map(|(s, _)| *s).sum();
        assert!(clipped_share / 4.0 < normal_share / 10.0);
    }

    #[test]
    fn a_pair_holding_most_samples_cannot_dominate() {
        let mut rng = Rng(3);
        let mut pairs = standard_set(&mut rng, 11);
        for p in &mut pairs {
            p.samples.truncate(500);
        }
        // One pair with 80% of all samples, rendered by a different (much brighter) camera.
        let mut big = pair("big", &mut rng, 22_000, -8.0, 0.0, 0.0, None, 0.6);
        for s in &mut big.samples {
            s.jpeg = s.jpeg.map(|v| (v * 1.6).min(1.0));
        }
        pairs.push(big);
        let total: usize = pairs.iter().map(|p| p.samples.len()).sum();
        assert!(22_000.0 / total as f64 >= 0.8);
        let fit = fit_look(&pairs).unwrap();
        let share = fit.pair_share[pairs.len() - 1];
        assert!(share <= 0.10 + 1e-9, "share {share}");
    }

    #[test]
    fn hue_sectors_are_kept_only_when_they_help_on_held_out_pairs() {
        let mut rng = Rng(41);
        let mut twist = Sectors { hue_shift_deg: [0.0; SECTORS], chroma_scale: [1.0; SECTORS] };
        // Skies more cyan and stronger, a hue twist no matrix can make.
        twist.hue_shift_deg[6] = -10.0;
        twist.hue_shift_deg[7] = -18.0;
        twist.hue_shift_deg[8] = -18.0;
        twist.chroma_scale[7] = 1.3;
        twist.chroma_scale[8] = 1.3;
        twist.chroma_scale[1] = 0.75;
        twist.chroma_scale[2] = 0.75;
        let pairs: Vec<PairSamples> =
            (0..16).map(|i| pair_sat(&format!("t{i:02}"), &mut rng, 1500, -7.0, -0.5, 0.0, Some(&twist), 0.4, 1.2)).collect();
        let fit = fit_look(&pairs).unwrap();
        assert!(
            fit.held_out_de00 - fit.held_out_de00_sectors >= SECTOR_MIN_GAIN,
            "{} -> {}",
            fit.held_out_de00,
            fit.held_out_de00_sectors
        );
        assert!(fit.sectors.is_some());
    }
}

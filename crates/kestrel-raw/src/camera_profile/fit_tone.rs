//! The camera's tone curve, fitted independently of exposure.
//!
//! The curve maps a develop level, in stops (log2 of linear light), to the camera JPEG's encoded level (0..1, sRGB
//! transfer; 1/255 is one JPEG level). One curve per channel, so the camera's white-balance rendering is part of it.
//!
//! Exposure independence: the camera renders the same RAW level to the same JPEG level whatever the exposure (the
//! owner's JPEGs are often about half a stop to a stop and a half under on purpose). An under-exposed frame simply
//! uses the lower part of the same curve. Each pair may still be offset by a small exposure (EV) difference between
//! the develop and the camera; that offset is measured per pair on its mid-tones (the median distance, in stops, from
//! the current curve) and removed before the curve is refitted. The offsets are anchored so their weighted median is
//! zero, which keeps the curve on the develop's own scale.
//!
//! Each knot (every quarter stop) is a local straight-line fit with Huber weights over the samples within ±0.35 stop
//! (triangular kernel), which removes the bias a plain bin average has on a curved stretch. Knots are then made rising
//! (weighted pool-adjacent-violators), gaps are bridged, and the ends are extended along their last stop's slope.
//! Clipped JPEG samples (white or black) are censored: they only say "at least this bright", so they are left out and
//! can never pull the curve down; above the last real sample the curve keeps rising.

use super::robust::{huber_weight, mad_scale};

/// First knot, in stops (log2 linear).
pub const KNOT_LO: f64 = -14.0;
/// Knot spacing, in stops.
pub const KNOT_STEP: f64 = 0.25;
/// Number of knots (−14 to +2 stops).
pub const KNOT_COUNT: usize = 65;
/// Half-width of each knot's local fit, in stops.
const HALF_WINDOW: f64 = 0.35;
/// A knot needs at least this much kernel weight (about a dozen samples) to be measured rather than bridged.
const MIN_KNOT_WEIGHT: f64 = 6.0;

/// A rising tone curve: knot values at `KNOT_LO + i × KNOT_STEP`.
#[derive(Clone, Debug, PartialEq)]
pub struct Curve {
    pub values: Vec<f64>,
    /// Monotone cubic tangents at the knots.
    tangents: Vec<f64>,
    /// Inverse table: encoded level → stops, at 1/1024 steps of 0..1.25 (built on demand).
    inverse: Vec<f64>,
}

const INV_STEPS: usize = 1280;
const INV_MAX: f64 = 1.25;

impl Curve {
    pub fn new(values: Vec<f64>) -> Curve {
        assert_eq!(values.len(), KNOT_COUNT);
        let mut c = Curve { values, tangents: Vec::new(), inverse: Vec::new() };
        c.tangents = c.compute_tangents();
        c.build_inverse();
        c
    }
    pub fn knot(i: usize) -> f64 {
        KNOT_LO + i as f64 * KNOT_STEP
    }
    fn compute_tangents(&self) -> Vec<f64> {
        // Fritsch–Carlson monotone cubic tangents.
        let v = &self.values;
        let n = v.len();
        let d: Vec<f64> = (0..n - 1).map(|i| (v[i + 1] - v[i]) / KNOT_STEP).collect();
        let mut m = vec![0.0; n];
        m[0] = d[0];
        m[n - 1] = d[n - 2];
        for i in 1..n - 1 {
            m[i] = if d[i - 1] * d[i] <= 0.0 { 0.0 } else { 0.5 * (d[i - 1] + d[i]) };
        }
        for i in 0..n - 1 {
            if d[i].abs() < 1e-15 {
                m[i] = 0.0;
                m[i + 1] = 0.0;
                continue;
            }
            let (a, b) = (m[i] / d[i], m[i + 1] / d[i]);
            let s = a * a + b * b;
            if s > 9.0 {
                let t = 3.0 / s.sqrt();
                m[i] = t * a * d[i];
                m[i + 1] = t * b * d[i];
            }
        }
        m
    }
    /// The encoded JPEG level (0..1) for a develop level in stops.
    pub fn eval(&self, u: f64) -> f64 {
        let n = self.values.len();
        let hi = Curve::knot(n - 1);
        let m = &self.tangents;
        if u <= KNOT_LO {
            return self.values[0] + m[0] * (u - KNOT_LO);
        }
        if u >= hi {
            return self.values[n - 1] + m[n - 1] * (u - hi);
        }
        let t = (u - KNOT_LO) / KNOT_STEP;
        let i = (t.floor() as usize).min(n - 2);
        let s = t - i as f64;
        let (h00, h10, h01, h11) =
            (2.0 * s.powi(3) - 3.0 * s * s + 1.0, s.powi(3) - 2.0 * s * s + s, -2.0 * s.powi(3) + 3.0 * s * s, s.powi(3) - s * s);
        h00 * self.values[i] + h10 * KNOT_STEP * m[i] + h01 * self.values[i + 1] + h11 * KNOT_STEP * m[i + 1]
    }
    fn build_inverse(&mut self) {
        // Dense forward table, then invert by walking it.
        let lo = KNOT_LO - 4.0;
        let hi = Curve::knot(KNOT_COUNT - 1) + 4.0;
        let steps = 8192;
        let fwd: Vec<(f64, f64)> = (0..=steps)
            .map(|k| {
                let u = lo + (hi - lo) * k as f64 / steps as f64;
                (u, self.eval(u))
            })
            .collect();
        let mut inv = Vec::with_capacity(INV_STEPS + 1);
        let mut j = 0;
        for k in 0..=INV_STEPS {
            let y = INV_MAX * k as f64 / INV_STEPS as f64;
            while j + 1 < fwd.len() && fwd[j + 1].1 < y {
                j += 1;
            }
            let (a, b) = (fwd[j], fwd[(j + 1).min(fwd.len() - 1)]);
            let u = if b.1 > a.1 && y >= a.1 { a.0 + (b.0 - a.0) * ((y - a.1) / (b.1 - a.1)).clamp(0.0, 1.0) } else { a.0 };
            inv.push(u);
        }
        self.inverse = inv;
    }
    /// The develop level in stops that the curve maps to an encoded level.
    pub fn inverse(&self, y: f64) -> f64 {
        let t = (y.clamp(0.0, INV_MAX) / INV_MAX) * INV_STEPS as f64;
        let i = (t.floor() as usize).min(INV_STEPS - 1);
        let f = t - i as f64;
        self.inverse[i] * (1.0 - f) + self.inverse[i + 1] * f
    }
    /// The slope in JPEG levels per stop where the curve passes `level` (0..255).
    pub fn slope_at_level(&self, level: f64) -> f64 {
        let u = self.inverse(level / 255.0);
        (self.eval(u + 0.05) - self.eval(u - 0.05)) / 0.1 * 255.0
    }
}

/// One point for the curve fit: develop level in stops, JPEG encoded level, weight.
#[derive(Clone, Copy, Debug)]
pub struct TonePoint {
    pub u: f64,
    pub y: f64,
    pub w: f64,
}

/// Weighted pool-adjacent-violators: the closest rising sequence.
pub fn isotonic(values: &[f64], weights: &[f64]) -> Vec<f64> {
    let mut blocks: Vec<(f64, f64, usize)> = Vec::new(); // (mean, weight, count)
    for (v, w) in values.iter().zip(weights) {
        blocks.push((*v, w.max(1e-12), 1));
        while blocks.len() > 1 {
            let n = blocks.len();
            if blocks[n - 2].0 <= blocks[n - 1].0 {
                break;
            }
            let b = blocks.pop().unwrap();
            let a = blocks.last_mut().unwrap();
            let w = a.1 + b.1;
            a.0 = (a.0 * a.1 + b.0 * b.1) / w;
            a.1 = w;
            a.2 += b.2;
        }
    }
    blocks.iter().flat_map(|(m, _, c)| std::iter::repeat_n(*m, *c)).collect()
}

/// Local Huber straight-line fit at `u0` over points sorted by `u`. Returns (value, total kernel weight).
fn local_fit(points: &[TonePoint], u0: f64) -> Option<(f64, f64)> {
    let start = points.partition_point(|p| p.u < u0 - HALF_WINDOW);
    let end = points.partition_point(|p| p.u <= u0 + HALF_WINDOW);
    let near = &points[start..end];
    let kernel: Vec<f64> = near.iter().map(|p| p.w * (1.0 - (p.u - u0).abs() / HALF_WINDOW).max(0.0)).collect();
    let total: f64 = kernel.iter().sum();
    if total < MIN_KNOT_WEIGHT || near.len() < 8 {
        return None;
    }
    let mut robust = vec![1.0; near.len()];
    let (mut a, mut b) = (0.0, 0.0);
    for iter in 0..4 {
        let (mut s0, mut s1, mut s2, mut t0, mut t1) = (0.0, 0.0, 0.0, 0.0, 0.0);
        for ((p, k), r) in near.iter().zip(&kernel).zip(&robust) {
            let w = k * r;
            let d = p.u - u0;
            s0 += w;
            s1 += w * d;
            s2 += w * d * d;
            t0 += w * p.y;
            t1 += w * d * p.y;
        }
        let det = s0 * s2 - s1 * s1;
        if s0 <= 0.0 {
            return None;
        }
        if det.abs() < 1e-12 * s0 * s0 {
            a = t0 / s0;
            b = 0.0;
        } else {
            a = (t0 * s2 - t1 * s1) / det;
            b = (s0 * t1 - s1 * t0) / det;
        }
        if iter == 3 {
            break;
        }
        let res: Vec<(f64, f64)> = near.iter().zip(&kernel).map(|(p, k)| (p.y - a - b * (p.u - u0), *k)).collect();
        let scale = mad_scale(&res, 0.25 / 255.0);
        for (r, (e, _)) in robust.iter_mut().zip(&res) {
            *r = huber_weight(*e, scale);
        }
    }
    let _ = b;
    Some((a, total))
}

/// Fit one channel's rising curve. Points need not be sorted; censored (clipped) samples must already be left out.
pub fn fit_curve(points: &mut [TonePoint]) -> Option<Curve> {
    points.sort_by(|a, b| a.u.total_cmp(&b.u));
    let fits: Vec<Option<(f64, f64)>> = (0..KNOT_COUNT).map(|i| local_fit(points, Curve::knot(i))).collect();
    let measured: Vec<usize> = (0..KNOT_COUNT).filter(|i| fits[*i].is_some()).collect();
    if measured.len() < 4 {
        return None;
    }
    let vals: Vec<f64> = measured.iter().map(|i| fits[*i].unwrap().0).collect();
    let wts: Vec<f64> = measured.iter().map(|i| fits[*i].unwrap().1).collect();
    let iso = isotonic(&vals, &wts);
    let mut v = vec![f64::NAN; KNOT_COUNT];
    for (k, i) in measured.iter().enumerate() {
        v[*i] = iso[k];
    }
    // Bridge gaps linearly between measured knots.
    for w in measured.windows(2) {
        let (a, b) = (w[0], w[1]);
        for i in a + 1..b {
            let t = (i - a) as f64 / (b - a) as f64;
            v[i] = v[a] * (1.0 - t) + v[b] * t;
        }
    }
    // Extend the ends along the slope of their last stop (four knots), never falling.
    let (first, last) = (measured[0], *measured.last().unwrap());
    let span = 4usize;
    let lo_slope = if last - first >= span { ((v[first + span] - v[first]) / span as f64).max(0.0) } else { 0.0 };
    let hi_slope = if last - first >= span { ((v[last] - v[last - span]) / span as f64).max(0.0) } else { 0.0 };
    for i in 0..first {
        v[i] = v[first] - lo_slope * (first - i) as f64;
    }
    for i in last + 1..KNOT_COUNT {
        v[i] = v[last] + hi_slope * (i - last) as f64;
    }
    // Strictly rising, so the curve can be inverted.
    for i in 1..KNOT_COUNT {
        if v[i] <= v[i - 1] {
            v[i] = v[i - 1] + 1e-6;
        }
    }
    Some(Curve::new(v))
}

/// Weighted RMS difference between a curve and points, in JPEG levels.
pub fn rms_levels(curve: &Curve, points: &[TonePoint]) -> f64 {
    let (mut s, mut w) = (0.0, 0.0);
    for p in points {
        let e = (curve.eval(p.u) - p.y) * 255.0;
        s += p.w * e * e;
        w += p.w;
    }
    if w > 0.0 { (s / w).sqrt() } else { f64::NAN }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A camera-like curve: a logistic in stops with ~57 levels/stop at mid-grey.
    pub fn truth(u: f64) -> f64 {
        1.0 / (1.0 + (2f64).powf(-1.29 * (u + 2.4)))
    }

    #[test]
    fn isotonic_pools_violators() {
        assert_eq!(isotonic(&[1.0, 3.0, 2.0, 4.0], &[1.0; 4]), vec![1.0, 2.5, 2.5, 4.0]);
    }

    #[test]
    fn recovers_a_known_curve_within_a_level_and_stays_rising() {
        let mut pts = Vec::new();
        let mut seed = 7u64;
        for _ in 0..40_000 {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let r = (seed >> 11) as f64 / (1u64 << 53) as f64;
            let u = -10.0 + 10.5 * r;
            let y = truth(u) + ((seed >> 3) % 1000) as f64 / 1000.0 / 255.0 - 0.5 / 255.0;
            if y < 0.98 && y > 2.0 / 255.0 {
                pts.push(TonePoint { u, y, w: 1.0 });
            }
        }
        let c = fit_curve(&mut pts).unwrap();
        for k in 0..200 {
            let u = -9.0 + 9.5 * k as f64 / 200.0;
            if truth(u) > 0.02 && truth(u) < 0.97 {
                assert!((c.eval(u) - truth(u)).abs() * 255.0 <= 1.0, "u {u}: {} vs {}", c.eval(u) * 255.0, truth(u) * 255.0);
            }
        }
        for w in c.values.windows(2) {
            assert!(w[1] > w[0]);
        }
        let slope = c.slope_at_level(118.0);
        assert!((56.0..=58.5).contains(&slope), "slope {slope}");
        // Inverse agrees with eval.
        for y in [0.1, 0.3, 0.5, 0.9] {
            assert!((c.eval(c.inverse(y)) - y).abs() < 1e-3);
        }
    }
}

//! Highlight fill: the default As shot develop, with the band it rounds to pure white refilled from a darker develop of
//! the same RAW (`develop::develop_rgb16_recovery`), so highlights the sensor recorded keep their texture.
//!
//! The default develop is kept exactly wherever it is below `FILL_FROM` (display luma): midtones, colours and the
//! camera's look are untouched, so a photo without blown highlights is unchanged. Above it, the recovery develop is
//! mapped onto the default's brightness by a monotone luma curve fitted on the pixels where both develops are below
//! white (each picture is the same scene at a different exposure), extended past the default's white by a soft shoulder
//! that reaches `FILL_TOP` at the brightest recorded highlight, and blended in smoothly. The recovery develop's own
//! colour ratios are kept there (scaled to the fitted brightness).
//!
//! Deterministic: integer histograms and sums in row order, per-pixel f64 maths; the same bits natively and in
//! WebAssembly.

use image::{ImageBuffer, Rgb};
use rayon::prelude::*;

type Rgb16 = ImageBuffer<Rgb<u16>, Vec<u16>>;

/// Default-develop luma where the fill starts blending in (below it the default is kept exactly).
pub const FILL_FROM: f64 = 0.90;
/// Default-develop luma where the fill has fully taken over.
pub const FILL_FULL: f64 = 0.985;
/// The brightest recorded highlight lands here, just under white.
pub const FILL_TOP: f64 = 0.985;
/// Pixels below this (in both develops) fit the brightness curve.
const FIT_BELOW: f64 = 0.93;
const BINS: usize = 512;
const MIN_WHITE_PIXELS: usize = 64;

#[inline]
fn luma(p: [u16; 3]) -> f64 {
    (0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64) / 65535.0
}

/// Whether the default reaches the minimum white population required by the fill.
pub(crate) fn needs_recovery(default: &Rgb16) -> bool {
    default.as_raw().chunks_exact(3)
        .filter(|p| luma([p[0], p[1], p[2]]) >= FILL_FULL)
        .take(MIN_WHITE_PIXELS)
        .count() == MIN_WHITE_PIXELS
}

#[inline]
fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// The curve from the recovery develop's luma (bins over 0..1) to the default's, and where it stops being measurable.
struct Curve {
    lut: Vec<f64>,
    /// Recovery luma above which the default was at white (the curve is extrapolated with a shoulder).
    saturates_at: f64,
    /// The brightest recovery luma (99.9th percentile) among the default's white pixels.
    top: f64,
}

fn fit_curve(default: &Rgb16, recovery: &Rgb16) -> Option<Curve> {
    let w = default.width() as usize;
    let rows: Vec<(Vec<f64>, Vec<u64>, Vec<u64>)> = (0..default.height() as usize).into_par_iter().map(|y| {
        let (mut sum, mut count, mut white) = (vec![0f64; BINS], vec![0u64; BINS], vec![0u64; BINS]);
        for x in 0..w {
            let (d, r) = (luma(default.get_pixel(x as u32, y as u32).0), luma(recovery.get_pixel(x as u32, y as u32).0));
            let bin = ((r * BINS as f64) as usize).min(BINS - 1);
            if d < FIT_BELOW && r < FIT_BELOW {
                sum[bin] += d;
                count[bin] += 1;
            } else if d >= FILL_FULL {
                white[bin] += 1;
            }
        }
        (sum, count, white)
    }).collect();
    let (mut sum, mut count, mut white) = (vec![0f64; BINS], vec![0u64; BINS], vec![0u64; BINS]);
    for (s, c, wh) in rows {
        for i in 0..BINS { sum[i] += s[i]; count[i] += c[i]; white[i] += wh[i]; }
    }
    let total_white: u64 = white.iter().sum();
    if total_white < MIN_WHITE_PIXELS as u64 {
        return None; // nothing blown: nothing to fill
    }
    // Mean default luma per recovery bin, made monotone; empty bins take the last value.
    let mut lut = vec![0f64; BINS];
    let (mut last, mut saturates_bin) = (0f64, 0usize);
    for i in 0..BINS {
        if count[i] >= 16 {
            last = last.max(sum[i] / count[i] as f64);
            saturates_bin = i;
        }
        lut[i] = last;
    }
    let want = (total_white as f64 * 0.999).ceil() as u64;
    let (mut run, mut top_bin) = (0u64, BINS - 1);
    for (i, c) in white.iter().enumerate() {
        run += c;
        if run >= want { top_bin = i; break; }
    }
    Some(Curve { lut, saturates_at: (saturates_bin as f64 + 0.5) / BINS as f64, top: (top_bin as f64 + 1.0) / BINS as f64 })
}

impl Curve {
    fn at(&self, r: f64) -> f64 {
        let base = self.lut[((self.saturates_at * BINS as f64) as usize).min(BINS - 1)];
        if r <= self.saturates_at {
            let f = r * BINS as f64 - 0.5;
            let i = (f.floor().max(0.0) as usize).min(BINS - 2);
            let t = (f - i as f64).clamp(0.0, 1.0);
            return self.lut[i] * (1.0 - t) + self.lut[i + 1] * t;
        }
        // Past where the default was measurable: a shoulder from `base` reaching FILL_TOP at `top`.
        if self.top <= self.saturates_at || base >= FILL_TOP {
            return base.max(FILL_TOP.min(1.0));
        }
        let scale = (self.top - self.saturates_at) / ((1.0 - base) / (1.0 - FILL_TOP)).ln().max(1e-6);
        base + (1.0 - base) * (1.0 - (-(r - self.saturates_at) / scale).exp())
    }
}

/// Refill `default`'s near-white band from `recovery` (same size, same scene, darker). Returns whether anything was
/// filled (false: nothing was blown, `default` unchanged).
pub fn fill_highlights(default: &mut Rgb16, recovery: &Rgb16) -> bool {
    if default.dimensions() != recovery.dimensions() {
        return false;
    }
    let Some(curve) = fit_curve(default, recovery) else { return false };
    let w = default.width() as usize;
    let rec = recovery.as_raw();
    default.as_mut().par_chunks_mut(w * 3).enumerate().for_each(|(y, row)| {
        for x in 0..w {
            let i = x * 3;
            let d = [row[i], row[i + 1], row[i + 2]];
            let blend = smoothstep(FILL_FROM, FILL_FULL, luma(d));
            if blend <= 0.0 {
                continue;
            }
            let j = (y * w + x) * 3;
            let r = [rec[j], rec[j + 1], rec[j + 2]];
            let lr = luma(r);
            if lr <= 0.0 {
                continue;
            }
            let k = curve.at(lr) / lr;
            for c in 0..3 {
                let fill = (r[c] as f64 * k).min(65535.0);
                let v = d[c] as f64 * (1.0 - blend) + fill * blend;
                row[i + c] = (v + 0.5) as u16;
            }
        }
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pic(w: u32, h: u32, f: impl Fn(u32, u32) -> [u16; 3]) -> Rgb16 {
        ImageBuffer::from_fn(w, h, |x, y| Rgb(f(x, y)))
    }

    #[test]
    fn below_the_band_the_default_is_kept_exactly_and_blown_texture_comes_back() {
        // A ramp scene: the default saturates at white above x = 140 (texture lost), the recovery (1.5 EV darker,
        // roughly) keeps a ripple there.
        let scene = |x: u32, y: u32| (x as f64 / 160.0) * 1.4 + if (x + y) % 2 == 0 { 0.01 } else { -0.01 };
        let default = pic(200, 40, |x, y| { let v = (scene(x, y).min(1.0) * 65535.0) as u16; [v, v, v] });
        let recovery = pic(200, 40, |x, y| { let v = ((scene(x, y) * 0.4).min(1.0) * 65535.0) as u16; [v, v, v] });
        let mut out = default.clone();
        assert!(fill_highlights(&mut out, &recovery));
        for (o, d) in out.pixels().zip(default.pixels()) {
            if luma(d.0) < FILL_FROM { assert_eq!(o, d, "below the band, untouched"); }
        }
        // In the blown part, neighbouring pixels differ again (the ripple is back) and stay below white.
        let a = out.get_pixel(180, 10).0[0] as i32;
        let b = out.get_pixel(181, 10).0[0] as i32;
        assert!((a - b).abs() > 20, "texture: {a} vs {b}");
        assert!(out.get_pixel(199, 10).0[0] < 65535);
    }

    #[test]
    fn preflight_matches_fill_at_the_exact_white_population_boundary() {
        for n in [0, 1, 63, 64, 65] {
            let default = pic(128, 2, |x, y| {
                if y == 0 && x < n { [64552; 3] }
                else if y == 0 { [64551; 3] }
                else { [65535, 32768, 32768] } // saturated red alone is not a white pixel
            });
            let recovery = pic(128, 2, |x, _| [32000 + (x % 4) as u16; 3]);
            let mut out = default.clone();
            let needs = needs_recovery(&default);
            assert_eq!(needs, n >= 64, "{n} white pixels");
            assert_eq!(fill_highlights(&mut out, &recovery), needs);
            if !needs { assert_eq!(out, default); }
        }
    }

    #[test]
    fn nothing_blown_means_nothing_changes() {
        let default = pic(64, 64, |x, _| { let v = (x * 500) as u16; [v, v, v] });
        let recovery = pic(64, 64, |x, _| { let v = (x * 200) as u16; [v, v, v] });
        let mut out = default.clone();
        assert!(!fill_highlights(&mut out, &recovery));
        assert_eq!(out, default);
    }
}

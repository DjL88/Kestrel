//! Lining up the develop and the camera's JPEG to a fraction of a pixel.
//!
//! The camera's JPEG and Kestrel's develop of the same RAW are the same picture, but they can differ by a few pixels:
//! a different crop of the sensor's edge, lens-correction rounding, demosaic borders. Before any pixel is compared the
//! shift between them is measured, up to ±24 pixels, to well under half a pixel.
//!
//! The comparison must not depend on exposure or tone (the camera's JPEG is often darker on purpose, and its tone curve
//! differs from the develop's), so both pictures are taken to log brightness and high-passed (each pixel minus its
//! neighbourhood's mean). Normalised cross-correlation then scores each shift: first at a quarter size over the whole
//! ±24 pixel range, then at full size around the best coarse shift, then a parabola through the scores around the best
//! whole-pixel shift gives the sub-pixel part. If the best score is low the two are not the same picture.
//!
//! Edges and corners are never sampled: borders differ by crop, and corners by vignetting and distortion correction.

/// A single-channel picture (row-major).
#[derive(Clone, Debug)]
pub struct Plane {
    pub w: usize,
    pub h: usize,
    pub v: Vec<f32>,
}

impl Plane {
    pub fn new(w: usize, h: usize, v: Vec<f32>) -> Self {
        assert_eq!(v.len(), w * h);
        Plane { w, h, v }
    }
    #[inline]
    pub fn at(&self, x: usize, y: usize) -> f32 {
        self.v[y * self.w + x]
    }
    /// Bilinear sample; None outside the picture.
    pub fn bilinear(&self, x: f32, y: f32) -> Option<f32> {
        if x < 0.0 || y < 0.0 || x > (self.w - 1) as f32 || y > (self.h - 1) as f32 {
            return None;
        }
        let (x0, y0) = (x.floor() as usize, y.floor() as usize);
        let (x1, y1) = ((x0 + 1).min(self.w - 1), (y0 + 1).min(self.h - 1));
        let (fx, fy) = (x - x0 as f32, y - y0 as f32);
        let top = self.at(x0, y0) * (1.0 - fx) + self.at(x1, y0) * fx;
        let bot = self.at(x0, y1) * (1.0 - fx) + self.at(x1, y1) * fx;
        Some(top * (1.0 - fy) + bot * fy)
    }
}

/// The largest shift searched, in pixels.
pub const MAX_SHIFT: i32 = 24;
/// Below this correlation the two pictures are not the same frame.
pub const MIN_CORRELATION: f32 = 0.5;

/// The measured shift: the JPEG pixel (x, y) shows what the develop shows at (x + dx, y + dy).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Shift {
    pub dx: f32,
    pub dy: f32,
    pub correlation: f32,
}

fn box_blur(p: &Plane, r: usize) -> Plane {
    let (w, h) = (p.w, p.h);
    // Summed-area table.
    let mut sat = vec![0f64; (w + 1) * (h + 1)];
    for y in 0..h {
        let mut row = 0f64;
        for x in 0..w {
            row += p.at(x, y) as f64;
            sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row;
        }
    }
    let mut out = vec![0f32; w * h];
    for y in 0..h {
        let (y0, y1) = (y.saturating_sub(r), (y + r + 1).min(h));
        for x in 0..w {
            let (x0, x1) = (x.saturating_sub(r), (x + r + 1).min(w));
            let s = sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1] - sat[y1 * (w + 1) + x0] + sat[y0 * (w + 1) + x0];
            out[y * w + x] = (s / ((x1 - x0) * (y1 - y0)) as f64) as f32;
        }
    }
    Plane::new(w, h, out)
}

/// Log brightness, high-passed: independent of exposure and (locally) of tone curve.
pub fn structure(p: &Plane) -> Plane {
    let logp = Plane::new(p.w, p.h, p.v.iter().map(|v| v.max(1e-4).log2()).collect());
    let blur = box_blur(&logp, 8);
    Plane::new(p.w, p.h, logp.v.iter().zip(&blur.v).map(|(a, b)| a - b).collect())
}

fn downsample(p: &Plane, f: usize) -> Plane {
    let (w, h) = (p.w / f, p.h / f);
    let mut v = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut s = 0.0;
            for j in 0..f {
                for i in 0..f {
                    s += p.at(x * f + i, y * f + j);
                }
            }
            v[y * w + x] = s / (f * f) as f32;
        }
    }
    Plane::new(w, h, v)
}

/// Normalised cross-correlation of `a(x, y)` with `b(x + sx, y + sy)` over a central window, sampled every `step`.
fn ncc(a: &Plane, b: &Plane, sx: i32, sy: i32, margin: usize, step: usize) -> f32 {
    let (mut sa, mut sb, mut saa, mut sbb, mut sab, mut n) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
    let mut y = margin;
    while y + margin < a.h {
        let by = y as i32 + sy;
        if by >= 0 && (by as usize) < b.h {
            let mut x = margin;
            while x + margin < a.w {
                let bx = x as i32 + sx;
                if bx >= 0 && (bx as usize) < b.w {
                    let va = a.at(x, y) as f64;
                    let vb = b.at(bx as usize, by as usize) as f64;
                    sa += va;
                    sb += vb;
                    saa += va * va;
                    sbb += vb * vb;
                    sab += va * vb;
                    n += 1.0;
                }
                x += step;
            }
        }
        y += step;
    }
    if n < 16.0 {
        return -1.0;
    }
    let cov = sab / n - (sa / n) * (sb / n);
    let va = saa / n - (sa / n).powi(2);
    let vb = sbb / n - (sb / n).powi(2);
    if va <= 1e-12 || vb <= 1e-12 {
        return -1.0;
    }
    (cov / (va * vb).sqrt()) as f32
}

/// Vertex of the parabola through (-1, l), (0, c), (1, r), clamped to ±0.5.
fn parabola(l: f32, c: f32, r: f32) -> f32 {
    let d = l - 2.0 * c + r;
    if d.abs() < 1e-9 { 0.0 } else { (0.5 * (l - r) / d).clamp(-0.5, 0.5) }
}

/// Measure the shift between a JPEG's brightness and the develop's (same size). None when they are not the same
/// picture (best correlation below `MIN_CORRELATION`) or too small to compare.
pub fn measure_shift(jpeg: &Plane, develop: &Plane) -> Option<Shift> {
    if jpeg.w != develop.w || jpeg.h != develop.h || jpeg.w < 96 || jpeg.h < 96 {
        return None;
    }
    let (a, b) = (structure(jpeg), structure(develop));
    // Coarse: quarter size, the whole ±24 range.
    let f = 4usize;
    let (ca, cb) = (downsample(&a, f), downsample(&b, f));
    let cr = MAX_SHIFT / f as i32;
    let cmargin = (cr as usize) + 2;
    let mut best = (0i32, 0i32, f32::MIN);
    for sy in -cr..=cr {
        for sx in -cr..=cr {
            let s = ncc(&ca, &cb, sx, sy, cmargin, 1);
            if s > best.2 {
                best = (sx, sy, s);
            }
        }
    }
    // Fine: full size around the coarse best.
    let margin = MAX_SHIFT as usize + 4;
    let step = ((a.w.min(a.h) / 256).max(1)).min(4);
    let (cx, cy) = (best.0 * f as i32, best.1 * f as i32);
    let mut fine = (cx, cy, f32::MIN);
    for sy in (cy - f as i32)..=(cy + f as i32) {
        for sx in (cx - f as i32)..=(cx + f as i32) {
            if sx.abs() > MAX_SHIFT + 1 || sy.abs() > MAX_SHIFT + 1 {
                continue;
            }
            let s = ncc(&a, &b, sx, sy, margin, step);
            if s > fine.2 {
                fine = (sx, sy, s);
            }
        }
    }
    if fine.2 < MIN_CORRELATION {
        return None;
    }
    let (sx, sy, c) = fine;
    let dx = parabola(ncc(&a, &b, sx - 1, sy, margin, step), c, ncc(&a, &b, sx + 1, sy, margin, step));
    let dy = parabola(ncc(&a, &b, sx, sy - 1, margin, step), c, ncc(&a, &b, sx, sy + 1, margin, step));
    Some(Shift { dx: sx as f32 + dx, dy: sy as f32 + dy, correlation: c })
}

/// Whether a point may be sampled: away from every edge by the shift plus a margin, and outside the corners (normalised
/// distance from the centre above 1.2, where vignetting and distortion corrections differ most).
pub fn usable(x: f32, y: f32, w: usize, h: usize, shift: &Shift) -> bool {
    let mx = (MAX_SHIFT as f32 + shift.dx.abs()).max(0.04 * w as f32);
    let my = (MAX_SHIFT as f32 + shift.dy.abs()).max(0.04 * h as f32);
    if x < mx || y < my || x > w as f32 - 1.0 - mx || y > h as f32 - 1.0 - my {
        return false;
    }
    let (cx, cy) = ((w as f32 - 1.0) / 2.0, (h as f32 - 1.0) / 2.0);
    let r2 = ((x - cx) / cx).powi(2) + ((y - cy) / cy).powi(2);
    r2 <= 1.2 * 1.2
}

#[cfg(test)]
pub(crate) mod synth {
    /// Value noise: a hashed lattice every `cell` pixels, smoothly interpolated (so any sub-pixel position is exact).
    fn value_noise(x: f32, y: f32, cell: f32, seed: u32) -> f32 {
        let hash = |i: i32, j: i32| {
            let mut h = (i as u32).wrapping_mul(0x9E37_79B1) ^ (j as u32).wrapping_mul(0x85EB_CA77) ^ seed;
            h ^= h >> 15;
            h = h.wrapping_mul(0x2C1B_3C6D);
            h ^= h >> 12;
            (h & 0xFFFF) as f32 / 65535.0 - 0.5
        };
        let (gx, gy) = (x / cell, y / cell);
        let (i, j) = (gx.floor() as i32, gy.floor() as i32);
        let s = |t: f32| t * t * (3.0 - 2.0 * t);
        let (fx, fy) = (s(gx - gx.floor()), s(gy - gy.floor()));
        let top = hash(i, j) * (1.0 - fx) + hash(i + 1, j) * fx;
        let bot = hash(i, j + 1) * (1.0 - fx) + hash(i + 1, j + 1) * fx;
        top * (1.0 - fy) + bot * fy
    }

    /// A synthetic scene with texture at several scales, linear light.
    pub fn scene(x: f32, y: f32) -> f32 {
        let a = (x * 0.071).sin() * (y * 0.053).cos();
        let d = (x * 0.013 - y * 0.021).cos() * 0.8;
        let n = 2.0 * value_noise(x, y, 4.0, 1) + 1.5 * value_noise(x, y, 11.0, 2) + value_noise(x, y, 29.0, 3);
        (2f32).powf(-3.0 + 0.8 * (a + d) + 1.5 * n)
    }
}

#[cfg(test)]
mod tests {
    use super::synth::scene;
    use super::*;

    fn render(w: usize, h: usize, dx: f32, dy: f32, tone: impl Fn(f32) -> f32) -> Plane {
        let mut v = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                v.push(tone(scene(x as f32 + dx, y as f32 + dy)));
            }
        }
        Plane::new(w, h, v)
    }

    #[test]
    fn known_shifts_are_found_within_half_a_pixel_whatever_the_exposure_and_tone() {
        let (w, h) = (320, 224);
        let develop = render(w, h, 0.0, 0.0, |v| v);
        for (dx, dy) in [(0.0, 0.0), (3.4, -1.7), (-11.25, 7.6), (19.5, -22.3), (-23.0, 23.0), (0.5, 0.5)] {
            // The JPEG: shifted, under-exposed by 1.5 stops and through a different tone curve.
            let jpeg = render(w, h, dx, dy, |v| (v * 0.35).powf(1.0 / 2.2));
            let s = measure_shift(&jpeg, &develop).expect("the same picture");
            assert!((s.dx - dx).abs() <= 0.5 && (s.dy - dy).abs() <= 0.5, "{dx},{dy} measured {s:?}");
        }
    }

    #[test]
    fn a_different_picture_is_not_aligned() {
        let (w, h) = (256, 192);
        let a = render(w, h, 0.0, 0.0, |v| v);
        let b = Plane::new(w, h, (0..w * h).map(|i| ((i * 7919 % 251) as f32 / 251.0).max(0.01)).collect());
        assert!(measure_shift(&b, &a).is_none());
    }

    #[test]
    fn edges_and_corners_are_never_sampled() {
        let s = Shift { dx: 2.0, dy: 0.0, correlation: 1.0 };
        let (w, h) = (1000, 800);
        assert!(usable(500.0, 400.0, w, h, &s));
        assert!(!usable(10.0, 400.0, w, h, &s), "edge");
        assert!(!usable(60.0, 50.0, w, h, &s), "corner");
        assert!(!usable(950.0, 760.0, w, h, &s), "corner");
    }
}

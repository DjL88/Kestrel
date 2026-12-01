//! Lens corrections on a 16-bit RGB picture: the lens's own vignetting, then distortion (`src/core/lensCorrection.ts`).
use crate::{js, par, recipe::{DistortionProfile, LensCorrection, LensCentre}};

pub const MAX_DISTORTION_K: f64 = 0.12;
pub const MAX_VIGNETTE_K: f64 = -0.6;
const MAX_GAIN: f64 = 4.0;
const MAX: f64 = 65535.0;

/// Lens centre and half-diagonal in the picture's pixels (`canvasLens`, whole-picture view).
pub fn canvas_lens(width: usize, height: usize, lens: Option<&LensCentre>) -> (f64, f64, f64) {
    let (w, h) = (width as f64, height as f64);
    let aspect = h / w;
    let (lx, ly, lr) = lens.map(|l| (l.x, l.y, l.r)).unwrap_or((0.5, 0.5, None));
    let radius = lr.unwrap_or_else(|| js::hypot(1.0, aspect) / 2.0) * w;
    (lx * w, ly * h, radius)
}

#[derive(Clone, Copy)]
enum Profile {
    PtLens { a: f64, b: f64, c: f64, centre: f64, s: f64 },
    Poly3 { k1: f64, s: f64 },
    Poly5 { k1: f64, k2: f64, s: f64 },
}

impl Profile {
    fn of(d: &DistortionProfile) -> Profile {
        let s = d.scale;
        match d.model.as_str() {
            "ptlens" => {
                let (a, b, c) = (d.k[0], d.k[1], d.k[2]);
                Profile::PtLens { a, b, c, centre: 1.0 - a - b - c, s }
            }
            "poly3" => Profile::Poly3 { k1: d.k[0], s },
            _ => Profile::Poly5 { k1: d.k[0], k2: d.k[1], s },
        }
    }
    #[inline]
    fn factor(&self, rho: f64) -> f64 {
        match *self {
            Profile::PtLens { a, b, c, centre, s } => {
                let r = rho * s;
                (a * r * r * r + b * r * r + c * r + centre) / centre
            }
            Profile::Poly3 { k1, s } => {
                let r = rho * s;
                (1.0 - k1 + k1 * r * r) / (1.0 - k1)
            }
            Profile::Poly5 { k1, k2, s } => {
                let r2 = rho * s * rho * s;
                1.0 + k1 * r2 + k2 * r2 * r2
            }
        }
    }
}

/// Where the picture is read for an output point at normalised radius rho: rho times this factor.
#[derive(Clone, Copy)]
struct Radial { manual: Option<f64>, profile: Option<Profile> }

impl Radial {
    #[inline]
    fn at(&self, rho: f64) -> f64 {
        match (self.manual, self.profile) {
            (Some(k), Some(p)) => { let m = 1.0 + k * rho * rho; m * p.factor(rho * m) }
            (Some(k), None) => 1.0 + k * rho * rho,
            (None, Some(p)) => p.factor(rho),
            (None, None) => 1.0,
        }
    }
}

fn to_linear(v: f64) -> f64 { if v <= 0.04045 { v / 12.92 } else { js::pow((v + 0.055) / 1.055, 2.4) } }
fn to_display(v: f64) -> f64 { if v <= 0.0031308 { v * 12.92 } else { 1.055 * js::pow(v, 1.0 / 2.4) - 0.055 } }

fn apply_vignetting(data: &mut [u16], width: usize, k: f64, profile: Option<([f64; 3], f64)>, cx: f64, cy: f64, radius: f64) {
    par::rows(data, width * 3, |y, row| {
        let dy = (y as f64 + 0.5 - cy) / radius;
        for x in 0..width {
            let dx = (x as f64 + 0.5 - cx) / radius;
            let r2 = dx * dx + dy * dy;
            let mut fall = 1.0 + k * r2;
            if let Some((pk, scale)) = profile {
                let p2 = r2 * scale * scale;
                fall *= 1.0 + pk[0] * p2 + pk[1] * p2 * p2 + pk[2] * p2 * p2 * p2;
            }
            let gain = js::min(MAX_GAIN, 1.0 / js::max(1e-3, fall));
            if gain == 1.0 {
                continue;
            }
            for c in 0..3 {
                let i = x * 3 + c;
                let linear = to_linear(row[i] as f64 / MAX);
                row[i] = js::round(js::min(1.0, to_display(js::min(1.0, linear * gain))) * MAX) as u16;
            }
        }
    });
}

fn fill_scale(width: usize, height: usize, factor: &Radial, cx: f64, cy: f64, radius: f64) -> f64 {
    let (w, h) = (width as f64, height as f64);
    let mut edge: Vec<(f64, f64)> = Vec::with_capacity(68);
    for t in 0..=16 {
        let u = (t as f64 / 16.0) * w;
        let v = (t as f64 / 16.0) * h;
        edge.extend_from_slice(&[(u, 0.0), (u, h), (0.0, v), (w, v)]);
    }
    let fits = |z: f64| {
        edge.iter().all(|&(x, y)| {
            let dx = (x - cx) / z;
            let dy = (y - cy) / z;
            let f = factor.at(js::hypot(dx, dy) / radius);
            let sx = cx + dx * f;
            let sy = cy + dy * f;
            sx >= -0.5 && sx <= w + 0.5 && sy >= -0.5 && sy <= h + 0.5
        })
    };
    if fits(1.0) {
        return 1.0;
    }
    let (mut low, mut high) = (1.0f64, 2.0f64);
    while !fits(high) && high < 8.0 {
        high *= 2.0;
    }
    for _ in 0..30 {
        let mid = (low + high) / 2.0;
        if fits(mid) { high = mid } else { low = mid }
    }
    high
}

fn apply_distortion(data: &mut [u16], width: usize, height: usize, factor: Radial, cx: f64, cy: f64, radius: f64) {
    let source = data.to_vec();
    let z = fill_scale(width, height, &factor, cx, cy, radius);
    let inv = 1.0 / radius;
    let (wm1, hm1) = ((width - 1) as f64, (height - 1) as f64);
    par::rows(data, width * 3, |y, row| {
        let dy = (y as f64 + 0.5 - cy) / z;
        for x in 0..width {
            let dx = (x as f64 + 0.5 - cx) / z;
            let f = factor.at((dx * dx + dy * dy).sqrt() * inv);
            let fx = js::min(wm1, js::max(0.0, cx + dx * f - 0.5));
            let fy = js::min(hm1, js::max(0.0, cy + dy * f - 0.5));
            let (x0, y0) = (fx.floor() as usize, fy.floor() as usize);
            let (x1, y1) = ((x0 + 1).min(width - 1), (y0 + 1).min(height - 1));
            let (tx, ty) = (fx - x0 as f64, fy - y0 as f64);
            let (a, b, c, d) = ((y0 * width + x0) * 3, (y0 * width + x1) * 3, (y1 * width + x0) * 3, (y1 * width + x1) * 3);
            for ch in 0..3 {
                let (sa, sb, sc, sd) = (source[a + ch] as f64, source[b + ch] as f64, source[c + ch] as f64, source[d + ch] as f64);
                let top = sa + (sb - sa) * tx;
                let bottom = sc + (sd - sc) * tx;
                row[x * 3 + ch] = js::round(js::min(MAX, js::max(0.0, top + (bottom - top) * ty))) as u16;
            }
        }
    });
}

/// Vignetting first, then distortion. In place. Does nothing for an invalid or empty correction, as the TypeScript.
pub fn apply_lens_correction(data: &mut [u16], width: usize, height: usize, lens: Option<&LensCorrection>, centre: Option<&LensCentre>) {
    let Some(lens) = lens else { return };
    if !lens.valid() || !lens.has_correction() || width == 0 || height == 0 {
        return;
    }
    let (cx, cy, radius) = canvas_lens(width, height, centre);
    let vignette = lens.profile.as_ref().and_then(|p| p.vignetting.as_ref()).map(|v| ([v.k[0], v.k[1], v.k[2]], v.scale));
    let manual_vignetting = lens.vignetting.unwrap_or(0.0);
    if manual_vignetting != 0.0 || vignette.is_some() {
        apply_vignetting(data, width, manual_vignetting * MAX_VIGNETTE_K, vignette, cx, cy, radius);
    }
    let k = -lens.distortion.unwrap_or(0.0) * MAX_DISTORTION_K;
    let profile = lens.profile.as_ref().and_then(|p| p.distortion.as_ref()).map(Profile::of);
    let factor = Radial { manual: if k != 0.0 { Some(k) } else { None }, profile };
    if factor.manual.is_some() || factor.profile.is_some() {
        apply_distortion(data, width, height, factor, cx, cy, radius);
    }
}

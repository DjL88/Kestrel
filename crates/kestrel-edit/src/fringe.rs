//! Colour fringes: lateral chromatic aberration, then purple and green fringes (`src/core/fringe.ts`).
use crate::{js, par, recipe::{Defringe, LateralCa, LensCentre}};

pub const MAX_CA_SCALE: f64 = 0.002;
const EDGE_RADIUS: f64 = 1.0 / 1200.0;
const MAX: f64 = 65535.0;

/// Where the lens's centre falls on the picture (`canvasLensCentre`, whole-picture view).
pub fn canvas_lens_centre(width: usize, height: usize, lens: Option<&LensCentre>) -> (f64, f64) {
    let (lx, ly) = lens.map(|l| (l.x, l.y)).unwrap_or((0.5, 0.5));
    (lx * width as f64, ly * height as f64)
}

fn cubic_weights(t: f64, out: &mut [f32]) {
    let t2 = t * t;
    let t3 = t2 * t;
    out[0] = (-0.5 * t3 + t2 - 0.5 * t) as f32;
    out[1] = (1.5 * t3 - 2.5 * t2 + 1.0) as f32;
    out[2] = (-1.5 * t3 + 2.0 * t2 + 0.5 * t) as f32;
    out[3] = (0.5 * t3 - 0.5 * t2) as f32;
}

fn scale_taps(length: usize, centre: f64, m: f64) -> (Vec<i64>, Vec<f32>) {
    let mut first = vec![0i64; length];
    let mut weights = vec![0f32; length * 4];
    for i in 0..length {
        let f = centre + (i as f64 + 0.5 - centre) * (1.0 + m) - 0.5;
        let i0 = f.floor();
        first[i] = i0 as i64 - 1;
        cubic_weights(f - i0, &mut weights[i * 4..i * 4 + 4]);
    }
    (first, weights)
}

fn apply_lateral_ca(data: &mut [u16], width: usize, height: usize, ca: (f64, f64), cx: f64, cy: f64) {
    let (red, blue) = ca;
    if red == 0.0 && blue == 0.0 {
        return;
    }
    let mut across = vec![0f32; width * height];
    for (channel, amount) in [(0usize, red), (2usize, blue)] {
        if amount == 0.0 {
            continue;
        }
        let m = amount * MAX_CA_SCALE;
        let (fx, wx) = scale_taps(width, cx, m);
        let (fy, wy) = scale_taps(height, cy, m);
        {
            let src: &[u16] = data;
            par::rows(&mut across, width, |y, row| {
                let base = y * width;
                for x in 0..width {
                    let f = fx[x];
                    let w = x * 4;
                    let mut sum = 0.0f64;
                    for k in 0..4 {
                        let col = (f + k as i64).clamp(0, width as i64 - 1) as usize;
                        sum += wx[w + k] as f64 * src[(base + col) * 3 + channel] as f64;
                    }
                    row[x] = sum as f32;
                }
            });
        }
        let across = &across;
        par::rows(data, width * 3, |y, row| {
            let f = fy[y];
            let w = y * 4;
            let h1 = height as i64 - 1;
            let r = |k: i64| (f + k).clamp(0, h1) as usize * width;
            let (r0, r1, r2, r3) = (r(0), r(1), r(2), r(3));
            let (w0, w1, w2, w3) = (wy[w] as f64, wy[w + 1] as f64, wy[w + 2] as f64, wy[w + 3] as f64);
            for x in 0..width {
                let v = w0 * across[r0 + x] as f64 + w1 * across[r1 + x] as f64 + w2 * across[r2 + x] as f64 + w3 * across[r3 + x] as f64;
                row[x * 3 + channel] = js::round(if v < 0.0 { 0.0 } else if v > MAX { MAX } else { v }) as u16;
            }
        });
    }
}

/// Separable max - min over a square window.
fn local_range(plane: &[f32], width: usize, height: usize, r: usize) -> Vec<f32> {
    let mut hi_h = vec![0f32; plane.len()];
    let mut lo_h = vec![0f32; plane.len()];
    {
        let mut both: Vec<(f32, f32)> = vec![(0.0, 0.0); plane.len()];
        par::rows(&mut both, width, |y, row| {
            let base = y * width;
            for x in 0..width {
                let (mut hi, mut lo) = (f32::NEG_INFINITY, f32::INFINITY);
                for k in x.saturating_sub(r)..=(x + r).min(width - 1) {
                    let v = plane[base + k];
                    if v > hi { hi = v }
                    if v < lo { lo = v }
                }
                row[x] = (hi, lo);
            }
        });
        for (i, (hi, lo)) in both.into_iter().enumerate() {
            hi_h[i] = hi;
            lo_h[i] = lo;
        }
    }
    let mut out = vec![0f32; plane.len()];
    par::rows(&mut out, width, |y, row| {
        for x in 0..width {
            let (mut hi, mut lo) = (f32::NEG_INFINITY, f32::INFINITY);
            for k in y.saturating_sub(r)..=(y + r).min(height - 1) {
                let p = k * width + x;
                if hi_h[p] > hi { hi = hi_h[p] }
                if lo_h[p] < lo { lo = lo_h[p] }
            }
            row[x] = (hi as f64 - lo as f64) as f32;
        }
    });
    out
}

fn smooth(low: f64, high: f64, x: f64) -> f64 {
    let t = js::min(1.0, js::max(0.0, (x - low) / (high - low)));
    t * t * (3.0 - 2.0 * t)
}

fn hue_band(hue: f64, centre: f64, half: f64, feather: f64) -> f64 {
    let d = (((hue - centre + 540.0) % 360.0) - 180.0).abs();
    1.0 - smooth(half, half + feather, d)
}

fn apply_defringe(data: &mut [u16], width: usize, height: usize, (purple, green): (f64, f64), image_edge: f64) {
    if purple == 0.0 && green == 0.0 {
        return;
    }
    let count = width * height;
    let mut luma = vec![0f32; count];
    {
        let src: &[u16] = data;
        par::rows(&mut luma, width, |y, row| {
            for x in 0..width {
                let i = (y * width + x) * 3;
                row[x] = ((0.2126 * src[i] as f64 + 0.7152 * src[i + 1] as f64 + 0.0722 * src[i + 2] as f64) / MAX) as f32;
            }
        });
    }
    let radius = js::max(2.0, js::round(EDGE_RADIUS * image_edge * 3.0)) as usize;
    let range = local_range(&luma, width, height, radius);
    par::rows(data, width * 3, |y, row| {
        for x in 0..width {
            let p = y * width + x;
            let edge = smooth(0.18, 0.4, range[p] as f64);
            if edge <= 0.0 {
                continue;
            }
            let i = x * 3;
            let (r, g, b) = (row[i] as f64 / MAX, row[i + 1] as f64 / MAX, row[i + 2] as f64 / MAX);
            let hi = js::max(js::max(r, g), b);
            let lo = js::min(js::min(r, g), b);
            let chroma = hi - lo;
            if chroma < 0.03 {
                continue;
            }
            let hue = if hi == r { 60.0 * (((g - b) / chroma + 6.0) % 6.0) } else if hi == g { 60.0 * ((b - r) / chroma + 2.0) } else { 60.0 * ((r - g) / chroma + 4.0) };
            let strength = js::min(1.0, edge * smooth(0.03, 0.12, chroma) * js::max(
                purple * hue_band(hue, 285.0, 35.0, 20.0),
                green * hue_band(hue, 120.0, 40.0, 20.0),
            ));
            if strength <= 0.0 {
                continue;
            }
            let yv = luma[p] as f64;
            row[i] = js::round(js::min(1.0, js::max(0.0, r + (yv - r) * strength)) * MAX) as u16;
            row[i + 1] = js::round(js::min(1.0, js::max(0.0, g + (yv - g) * strength)) * MAX) as u16;
            row[i + 2] = js::round(js::min(1.0, js::max(0.0, b + (yv - b) * strength)) * MAX) as u16;
        }
    });
}

/// Both corrections, lateral first. In place.
pub fn apply_fringe(data: &mut [u16], width: usize, height: usize, ca: Option<&LateralCa>, defringe: Option<&Defringe>, centre: Option<&LensCentre>) {
    let has_ca = ca.is_some_and(|c| c.has());
    let has_defringe = defringe.is_some_and(|d| d.has());
    if !has_ca && !has_defringe || width == 0 || height == 0 {
        return;
    }
    let (cx, cy) = canvas_lens_centre(width, height, centre);
    if let Some(valid) = ca.and_then(|c| c.valid()) {
        apply_lateral_ca(data, width, height, valid, cx, cy);
    }
    if let Some(valid) = defringe.and_then(|d| d.valid()) {
        apply_defringe(data, width, height, valid, width.max(height) as f64);
    }
}

//! Colour noise (`src/core/chromaDenoise16.ts`) and luminance noise with tonal zones (`src/core/luminanceDenoise.ts`,
//! `src/core/denoiseZones.ts`) on 16-bit RGB. The TypeScript works in bands that always read the original samples; here
//! every row reads one untouched copy, which is the same thing.
use crate::{js, par};

const MAX: f64 = 65535.0;
const ZONE_CENTRES: [f64; 5] = [0.05, 0.25, 0.5, 0.75, 0.95];

/// `zoneWeights`, written into an `f32` scratch as the TypeScript does (its scratch is a `Float32Array`).
fn zone_weights(brightness: f64, out: &mut [f32; 5]) {
    *out = [0.0; 5];
    let b = if brightness.is_finite() { js::min(1.0, js::max(0.0, brightness)) } else { 0.5 };
    if b <= ZONE_CENTRES[0] {
        out[0] = 1.0;
        return;
    }
    if b >= ZONE_CENTRES[4] {
        out[4] = 1.0;
        return;
    }
    let mut i = 0;
    while b > ZONE_CENTRES[i + 1] {
        i += 1;
    }
    let t = (b - ZONE_CENTRES[i]) / (ZONE_CENTRES[i + 1] - ZONE_CENTRES[i]);
    let t = t * t * (3.0 - 2.0 * t);
    out[i] = (1.0 - t) as f32;
    out[i + 1] = t as f32;
}

/// `strengthAt`: the global strength plus each zone's strength times its weight, bounded to 0..2.
pub fn strength_at(global: f64, zones: &[f64; 5], brightness: f64) -> f64 {
    let mut w = [0f32; 5];
    zone_weights(brightness, &mut w);
    let mut total = global;
    for i in 0..5 {
        total += zones[i] * w[i] as f64;
    }
    js::min(2.0, js::max(0.0, total))
}

/// `denoiseChromaRgb16`. In place.
pub fn denoise_chroma(px: &mut [u16], width: usize, height: usize, strength: f64, radius: i64) -> Result<(), String> {
    if width < 1 || height < 1 || width * height > 80_000_000 || px.len() != width * height * 3 {
        return Err("Invalid or unsupported full-resolution 16-bit image dimensions.".into());
    }
    if !strength.is_finite() || !(0.0..=1.0).contains(&strength) || !(radius == 1 || radius == 2) {
        return Err("16-bit noise reduction must have a strength of 0–1 and a 1–2 pixel radius.".into());
    }
    if strength == 0.0 || (width == 1 && height == 1) {
        return Ok(());
    }
    let source = px.to_vec();
    let luma: Vec<f32> = source.chunks_exact(3).map(|s| (0.2126 * s[0] as f64 + 0.7152 * s[1] as f64 + 0.0722 * s[2] as f64) as f32).collect();
    let (w, h) = (width as i64, height as i64);
    par::rows(px, width * 3, |y, row| {
        let y = y as i64;
        for x in 0..w {
            let center = (y * w + x) as usize;
            let i = center * 3;
            let y0 = luma[center] as f64;
            let dr = source[i] as f64 - y0;
            let db = source[i + 2] as f64 - y0;
            let (mut wr, mut wb, mut total) = (dr, db, 1.0);
            for dy in -radius..=radius {
                let ny = y + dy;
                if ny < 0 || ny >= h {
                    continue;
                }
                for dx in -radius..=radius {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let nx = x + dx;
                    if nx < 0 || nx >= w {
                        continue;
                    }
                    let p = (ny * w + nx) as usize;
                    let ny_l = luma[p] as f64;
                    let bright = js::max(0.0, 1.0 - (ny_l - y0).abs() / (32.0 * 257.0));
                    if bright == 0.0 {
                        continue;
                    }
                    let j = p * 3;
                    let ar = source[j] as f64 - ny_l;
                    let ab = source[j + 2] as f64 - ny_l;
                    let diff = js::max((ar - dr).abs(), (ab - db).abs());
                    let colour = js::max(0.0, 1.0 - diff / (90.0 * 257.0));
                    if colour == 0.0 {
                        continue;
                    }
                    let weight = (if dx == 0 || dy == 0 { 0.75 } else { 0.5 }) * (bright * bright) * colour;
                    wr += ar * weight;
                    wb += ab * weight;
                    total += weight;
                }
            }
            let red = y0 + dr + strength * (wr / total - dr);
            let blue = y0 + db + strength * (wb / total - db);
            let green = (y0 - 0.2126 * red - 0.0722 * blue) / 0.7152;
            let clip = |v: f64| js::max(0.0, js::min(MAX, js::round(v))) as u16;
            let o = x as usize * 3;
            row[o] = clip(red);
            row[o + 1] = clip(green);
            row[o + 2] = clip(blue);
        }
    });
    Ok(())
}

/// `denoiseLuminance` on 16-bit RGB. In place.
pub fn denoise_luminance(px: &mut [u16], width: usize, height: usize, strength: f64, zones: &[f64; 5]) -> Result<(), String> {
    if width < 1 || height < 1 || width * height > 80_000_000 || px.len() != width * height * 3 || !strength.is_finite() || !(0.0..=1.0).contains(&strength) {
        return Err("Invalid luminance denoise input.".into());
    }
    let zoned = zones.iter().any(|v| *v > 0.0);
    if strength == 0.0 && !zoned {
        return Ok(());
    }
    let widest = if zoned { js::min(1.0, strength + zones.iter().cloned().fold(f64::NEG_INFINITY, f64::max) / 2.0) } else { strength };
    let radius: i64 = if widest > 0.5 { 2 } else { 1 };
    let source = px.to_vec();
    let luma: Vec<f32> = source.chunks_exact(3).map(|s| ((0.2126 * s[0] as f64 + 0.7152 * s[1] as f64 + 0.0722 * s[2] as f64) / MAX) as f32).collect();
    let (w, h) = (width as i64, height as i64);
    par::rows(px, width * 3, |y, row| {
        let y = y as i64;
        for x in 0..w {
            let p = (y * w + x) as usize;
            let i = p * 3;
            let center = luma[p] as f64;
            let r = source[i] as f64 / MAX - center;
            let b = source[i + 2] as f64 / MAX - center;
            let (mut sum, mut weights) = (center, 1.0);
            for dy in -radius..=radius {
                for dx in -radius..=radius {
                    if (dx == 0 && dy == 0) || x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h {
                        continue;
                    }
                    let q = (p as i64 + dy * w + dx) as usize;
                    let j = q * 3;
                    let adjacent = luma[q] as f64;
                    let similarity = js::max(0.0, 1.0 - (adjacent - center).abs() / 0.085);
                    let chroma = js::max((source[j] as f64 / MAX - adjacent - r).abs(), (source[j + 2] as f64 / MAX - adjacent - b).abs());
                    let weight = similarity * similarity * js::max(0.0, 1.0 - chroma / 0.12) / (1 + dx * dx + dy * dy) as f64;
                    sum += adjacent * weight;
                    weights += weight;
                }
            }
            let low = source[i].min(source[i + 1]).min(source[i + 2]) as f64;
            let high = source[i].max(source[i + 1]).max(source[i + 2]) as f64;
            let smoothed = sum / weights;
            let here = if zoned { strength_at(strength * 2.0, zones, smoothed) / 2.0 } else { strength };
            let shift = js::round(js::max(-low, js::min(MAX - high, (smoothed - center) * here * MAX)));
            let o = x as usize * 3;
            for c in 0..3 {
                row[o + c] = (source[i + c] as f64 + shift) as u16;
            }
        }
    });
    Ok(())
}

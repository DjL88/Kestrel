//! 16-bit sRGB to linear light and back (`src/core/linearRgb16.ts`).
use crate::js;
use std::sync::OnceLock;

static LINEAR: OnceLock<Vec<f32>> = OnceLock::new();

/// Linear light of every 16-bit sRGB code, as `Float32Array` (the TypeScript's `LINEAR` table).
pub fn linear_table() -> &'static [f32] {
    LINEAR.get_or_init(|| {
        (0..65536u32)
            .map(|i| {
                let c = i as f64 / 65535.0;
                (if c <= 0.04045 { c / 12.92 } else { js::pow((c + 0.055) / 1.055, 2.4) }) as f32
            })
            .collect()
    })
}

#[inline]
pub fn decode(sample: u16) -> f32 { linear_table()[sample as usize] }

/// `encodeSrgb16`: linear light (clamped to 0..1) to a 16-bit sRGB code.
#[inline]
pub fn encode(linear: f64) -> u16 {
    let c = js::min(1.0, js::max(0.0, linear));
    js::round((if c <= 0.0031308 { 12.92 * c } else { 1.055 * js::pow(c, 1.0 / 2.4) - 0.055 }) * 65535.0) as u16
}

/// `encode8` (ownDenoise.ts): linear light to an 8-bit sRGB level, unrounded.
#[inline]
pub fn encode8(v: f64) -> f64 {
    let c = if v <= 0.0 { 0.0 } else if v >= 1.0 { 1.0 } else { v };
    255.0 * (if c <= 0.0031308 { c * 12.92 } else { 1.055 * js::pow(c, 1.0 / 2.4) - 0.055 })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_is_exact_for_every_code() {
        for v in 0..=65535u16 {
            assert_eq!(encode(decode(v) as f64), v, "code {v}");
        }
    }
}

//! JavaScript's number rules where they differ from Rust's, so this crate gives the samples `src/core/master16.ts` gives.
//! The TypeScript keeps pixels in `Float32Array`s but does its arithmetic in doubles; the ports here do the same: f64
//! arithmetic, `f32` (Math.fround) at every store into a float array.

/// `Math.round`: halves go up (towards +infinity), not away from zero.
#[inline]
pub fn round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// `Math.hypot(a, b)` as V8 computes it: scaled by the larger value, Kahan-compensated sum, then the square root.
#[inline]
pub fn hypot(a: f64, b: f64) -> f64 {
    let (a, b) = (a.abs(), b.abs());
    let max = if a > b { a } else { b };
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0;
    let mut compensation = 0.0;
    for v in [a, b] {
        let n = v / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/// `Math.min(a, b)` for numbers that are never NaN here.
#[inline]
pub fn min(a: f64, b: f64) -> f64 { if a < b { a } else { b } }
/// `Math.max(a, b)` for numbers that are never NaN here.
#[inline]
pub fn max(a: f64, b: f64) -> f64 { if a > b { a } else { b } }

#[inline]
pub fn pow(x: f64, y: f64) -> f64 { libm::pow(x, y) }

/// Median as `ownDenoise.ts` and `ownDenoiseImage.ts` take it: sorted ascending, the element at `len >> 1`; 0 when empty.
pub fn median(values: &mut [f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    values[values.len() >> 1]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_matches_javascript() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(-0.5), 0.0);
        assert_eq!(round(0.49999999999999994), 0.0);
        assert_eq!(round(65534.5), 65535.0);
    }

    #[test]
    fn hypot_is_close_to_exact() {
        assert_eq!(hypot(3.0, 4.0), 5.0);
        assert_eq!(hypot(0.0, -2.0), 2.0);
        assert!((hypot(1.0, 1.0) - std::f64::consts::SQRT_2).abs() < 1e-15);
    }
}

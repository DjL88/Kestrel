//! Robust statistics shared by the fits: medians, Huber estimates, a Theil–Sen line and the per-pair weights.
//!
//! No single photograph may decide a camera's look. Each pair's samples share one weight budget, capped so that no pair
//! carries more than a tenth of the total (or 1/N with fewer than ten pairs), and pairs with more than 1% clipped samples
//! count half. Within a fit, Huber weights stop odd samples (a moving bird, a reflection) pulling the result.

/// Median of the values (None when empty).
pub fn median(v: &[f64]) -> Option<f64> {
    let mut s: Vec<f64> = v.iter().copied().filter(|x| x.is_finite()).collect();
    if s.is_empty() {
        return None;
    }
    s.sort_by(|a, b| a.total_cmp(b));
    let n = s.len();
    Some(if n % 2 == 1 { s[n / 2] } else { 0.5 * (s[n / 2 - 1] + s[n / 2]) })
}

/// Weighted median of (value, weight) pairs.
pub fn weighted_median(v: &[(f64, f64)]) -> Option<f64> {
    let mut s: Vec<(f64, f64)> = v.iter().copied().filter(|(x, w)| x.is_finite() && *w > 0.0).collect();
    if s.is_empty() {
        return None;
    }
    s.sort_by(|a, b| a.0.total_cmp(&b.0));
    let total: f64 = s.iter().map(|(_, w)| w).sum();
    let mut acc = 0.0;
    for (x, w) in &s {
        acc += w;
        if acc >= 0.5 * total {
            return Some(*x);
        }
    }
    s.last().map(|(x, _)| *x)
}

/// Huber's tuning constant (95% efficiency on Gaussian data).
pub const HUBER_K: f64 = 1.345;

/// Huber weight for a residual at a given scale.
#[inline]
pub fn huber_weight(r: f64, scale: f64) -> f64 {
    let a = r.abs();
    if a <= HUBER_K * scale { 1.0 } else { HUBER_K * scale / a }
}

/// Robust scale: 1.4826 × the weighted median absolute deviation, never below `floor`.
pub fn mad_scale(res: &[(f64, f64)], floor: f64) -> f64 {
    let abs: Vec<(f64, f64)> = res.iter().map(|(r, w)| (r.abs(), *w)).collect();
    (1.4826 * weighted_median(&abs).unwrap_or(0.0)).max(floor)
}

/// Theil–Sen line through (x, y): (intercept at x = 0, slope). Median of pairwise slopes, then median intercept.
pub fn theil_sen(points: &[(f64, f64)]) -> Option<(f64, f64)> {
    let mut slopes = Vec::new();
    for i in 0..points.len() {
        for j in i + 1..points.len() {
            let dx = points[j].0 - points[i].0;
            if dx.abs() > 1e-9 {
                slopes.push((points[j].1 - points[i].1) / dx);
            }
        }
    }
    let slope = median(&slopes)?;
    let intercepts: Vec<f64> = points.iter().map(|(x, y)| y - slope * x).collect();
    Some((median(&intercepts)?, slope))
}

/// Largest share of the total weight one pair may carry.
pub fn max_share(pairs: usize) -> f64 {
    (1.0 / pairs.max(1) as f64).max(0.10)
}

/// Per-sample weight for each pair. A pair's total starts as its sample count (halved when more than 1% of its samples
/// are clipped), is capped at twice the median pair's, and is then cut until no pair has more than `max_share`.
pub fn pair_weights(counts: &[usize], clipped: &[f32]) -> Vec<f64> {
    let n = counts.len();
    if n == 0 {
        return Vec::new();
    }
    let mut total: Vec<f64> = counts
        .iter()
        .zip(clipped)
        .map(|(c, k)| *c as f64 * if *k > 0.01 { 0.5 } else { 1.0 })
        .collect();
    let med = median(&counts.iter().map(|c| *c as f64).collect::<Vec<_>>()).unwrap_or(1.0).max(1.0);
    for t in total.iter_mut() {
        *t = t.min(2.0 * med);
    }
    let s = max_share(n);
    if s < 1.0 {
        for _ in 0..100 {
            let sum: f64 = total.iter().sum();
            let mut changed = false;
            for t in total.iter_mut() {
                if *t > s * sum * (1.0 + 1e-9) {
                    let others = sum - *t;
                    *t = s * others / (1.0 - s);
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
    }
    total.iter().zip(counts).map(|(t, c)| if *c == 0 { 0.0 } else { t / *c as f64 }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_pair_with_most_of_the_samples_gets_at_most_a_tenth_of_the_weight() {
        // 12 pairs: one holds 80% of all samples.
        let mut counts = vec![100usize; 11];
        counts.insert(3, 4400);
        let clipped = vec![0.0f32; 12];
        let w = pair_weights(&counts, &clipped);
        let totals: Vec<f64> = w.iter().zip(&counts).map(|(w, c)| w * *c as f64).collect();
        let sum: f64 = totals.iter().sum();
        assert!(counts[3] as f64 / counts.iter().sum::<usize>() as f64 >= 0.8);
        assert!(totals[3] / sum <= 0.10 + 1e-9, "share {}", totals[3] / sum);
        // The others keep equal weight.
        assert!((totals[0] - totals[11]).abs() < 1e-9);
    }

    #[test]
    fn clipped_pairs_count_half() {
        let mut clipped = vec![0.0f32; 12];
        clipped[1] = 0.05;
        let w = pair_weights(&[100; 12], &clipped);
        assert!((w[1] / w[0] - 0.5).abs() < 1e-9);
    }

    #[test]
    fn medians_huber_and_theil_sen() {
        assert_eq!(median(&[3.0, 1.0, 2.0]), Some(2.0));
        assert_eq!(weighted_median(&[(1.0, 1.0), (2.0, 5.0), (3.0, 1.0)]), Some(2.0));
        let mut pts: Vec<(f64, f64)> = (0..20).map(|i| (i as f64, 1.0 + 0.5 * i as f64)).collect();
        pts[4].1 = 100.0;
        let (a, b) = theil_sen(&pts).unwrap();
        assert!((a - 1.0).abs() < 1e-9 && (b - 0.5).abs() < 1e-9);
        assert!(huber_weight(10.0, 1.0) < 0.2 && huber_weight(0.5, 1.0) == 1.0);
    }
}

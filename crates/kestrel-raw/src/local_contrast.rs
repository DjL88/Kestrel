//! The camera's local contrast, measured and matched (part of the As shot look, `camera_look`).
//!
//! A camera's JPEG has more contrast at small and middle scales than a global tone curve gives: on top of its sharpening,
//! a picture style adds mid-range sharpening and clarity (Nikon's Picture Controls do both). With the tone curves matched
//! on a 64 px grid, Kestrel's develop of the Nikon Z 8 sample still had only 0.75 to 0.84 of the camera JPEG's contrast
//! at every scale from 1 to 32 px, which is most of why it looked flatter than the camera's picture at 100%.
//!
//! Three luminance bands are measured, at fixed fractions of the picture's long edge (so the half-size develop and a
//! smaller camera JPEG measure the same detail): about 0 to 2, 2 to 8 and 8 to 32 px on a 8,256 px frame. The finest is
//! left to capture sharpening; for the other two, each band's
//! RMS on the camera's JPEG over ours gives how much to boost it; bands are only ever boosted (never smoothed), at most
//! by `MAX_GAIN`, and only those the camera's JPEG is large enough to measure. The boost is added to all three channels
//! alike (colour unchanged) and limited softly where it is large, so strong edges don't grow halos.
//!
//! Pure: no files, no clock, no platform calls.

use rayon::prelude::*;

/// Band edges as fractions of the long edge (Gaussian sigmas): 2, 8 and 32 px on an 8,256 px frame.
const SIGMAS: [f32; 3] = [1.0 / 4096.0, 1.0 / 1024.0, 1.0 / 256.0];
/// The largest boost per band (added share of the band).
pub const MAX_GAIN: f32 = 0.6;
/// The largest total change, display scale (6 levels). Below it the boost is applied almost unchanged (texture gets the
/// camera's local contrast); towards it the change levels off, so the strongest edges (a tree against the sky) gain at
/// most this.
const SOFT_LIMIT: f32 = 0.025;
/// A band is measured only where its sigma is at least this many pixels of the picture measured.
const MIN_SIGMA_PX: f32 = 1.0;

/// A smoothed copy of a plane, possibly at a lower resolution (read back bilinearly at full size).
struct Smoothed { factor: usize, w: usize, h: usize, data: Vec<f32> }

/// Where `Smoothed::at` reads along one axis for each full-size position: the two samples and the weight of the second.
/// Worked out once per column and once per row instead of at every pixel; the same numbers as `at`.
struct Taps(Vec<(usize, usize, f32)>);

impl Taps {
    fn new(factor: usize, size: usize, full: usize) -> Taps {
        let f = factor as f32;
        Taps((0..full).map(|x| {
            let fx = ((x as f32 + 0.5) / f - 0.5).clamp(0.0, (size - 1) as f32);
            let x0 = fx as usize;
            (x0, (x0 + 1).min(size - 1), fx - x0 as f32)
        }).collect())
    }
}

impl Smoothed {
    /// `at` for a whole row `y` of the full-size picture, with its columns' taps (`Taps::new(factor, w, full w)`).
    fn row_into(&self, y: usize, columns: &Taps, rows: &Taps, out: &mut [f32]) {
        if self.factor == 1 {
            out.copy_from_slice(&self.data[y * self.w..y * self.w + out.len()]);
            return;
        }
        let (y0, y1, ty) = rows.0[y];
        let (top_row, bottom_row) = (&self.data[y0 * self.w..(y0 + 1) * self.w], &self.data[y1 * self.w..(y1 + 1) * self.w]);
        for (o, &(x0, x1, tx)) in out.iter_mut().zip(&columns.0) {
            let top = top_row[x0] * (1.0 - tx) + top_row[x1] * tx;
            let bottom = bottom_row[x0] * (1.0 - tx) + bottom_row[x1] * tx;
            *o = top * (1.0 - ty) + bottom * ty;
        }
    }

    fn at(&self, x: usize, y: usize) -> f32 {
        if self.factor == 1 {
            return self.data[y * self.w + x];
        }
        let f = self.factor as f32;
        let fx = ((x as f32 + 0.5) / f - 0.5).clamp(0.0, (self.w - 1) as f32);
        let fy = ((y as f32 + 0.5) / f - 0.5).clamp(0.0, (self.h - 1) as f32);
        let (x0, y0) = (fx as usize, fy as usize);
        let (x1, y1) = ((x0 + 1).min(self.w - 1), (y0 + 1).min(self.h - 1));
        let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
        let top = self.data[y0 * self.w + x0] * (1.0 - tx) + self.data[y0 * self.w + x1] * tx;
        let bottom = self.data[y1 * self.w + x0] * (1.0 - tx) + self.data[y1 * self.w + x1] * tx;
        top * (1.0 - ty) + bottom * ty
    }
}

/// A sampled, normalised Gaussian kernel of this sigma (radius 3 sigma).
fn kernel(sigma: f32) -> Vec<f32> {
    let r = (3.0 * sigma).ceil().max(1.0) as isize;
    let k: Vec<f32> = (-r..=r).map(|i| (-(i * i) as f32 / (2.0 * sigma * sigma)).exp()).collect();
    let t: f32 = k.iter().sum();
    k.into_iter().map(|v| v / t).collect()
}

/// A Gaussian of this sigma (pixels), separable, edges clamped. The vertical pass adds whole rows, so it streams through
/// memory instead of striding down columns.
fn gaussian(src: &[f32], w: usize, h: usize, sigma: f32) -> Vec<f32> {
    let k = kernel(sigma);
    let r = (k.len() / 2) as isize;
    let mut tmp = vec![0f32; src.len()];
    tmp.par_chunks_mut(w).zip(src.par_chunks(w)).for_each(|(dst, row)| {
        let edge = |x: usize| -> f32 {
            let a = x as isize - r;
            k.iter().enumerate().map(|(i, kv)| row[(a + i as isize).clamp(0, w as isize - 1) as usize] * kv).sum()
        };
        let r = r as usize;
        if w > 2 * r {
            // The interior tap by tap over the whole row (the compiler vectorises it): each pixel still adds its products
            // in the kernel's order from zero, so the same sums to the last bit as one dot product per pixel.
            dst[r..w - r].fill(0.0);
            for (i, &kv) in k.iter().enumerate() {
                for (d, s) in dst[r..w - r].iter_mut().zip(&row[i..i + w - 2 * r]) { *d += s * kv; }
            }
            for x in (0..r).chain(w - r..w) { dst[x] = edge(x); }
        } else {
            for x in 0..w { dst[x] = edge(x); }
        }
    });
    let mut out = vec![0f32; src.len()];
    out.par_chunks_mut(w).enumerate().for_each(|(y, dst)| {
        for (i, kv) in k.iter().enumerate() {
            let yy = (y as isize + i as isize - r).clamp(0, h as isize - 1) as usize;
            for (d, v) in dst.iter_mut().zip(&tmp[yy * w..(yy + 1) * w]) { *d += v * kv; }
        }
    });
    out
}

/// A plane smoothed at this sigma (pixels), worked at a lower resolution when the sigma is large (same result to within
/// the resampling, a fraction of the memory and time).
fn smoothed(src: &[f32], w: usize, h: usize, sigma: f32) -> Smoothed {
    let mut factor = 1usize;
    while (factor * 2) as f32 * 2.0 <= sigma && w / (factor * 2) >= 8 && h / (factor * 2) >= 8 { factor *= 2; }
    if factor == 1 {
        return Smoothed { factor, w, h, data: gaussian(src, w, h, sigma) };
    }
    let (sw, sh) = (w.div_ceil(factor), h.div_ceil(factor));
    let small: Vec<f32> = (0..sw * sh).into_par_iter().map(|i| {
        let (bx, by) = (i % sw, i / sw);
        let (x1, y1) = (((bx + 1) * factor).min(w), ((by + 1) * factor).min(h));
        let mut s = 0f32;
        for y in by * factor..y1 { for x in bx * factor..x1 { s += src[y * w + x]; } }
        s / ((x1 - bx * factor) * (y1 - by * factor)) as f32
    }).collect();
    Smoothed { factor, w: sw, h: sh, data: gaussian(&small, sw, sh, sigma / factor as f32) }
}

/// The three smoothed copies a picture of this size uses.
fn pyramid(luma: &[f32], w: usize, h: usize) -> [Smoothed; 3] {
    pyramid_at_long(luma, w, h, w.max(h))
}

/// The pyramid with its band edges set by a frame of this long edge (a region of a larger picture uses the picture's).
fn pyramid_at_long(luma: &[f32], w: usize, h: usize, long: usize) -> [Smoothed; 3] {
    let long = long as f32;
    SIGMAS.map(|s| smoothed(luma, w, h, s * long))
}

/// Band values at (x, y): finest, middle, coarse.
fn bands_at(luma: &[f32], p: &[Smoothed; 3], w: usize, x: usize, y: usize) -> [f32; 3] {
    let (g0, g1, g2) = (p[0].at(x, y), p[1].at(x, y), p[2].at(x, y));
    [luma[y * w + x] - g0, g0 - g1, g1 - g2]
}

/// RMS of each band inside the middle of the picture (6% border left out), where `use_px(x, y)` says a pixel counts.
fn band_rms(luma: &[f32], w: usize, h: usize, use_px: impl Fn(usize, usize) -> bool + Sync) -> [f32; 3] {
    let p = pyramid(luma, w, h);
    let (mx, my) = (w * 6 / 100, h * 6 / 100);
    let (s, n) = (my..h - my).into_par_iter().map(|y| {
        let (mut s, mut n) = ([0f64; 3], 0f64);
        for x in mx..w - mx {
            if !use_px(x, y) { continue; }
            let b = bands_at(luma, &p, w, x, y);
            for k in 0..3 { s[k] += (b[k] * b[k]) as f64; }
            n += 1.0;
        }
        (s, n)
    }).reduce(|| ([0f64; 3], 0f64), |a, b| ([a.0[0] + b.0[0], a.0[1] + b.0[1], a.0[2] + b.0[2]], a.1 + b.1));
    if n < 1000.0 { return [0.0; 3]; }
    s.map(|v| (v / n).sqrt() as f32)
}

/// Display luminance (Rec. 709 weights on display values, as capture sharpening uses).
pub fn luma(p: [f32; 3]) -> f32 {
    0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]
}

/// The longest edge the local contrast is measured at: both pictures are area-averaged to the camera JPEG's size, or
/// to this when it is larger (the middle band is still two pixels and more there, at a sixteenth of the work on a 45 MP
/// frame).
const MEASURE_LONG: usize = 2048;

/// A plane given by `px(x, y)` (w x h) area-averaged to tw x th.
pub fn area_average(px: impl Fn(usize, usize) -> f32 + Sync, w: usize, h: usize, tw: usize, th: usize) -> Vec<f32> {
    (0..tw * th).into_par_iter().map(|i| {
        let (tx, ty) = (i % tw, i / tw);
        let (x0, x1) = (tx * w / tw, ((tx + 1) * w / tw).max(tx * w / tw + 1).min(w));
        let (y0, y1) = (ty * h / th, ((ty + 1) * h / th).max(ty * h / th + 1).min(h));
        let mut s = 0f32;
        for y in y0..y1 { for x in x0..x1 { s += px(x, y); } }
        s / ((x1 - x0) * (y1 - y0)) as f32
    }).collect()
}

/// `area_average` of the three channels of an interleaved RGB picture in one pass over it: each channel's sums run in
/// the same order as `area_average` on that channel alone, so the same numbers.
pub fn area_average_rgb(raw: &[u16], w: usize, h: usize, tw: usize, th: usize) -> [Vec<f32>; 3] {
    let cells: Vec<[f32; 3]> = (0..tw * th).into_par_iter().map(|i| {
        let (tx, ty) = (i % tw, i / tw);
        let (x0, x1) = (tx * w / tw, ((tx + 1) * w / tw).max(tx * w / tw + 1).min(w));
        let (y0, y1) = (ty * h / th, ((ty + 1) * h / th).max(ty * h / th + 1).min(h));
        let mut s = [0f32; 3];
        for y in y0..y1 { for p in raw[(y * w + x0) * 3..(y * w + x1) * 3].chunks_exact(3) { for c in 0..3 { s[c] += p[c] as f32; } } }
        let n = ((x1 - x0) * (y1 - y0)) as f32;
        s.map(|v| v / n)
    }).collect();
    [0, 1, 2].map(|c| cells.iter().map(|p| p[c]).collect())
}

/// The size both pictures are measured at, for a camera JPEG of tw x th.
pub fn measure_size(tw: usize, th: usize) -> (usize, usize) {
    let scale = (MEASURE_LONG as f32 / tw.max(th).max(1) as f32).min(1.0);
    (((tw as f32 * scale).round() as usize).max(1), ((th as f32 * scale).round() as usize).max(1))
}

/// The boosts that bring `ours` (luminance of our picture with the rest of the look applied) to the camera JPEG's
/// local contrast (`theirs`), both w x h (`measure_size`).
pub fn fit(ours: &[f32], theirs: &[f32], w: usize, h: usize) -> [f32; 3] {
    if w < 64 || h < 64 { return [0.0; 3]; }
    fit_planes(ours, theirs, w, h)
}

/// `fit` on two luminance planes of the same size. The finest band (to about 2 px on a 45 MP frame) is left to capture
/// sharpening: boosting it here too sharpened noise in flat areas (Z 8 sample flat crops: noise 1.54 to 1.65 of the camera's).
fn fit_planes(ours: &[f32], theirs: &[f32], w: usize, h: usize) -> [f32; 3] {
    // Leave out what the camera clipped (a band there says nothing about contrast).
    let unclipped = |x: usize, y: usize| { let v = theirs[y * w + x]; v > 4.0 / 255.0 && v < 250.0 / 255.0 };
    let (a, b) = (band_rms(ours, w, h, unclipped), band_rms(theirs, w, h, unclipped));
    let long = w.max(h) as f32;
    std::array::from_fn(|k| {
        if k == 0 || SIGMAS[k] * long < MIN_SIGMA_PX || a[k] <= 0.0 { return 0.0; }
        (b[k] / a[k] - 1.0).clamp(0.0, MAX_GAIN)
    })
}

/// Add the boosted bands to a 16-bit display picture in place (all channels alike).
#[cfg(test)]
pub fn apply(image: &mut image::ImageBuffer<image::Rgb<u16>, Vec<u16>>, gains: [f32; 3]) {
    let long = image.width().max(image.height()) as usize;
    apply_at_long(image, gains, long);
}

/// `apply` on part of a picture whose long edge is `long`: the bands are the whole picture's, so away from the part's
/// edges the result is the same as on the whole picture.
pub fn apply_at_long(image: &mut image::ImageBuffer<image::Rgb<u16>, Vec<u16>>, gains: [f32; 3], long: usize) {
    if gains.iter().all(|&g| g <= 0.0) { return; }
    let (w, h) = (image.width() as usize, image.height() as usize);
    if w < 16 || h < 16 { return; }
    let raw = image.as_raw();
    let lum: Vec<f32> = (0..w * h).into_par_iter().map(|i| luma([0, 1, 2].map(|c| raw[i * 3 + c] as f32 / 65535.0))).collect();
    let p = pyramid_at_long(&lum, w, h, long);
    let taps = p.each_ref().map(|s| (Taps::new(s.factor, s.w, w), Taps::new(s.factor, s.h, h)));
    image.as_mut().par_chunks_mut(w * 3).enumerate().for_each_init(|| [vec![0f32; w], vec![0f32; w], vec![0f32; w]], |g, (y, row)| {
        for k in 0..3 { p[k].row_into(y, &taps[k].0, &taps[k].1, &mut g[k]); }
        for x in 0..w {
            // `bands_at`, from the rows read above.
            let (g0, g1, g2) = (g[0][x], g[1][x], g[2][x]);
            let b = [lum[y * w + x] - g0, g0 - g1, g1 - g2];
            let d = gains[0] * b[0] + gains[1] * b[1] + gains[2] * b[2];
            // d / (1 + (d / limit)^4)^(1/4), the fourth root as two square roots (no `powf` per pixel).
            let d = d / (1.0 + (d / SOFT_LIMIT).powi(4)).sqrt().sqrt();
            for c in 0..3 {
                let v = row[x * 3 + c] as f32 / 65535.0 + d;
                row[x * 3 + c] = (v.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A scene with detail at every scale (sums of sines), and a flatter rendering of it.
    fn scene(w: usize, h: usize, amount: [f32; 3]) -> Vec<f32> {
        (0..w * h).map(|i| {
            let (x, y) = ((i % w) as f32, (i / w) as f32);
            0.5 + amount[0] * 0.04 * ((x * 2.6).sin() * (y * 2.4).cos())
                + amount[1] * 0.06 * ((x * 0.9).sin() + (y * 0.85).cos()) / 2.0
                + amount[2] * 0.08 * ((x * 0.25).sin() * (y * 0.22).cos())
        }).collect()
    }

    #[test]
    fn a_flatter_picture_gets_the_cameras_local_contrast_back_and_a_matching_one_nothing() {
        let (w, h) = (1024, 768);
        let camera = scene(w, h, [0.0, 1.0, 1.0]);
        let flat = scene(w, h, [0.0, 0.75, 0.75]);
        let g = fit_planes(&flat, &camera, w, h);
        assert!(g[1] > 0.2 && g[2] > 0.2, "middle and coarse bands boosted: {g:?}");
        assert_eq!(g[0], 0.0, "the finest band is left to capture sharpening: {g:?}");
        let same = fit_planes(&camera, &camera, w, h);
        assert!(same.iter().all(|&v| v < 0.02), "nothing to add when it already matches: {same:?}");
        // Applied, the flatter picture comes closer to the camera's.
        let mut img = image::ImageBuffer::from_fn(w as u32, h as u32, |x, y| { let v = (flat[y as usize * w + x as usize] * 65535.0) as u16; image::Rgb([v, v, v]) });
        let before: f32 = flat.iter().zip(&camera).map(|(a, b)| (a - b).abs()).sum::<f32>() / (w * h) as f32;
        apply(&mut img, g);
        let after: f32 = img.as_raw().chunks_exact(3).zip(&camera).map(|(p, b)| (p[1] as f32 / 65535.0 - b).abs()).sum::<f32>() / (w * h) as f32;
        assert!(after < before * 0.7, "closer to the camera: {before} -> {after}");
    }

    #[test]
    fn averaging_three_channels_at_once_is_each_channel_on_its_own() {
        let (w, h) = (257usize, 131usize);
        let raw: Vec<u16> = (0..w * h * 3).map(|i| ((i * 7919) % 65536) as u16).collect();
        for (tw, th) in [(64, 33), (257, 131), (10, 7), (1, 1)] {
            let together = area_average_rgb(&raw, w, h, tw, th);
            for c in 0..3 { assert!(together[c] == area_average(|x, y| raw[(y * w + x) * 3 + c] as f32, w, h, tw, th), "{tw} x {th}, channel {c}"); }
        }
    }

    #[test]
    fn a_small_camera_jpeg_is_compared_at_its_own_size_and_too_fine_bands_are_not_boosted() {
        // A 400 px camera JPEG of a 2,000 px picture: ours is averaged down to it; the middle band (under a pixel there)
        // can't be measured, the coarse band can.
        let (w, h) = (2000usize, 1500usize);
        let ours = image::ImageBuffer::from_fn(w as u32, h as u32, |x, y| {
            let v = 0.5 + 0.1 * ((x as f32 * 0.02).sin() * (y as f32 * 0.02).cos());
            let v = (v * 65535.0) as u16;
            image::Rgb([v, v, v])
        });
        let (tw, th) = (400, 300);
        let camera: Vec<f32> = (0..tw * th).map(|i| { let (x, y) = ((i % tw) as f32 * 5.0 + 2.0, (i / tw) as f32 * 5.0 + 2.0); 0.5 + 0.13 * ((x * 0.02).sin() * (y * 0.02).cos()) }).collect();
        let (mw, mh) = measure_size(tw, th);
        let raw = ours.as_raw();
        let ours_small = area_average(|x, y| raw[(y * w + x) * 3] as f32 / 65535.0, w, h, mw, mh);
        let g = fit(&ours_small, &camera, mw, mh);
        assert_eq!(g[1], 0.0, "the middle band is under a pixel at 400 px: {g:?}");
        assert!(g[2] > 0.15, "the coarse band, 30% stronger on the camera JPEG, is boosted: {g:?}");
    }

    #[test]
    fn the_boost_is_bounded_and_colour_is_unchanged() {
        let (w, h) = (256, 256);
        let mut img = image::ImageBuffer::from_fn(w, h, |x, _| if x < 128 { image::Rgb([8000u16, 16000, 30000]) } else { image::Rgb([40000, 50000, 60000]) });
        let original = img.clone();
        apply(&mut img, [MAX_GAIN; 3]);
        for (a, b) in img.as_raw().chunks_exact(3).zip(original.as_raw().chunks_exact(3)) {
            let d: Vec<i32> = (0..3).map(|c| a[c] as i32 - b[c] as i32).collect();
            assert!(d.iter().all(|v| v.abs() as f32 <= SOFT_LIMIT * 65535.0 + 2.0), "bounded: {d:?}");
            assert!((d[0] - d[1]).abs() <= 2 && (d[1] - d[2]).abs() <= 2 || a.iter().any(|&v| v == 0 || v == 65535), "same change on every channel: {d:?}");
        }
    }
}

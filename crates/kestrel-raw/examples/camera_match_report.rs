//! How close Kestrel's unedited RAW develop comes to the camera's own JPEG, measured.
//!
//! The owner's rule: the RAW starting point should always match the camera JPEG, and only get better from there. For each
//! RAW this develops the file exactly as the editor does (no edits), takes the JPEG the camera embedded in it, lines the
//! two up and compares them on automatically chosen crops:
//!
//! * **subject** crops: where the camera JPEG has the most fine detail (what is in focus);
//! * **flat** crops: where it has the least (out-of-focus backgrounds, sky), for noise.
//!
//! Per crop, on luminance at 8-bit scale: the finest detail band (`b0.5`, difference of Gaussians 0 to 0.5 px) and the
//! next (`b1`) as ratios of ours to the JPEG's, the mean gradient ratio, the noise ratio (robust MAD of the finest band),
//! the mean brightness difference and the halo overshoot (99th percentile, levels beyond the local range of a smoothed
//! copy at strong edges) for both. Per file: the As shot look's fit before and after and whether it was used, and timings.
//!
//! ```text
//! cargo run --release --example camera_match_report -- <RAW files or folders>
//! KESTREL_RAW_SAMPLES=<folder> cargo run --release --example camera_match_report
//! ```
//! `KESTREL_REPORT_OUT=<folder>` also saves side-by-side crops (camera JPEG left, Kestrel right, 2x) as PNG, named with
//! `KESTREL_REPORT_TAG` (for example `before` / `after`). It only reads the RAW files and writes only to that folder.

use image::{ImageBuffer, Rgb, RgbImage};
use rayon::prelude::*;
use std::path::{Path, PathBuf};
use std::time::Instant;

type Img16 = ImageBuffer<Rgb<u16>, Vec<u16>>;

#[derive(Clone)]
struct Plane { w: usize, h: usize, v: Vec<f32> }

fn luma16(img: &Img16) -> Plane {
    let v = img.as_raw().par_chunks(3).map(|p| (0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32) / 257.0).collect();
    Plane { w: img.width() as usize, h: img.height() as usize, v }
}

fn luma8(img: &RgbImage) -> Plane {
    let v = img.as_raw().par_chunks(3).map(|p| 0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32).collect();
    Plane { w: img.width() as usize, h: img.height() as usize, v }
}

fn blur(src: &[f32], w: usize, h: usize, s: f32) -> Vec<f32> {
    let r = (3.0 * s).ceil() as i32;
    let mut k: Vec<f32> = (-r..=r).map(|i| (-(i * i) as f32 / (2.0 * s * s)).exp()).collect();
    let t: f32 = k.iter().sum();
    k.iter_mut().for_each(|x| *x /= t);
    let mut tmp = vec![0f32; src.len()];
    tmp.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        for x in 0..w {
            row[x] = k.iter().enumerate().map(|(i, kv)| src[y * w + (x as i32 + i as i32 - r).clamp(0, w as i32 - 1) as usize] * kv).sum();
        }
    });
    let mut out = vec![0f32; src.len()];
    out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        for x in 0..w {
            row[x] = k.iter().enumerate().map(|(i, kv)| tmp[(y as i32 + i as i32 - r).clamp(0, h as i32 - 1) as usize * w + x] * kv).sum();
        }
    });
    out
}

fn crop(p: &Plane, x0: usize, y0: usize, cw: usize, ch: usize) -> Plane {
    let mut v = Vec::with_capacity(cw * ch);
    for y in y0..y0 + ch { v.extend_from_slice(&p.v[y * p.w + x0..y * p.w + x0 + cw]); }
    Plane { w: cw, h: ch, v }
}

/// RMS of the 0-0.5 px and 0.5-1 px difference-of-Gaussian bands, and the mean gradient magnitude.
fn bands(p: &Plane) -> [f32; 3] {
    let g05 = blur(&p.v, p.w, p.h, 0.5);
    let g1 = blur(&p.v, p.w, p.h, 1.0);
    let m = 8;
    let (mut s, mut n) = ([0f64; 3], 0f64);
    for y in m..p.h - m {
        for x in m..p.w - m {
            let i = y * p.w + x;
            let (a, b) = (p.v[i] - g05[i], g05[i] - g1[i]);
            s[0] += (a * a) as f64;
            s[1] += (b * b) as f64;
            let (gx, gy) = (p.v[i + 1] - p.v[i - 1], p.v[i + p.w] - p.v[i - p.w]);
            s[2] += ((gx * gx + gy * gy).sqrt() / 2.0) as f64;
            n += 1.0;
        }
    }
    [(s[0] / n).sqrt() as f32, (s[1] / n).sqrt() as f32, (s[2] / n) as f32]
}

/// Robust noise: MAD of the finest band.
fn noise(p: &Plane) -> f32 {
    let g = blur(&p.v, p.w, p.h, 1.0);
    let mut d: Vec<f32> = p.v.iter().zip(&g).map(|(a, b)| (a - b).abs()).collect();
    let mid = d.len() / 2;
    d.select_nth_unstable_by(mid, |a, b| a.total_cmp(b));
    d[mid] / 0.6745
}

/// Colour noise by scale on a crop: RMS of the colour difference planes (blue minus luminance, red minus luminance,
/// 8-bit levels) in the finest band (0 to 1 px) and a coarse band (1 to 4 px), where high-ISO colour blotches sit.
fn chroma_bands(rgb: &dyn Fn(usize, usize) -> [f32; 3], cw: usize, ch: usize) -> [f32; 2] {
    let (mut cb, mut cr) = (Vec::with_capacity(cw * ch), Vec::with_capacity(cw * ch));
    for y in 0..ch { for x in 0..cw {
        let p = rgb(x, y);
        let l = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
        cb.push(p[2] - l); cr.push(p[0] - l);
    }}
    let m = 12;
    let (mut s, mut n) = ([0f64; 2], 0f64);
    for plane in [&cb, &cr] {
        let (g1, g4) = (blur(plane, cw, ch, 1.0), blur(plane, cw, ch, 4.0));
        for y in m..ch - m { for x in m..cw - m {
            let i = y * cw + x;
            s[0] += ((plane[i] - g1[i]) as f64).powi(2);
            s[1] += ((g1[i] - g4[i]) as f64).powi(2);
            n += 1.0;
        }}
    }
    [(s[0] / n).sqrt() as f32, (s[1] / n).sqrt() as f32]
}

fn mean(p: &Plane) -> f32 { p.v.iter().sum::<f32>() / p.v.len() as f32 }

/// Halo overshoot: at the strongest 5% of edges, how far the picture goes beyond the range of a smoothed copy of itself
/// in a 7 x 7 window (99th percentile, 8-bit levels). Sharpening halos show up as values outside that range.
fn overshoot(p: &Plane) -> f32 {
    let s = blur(&p.v, p.w, p.h, 2.0);
    let m = 8;
    let mut grads = vec![];
    for y in m..p.h - m { for x in m..p.w - m {
        let i = y * p.w + x;
        grads.push(((s[i + 1] - s[i - 1]).abs() + (s[i + p.w] - s[i - p.w]).abs(), i));
    }}
    if grads.is_empty() { return 0.0; }
    grads.sort_by(|a, b| b.0.total_cmp(&a.0));
    let strong: Vec<usize> = grads.iter().take((grads.len() / 20).max(1)).map(|g| g.1).collect();
    let mut beyond: Vec<f32> = strong.iter().map(|&i| {
        let (x, y) = ((i % p.w) as i32, (i / p.w) as i32);
        let (mut lo, mut hi) = (f32::MAX, f32::MIN);
        for dy in -3..=3 { for dx in -3..=3 {
            let j = (y + dy) as usize * p.w + (x + dx) as usize;
            lo = lo.min(s[j]); hi = hi.max(s[j]);
        }}
        (p.v[i] - hi).max(lo - p.v[i]).max(0.0)
    }).collect();
    let k = ((beyond.len() as f32 * 0.99) as usize).min(beyond.len() - 1);
    *beyond.select_nth_unstable_by(k, |a, b| a.total_cmp(b)).1
}

/// Mean absolute difference of normalised gradients between `ours` shifted by (dx, dy) and `theirs`, on a window.
fn gradient_mismatch(ours: &Plane, theirs: &Plane, (x0, y0, x1, y1): (usize, usize, usize, usize), (dx, dy): (i32, i32), step: usize) -> f64 {
    let (mut s, mut n, mut go, mut gt) = (0f64, 0f64, 0f64, 0f64);
    let mut pairs = Vec::new();
    for y in (y0..y1).step_by(step) { for x in (x0..x1).step_by(step) {
        let (ox, oy) = (x as i32 + dx, y as i32 + dy);
        if ox < 1 || oy < 1 || ox as usize + 1 >= ours.w || oy as usize + 1 >= ours.h || x + 1 >= theirs.w || y + 1 >= theirs.h { continue; }
        let j = oy as usize * ours.w + ox as usize;
        let i = y * theirs.w + x;
        let a = (ours.v[j + 1] - ours.v[j - 1], ours.v[j + ours.w] - ours.v[j - ours.w]);
        let b = (theirs.v[i + 1] - theirs.v[i - 1], theirs.v[i + theirs.w] - theirs.v[i - theirs.w]);
        go += (a.0.abs() + a.1.abs()) as f64; gt += (b.0.abs() + b.1.abs()) as f64;
        pairs.push((a, b));
    }}
    if pairs.is_empty() || go == 0.0 || gt == 0.0 { return f64::MAX; }
    let (ko, kt) = (pairs.len() as f64 / go, pairs.len() as f64 / gt);
    for (a, b) in pairs {
        s += (a.0 as f64 * ko - b.0 as f64 * kt).abs() + (a.1 as f64 * ko - b.1 as f64 * kt).abs();
        n += 1.0;
    }
    s / n
}

fn best_offset(ours: &Plane, theirs: &Plane, window: (usize, usize, usize, usize), centre: (i32, i32), radius: i32, step: usize) -> ((i32, i32), f64) {
    let mut best = ((0, 0), f64::MAX);
    for dy in -radius..=radius { for dx in -radius..=radius {
        let o = (centre.0 + dx, centre.1 + dy);
        let e = gradient_mismatch(ours, theirs, window, o, step);
        if e < best.1 { best = (o, e); }
    }}
    best
}

fn side_by_side(jpeg: &RgbImage, ours: &Img16, (x0, y0): (u32, u32), (ox, oy): (i32, i32), size: u32, path: &Path) {
    let mut out = RgbImage::new(size * 4 + 8, size * 2);
    for y in 0..size * 2 { for x in 0..size * 2 {
        out.put_pixel(x, y, *jpeg.get_pixel(x0 + x / 2, y0 + y / 2));
        let p = ours.get_pixel((x0 as i32 + ox) as u32 + x / 2, (y0 as i32 + oy) as u32 + y / 2).0;
        out.put_pixel(size * 2 + 8 + x, y, Rgb(p.map(|v| (v / 257) as u8)));
    }}
    if let Err(error) = out.save(path) { eprintln!("could not save {}: {error}", path.display()); }
}

fn raw_files(args: &[String]) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = args.iter().map(PathBuf::from).collect();
    if roots.is_empty() {
        if let Some(dir) = std::env::var_os("KESTREL_RAW_SAMPLES") { roots.push(dir.into()); }
    }
    let raw = |p: &Path| p.extension().and_then(|e| e.to_str()).map(|e| {
        ["nef", "nrw", "cr2", "cr3", "arw", "raf", "rw2", "orf", "pef", "dng", "srw", "3fr", "iiq"].contains(&e.to_ascii_lowercase().as_str())
    }).unwrap_or(false);
    let mut files = vec![];
    for root in roots {
        if root.is_dir() {
            let mut found: Vec<PathBuf> = std::fs::read_dir(&root).map(|d| d.flatten().map(|e| e.path()).filter(|p| raw(p)).collect()).unwrap_or_default();
            found.sort();
            files.extend(found);
        } else if root.is_file() {
            files.push(root);
        }
    }
    files
}

/// The default look, or with `KESTREL_SHARPEN` / `KESTREL_FLAT` / `KESTREL_SIGMA` (capture sharpening amount,
/// flat-area smoothing, capture blur sigma in pixels) set, for tuning.
fn look_from_env() -> kestrel_raw::scene_develop::Look {
    let get = |name: &str| std::env::var(name).ok().and_then(|v| v.parse::<f32>().ok());
    // The develop the As shot look starts from (every sample here has a camera JPEG), as `develop_as_shot` does.
    let base = kestrel_raw::scene_develop::Look::for_camera_look();
    kestrel_raw::scene_develop::Look {
        sharpen: get("KESTREL_SHARPEN").unwrap_or(base.sharpen),
        flat_smoothing: get("KESTREL_FLAT").unwrap_or(base.flat_smoothing),
        capture_sigma: get("KESTREL_SIGMA").unwrap_or(base.capture_sigma),
        shoulder_start: get("KESTREL_SHOULDER").unwrap_or(base.shoulder_start),
        path_to_white: get("KESTREL_PATH").unwrap_or(base.path_to_white),
        luma_denoise: get("KESTREL_DENOISE").unwrap_or(base.luma_denoise),
        ..base
    }
}

/// The reading own denoise's blind noise model takes (src/core/ownDenoise.ts, estimateNoiseModelFrom): green in linear
/// light, 8 x 8 blocks, noise sd from the MAD of differences 3 px apart, blocks binned by brightness (10 log bins from
/// 0.004), each bin's quietest fifth, median. Per bin: that sd (None when the bin has too few blocks).
fn blind_noise_reading(img: &Img16) -> Vec<Option<f32>> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let raw = img.as_raw();
    let lin = |v: u16| { let c = v as f32 / 65535.0; if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) } };
    let (b, bins, lo) = (8usize, 10usize, 0.004f32);
    let span = (1.0 / lo).log2();
    let skip = ((w * h) as f32 / 6.0e6).sqrt().ceil().max(1.0) as usize;
    let blocks: Vec<(usize, usize)> = (0..h / b).step_by(skip).flat_map(|by| (0..w / b).step_by(skip).map(move |bx| (bx * b, by * b))).collect();
    let read: Vec<(usize, f32)> = blocks.par_iter().filter_map(|&(x0, y0)| {
        let mut t = [0f32; 64];
        let mut clips = 0;
        for y in 0..b { for x in 0..b {
            let g = raw[((y0 + y) * w + x0 + x) * 3 + 1];
            if g == 0 || g == 65535 { clips += 1; }
            t[y * b + x] = lin(g);
        }}
        if clips > 8 { return None; }
        let m = t.iter().sum::<f32>() / 64.0;
        if m < lo { return None; }
        let mut d = vec![];
        for y in 0..b { for x in 0..b {
            if x + 3 < b { d.push(t[y * b + x] - t[y * b + x + 3]); }
            if y + 3 < b { d.push(t[y * b + x] - t[(y + 3) * b + x]); }
        }}
        let med = |v: &mut Vec<f32>| { v.sort_by(|a, b| a.total_cmp(b)); v[v.len() / 2] };
        let c = med(&mut d.clone());
        let mad = med(&mut d.iter().map(|v| (v - c).abs()).collect());
        if mad == 0.0 { return None; }
        let bin = (((m / lo).log2() / span * bins as f32) as usize).min(bins - 1);
        Some((bin, 1.4826 * mad / std::f32::consts::SQRT_2))
    }).collect();
    (0..bins).map(|k| {
        let mut v: Vec<f32> = read.iter().filter(|r| r.0 == k).map(|r| r.1).collect();
        if v.len() < 30 { return None; }
        v.sort_by(|a, b| a.total_cmp(b));
        let quiet = &v[..(v.len() / 5).max(3)];
        Some(quiet[quiet.len() / 2])
    }).collect()
}

fn oklab(rgb: [f32; 3]) -> [f32; 3] {
    let lin = |c: f32| { let c = c.clamp(0.0, 1.0); if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) } };
    let [r, g, b] = rgb.map(lin);
    let l = (0.412_221_46 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
    let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
    let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
    [0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s, 1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s, 0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s]
}

/// Colour and tone agreement on aligned 8 x 8 block means (inside a 5% border): OKLab L percentiles, chroma p99, blue
/// sky hue error and chroma ratio, near-white (cool, unclipped) sky RGB, green foliage chroma ratio.
struct ColourStats { l_ours: [f32; 4], l_jpeg: [f32; 4], c99: [f32; 2], sky: Option<(f32, f32, f32)>, white: Option<([f32; 3], [f32; 3], f32)>, foliage: Option<(f32, f32)> }

fn colour_stats(jpeg: &RgbImage, ours: &Img16, (gx, gy): (i32, i32)) -> ColourStats {
    let b: i32 = std::env::var("KESTREL_REPORT_BLOCK").ok().and_then(|v| v.parse().ok()).unwrap_or(8);
    let (pw, ph) = (jpeg.width() as i32, jpeg.height() as i32);
    let rows: Vec<i32> = (0..).map(|k| ph / 20 + k * b).take_while(|y| y + b <= ph - ph / 20).collect();
    // (ours RGB, camera RGB, camera brightest channel), 0..1.
    let pairs: Vec<([f32; 3], [f32; 3], f32)> = rows.par_iter().flat_map_iter(|&by| {
        (0..).map(move |k| pw / 20 + k * b).take_while(move |x| x + b <= pw - pw / 20).filter_map(move |bx| {
            let (ox, oy) = (bx + gx, by + gy);
            if ox < 0 || oy < 0 || ox + b > ours.width() as i32 || oy + b > ours.height() as i32 { return None; }
            let (mut so, mut sj, mut mx) = ([0f32; 3], [0f32; 3], 0f32);
            for y in 0..b { for x in 0..b {
                let j = jpeg.get_pixel((bx + x) as u32, (by + y) as u32).0;
                let o = ours.get_pixel((ox + x) as u32, (oy + y) as u32).0;
                for c in 0..3 { sj[c] += j[c] as f32 / 255.0; so[c] += o[c] as f32 / 65535.0; mx = mx.max(j[c] as f32 / 255.0); }
            }}
            let n = (b * b) as f32;
            Some((so.map(|v| v / n), sj.map(|v| v / n), mx))
        })
    }).collect();
    let lab: Vec<([f32; 3], [f32; 3])> = pairs.par_iter().map(|(o, j, _)| (oklab(*o), oklab(*j))).collect();
    let pct = |mut v: Vec<f32>, ps: &[f32]| -> Vec<f32> { v.sort_by(|a, b| a.total_cmp(b)); ps.iter().map(|p| v[((v.len() - 1) as f32 * p) as usize]).collect() };
    let lo = pct(lab.iter().map(|p| p.0[0]).collect(), &[0.05, 0.25, 0.75, 0.95]);
    let lj = pct(lab.iter().map(|p| p.1[0]).collect(), &[0.05, 0.25, 0.75, 0.95]);
    let chroma = |p: &[f32; 3]| (p[1] * p[1] + p[2] * p[2]).sqrt();
    let c99 = [pct(lab.iter().map(|p| chroma(&p.0)).collect(), &[0.99])[0], pct(lab.iter().map(|p| chroma(&p.1)).collect(), &[0.99])[0]];
    let n = lab.len() as f32;
    let sky: Vec<&([f32; 3], [f32; 3])> = lab.iter().filter(|p| p.1[0] > 0.75 && p.1[0] < 0.995 && p.1[2] < -0.008 && chroma(&p.1) > 0.012).collect();
    let sky = (sky.len() as f32 > 0.003 * n).then(|| {
        let (mut ao, mut bo, mut aj, mut bj, mut co, mut cj) = (0f32, 0f32, 0f32, 0f32, 0f32, 0f32);
        for p in &sky { ao += p.0[1]; bo += p.0[2]; aj += p.1[1]; bj += p.1[2]; co += chroma(&p.0); cj += chroma(&p.1); }
        let mut d = (bo.atan2(ao) - bj.atan2(aj)).to_degrees();
        if d > 180.0 { d -= 360.0 } else if d < -180.0 { d += 360.0 }
        (d, co / cj, sky.len() as f32 / n)
    });
    let white: Vec<&([f32; 3], [f32; 3], f32)> = pairs.iter().zip(&lab).filter(|(_, l)| l.1[0] < 0.995 && l.1[0] > 0.85 && l.1[2] < -0.005 && chroma(&l.1) < 0.08).map(|(p, _)| p).collect();
    let white = (white.len() as f32 > 0.003 * n).then(|| {
        let (mut so, mut sj) = ([0f32; 3], [0f32; 3]);
        for p in &white { for c in 0..3 { so[c] += p.0[c]; sj[c] += p.1[c]; } }
        let k = 255.0 / white.len() as f32;
        (so.map(|v| v * k), sj.map(|v| v * k), white.len() as f32 / n)
    });
    let green: Vec<&([f32; 3], [f32; 3])> = lab.iter().filter(|p| { let h = p.1[2].atan2(p.1[1]).to_degrees(); chroma(&p.1) > 0.03 && (95.0..=160.0).contains(&h) }).collect();
    let foliage = (green.len() as f32 > 0.01 * n).then(|| {
        (green.iter().map(|p| chroma(&p.0)).sum::<f32>() / green.iter().map(|p| chroma(&p.1)).sum::<f32>(), green.len() as f32 / n)
    });
    ColourStats { l_ours: [lo[0], lo[1], lo[2], lo[3]], l_jpeg: [lj[0], lj[1], lj[2], lj[3]], c99, sky, white, foliage }
}

struct CropResult { kind: &'static str, chroma: [f32; 4], b05: f32, b1: f32, grad: f32, noise: f32, mean_diff: f32, halo_ours: f32, halo_jpeg: f32 }

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let files = raw_files(&args);
    if files.is_empty() {
        eprintln!("No RAW files: pass files or folders, or set KESTREL_RAW_SAMPLES.");
        std::process::exit(2);
    }
    let out_dir = std::env::var_os("KESTREL_REPORT_OUT").map(PathBuf::from);
    let tag = std::env::var("KESTREL_REPORT_TAG").unwrap_or_else(|_| "run".into());
    if let Some(dir) = &out_dir { std::fs::create_dir_all(dir).ok(); }
    let threads = rayon::current_num_threads();
    println!("camera_match_report: {} file(s), {threads} threads, tag {tag}", files.len());
    let mut summary = vec![];
    for path in files {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let Ok(bytes) = std::fs::read(&path) else { println!("\n{name}: could not be read"); continue };
        let t = Instant::now();
        let (mut raw, decoder) = match kestrel_raw::nikon_he::decode_sensor(&bytes) {
            Ok(v) => v,
            Err(error) => { println!("\n{name}: not decodable: {error}"); continue }
        };
        let decode_s = t.elapsed().as_secs_f32();
        let camera = format!("{} {}", raw.camera.make, raw.camera.model);
        let t = Instant::now();
        let lens = kestrel_raw::correct_sensor(&bytes, &mut raw);
        let developed = match kestrel_raw::develop_corrected(&raw, &lens, &look_from_env(), false) {
            Ok(Some(d)) => d,
            Ok(None) => { println!("\n{name} ({camera}): not handled by Kestrel's own develop (fallback path), skipped"); continue }
            Err(error) => { println!("\n{name} ({camera}): develop failed: {error}"); continue }
        };
        let develop_s = t.elapsed().as_secs_f32();
        if std::env::var_os("KESTREL_REPORT_NOISE").is_some() {
            // What own denoise's blind noise model (src/core/ownDenoise.ts, estimateNoiseModelFrom) would read from this
            // develop, against the same develop with no luminance sharpening or smoothing (white noise, what its
            // QUIETEST_READS correction was calibrated on). 1.00 = the reading is unchanged.
            let plain = kestrel_raw::scene_develop::Look { sharpen: 0.0, flat_smoothing: 0.0, ..look_from_env() };
            if let Ok(Some(reference)) = kestrel_raw::develop_corrected(&raw, &lens, &plain, false) {
                let (a, b) = (blind_noise_reading(&developed), blind_noise_reading(&reference));
                let ratios: Vec<String> = a.iter().zip(&b).filter_map(|(x, y)| match (x, y) { (Some(x), Some(y)) if *y > 0.0 => Some(format!("{:.2}", x / y)), _ => None }).collect();
                let (sa, sb): (f32, f32) = a.iter().zip(&b).filter_map(|(x, y)| Some(((*x)?, (*y)?))).fold((0.0, 0.0), |s, (x, y)| (s.0 + x, s.1 + y));
                println!("  blind noise reading (sd, quietest fifth of 8x8 blocks, lag 3) vs no luminance refine: {:.2} overall; by brightness bin {}", sa / sb.max(1e-12), ratios.join(" "));
            }
        }
        if std::env::var_os("KESTREL_REPORT_TIMING").is_some() {
            // The cost of capture sharpening and flat-area smoothing alone: the same develop without them, twice each.
            let plain = kestrel_raw::scene_develop::Look { sharpen: 0.0, flat_smoothing: 0.0, ..Default::default() };
            let mut times = [f32::MAX; 2];
            for _ in 0..2 {
                for (k, look) in [plain, look_from_env()].iter().enumerate() {
                    let t = Instant::now();
                    let _ = kestrel_raw::develop_corrected(&raw, &lens, look, false);
                    times[k] = times[k].min(t.elapsed().as_secs_f32());
                }
            }
            let mp = developed.width() as f32 * developed.height() as f32 / 1e6;
            println!("  timing (best of 2): develop without capture sharpening {:.2} s, with {:.2} s: +{:.2} s ({:.2} s per 24 MP)",
                times[0], times[1], times[1] - times[0], (times[1] - times[0]) * 24.0 / mp);
        }
        let megapixels = developed.width() as f32 * developed.height() as f32 / 1e6;
        println!("\n{name}: {camera}, {decoder:?}, {}x{} ({megapixels:.1} MP), lens: {}", developed.width(), developed.height(),
            if lens.is_empty() { "none".to_string() } else { lens.summary() });
        let Some(preview) = kestrel_raw::camera_look::embedded_preview(&bytes) else { println!("  no embedded camera JPEG: nothing to compare"); continue };
        let diag = kestrel_raw::camera_look::diagnose(&developed, &preview);
        let t = Instant::now();
        let mut ours = developed.clone();
        let look = kestrel_raw::camera_look::match_camera(&bytes, &mut ours);
        let look_s = t.elapsed().as_secs_f32();
        drop(developed);
        match &diag {
            Some(d) => println!("  camera look: before {:.2} after {:.2} -> {} ({}); same-picture edges {:.2} ranks {:.2}; shading gain {:.3} at 70%, {:.3} at the corners",
                d.before, d.after, if look.is_some() { "APPLIED" } else { "REJECTED" }, d.reason, d.similarity[0], d.similarity[1], d.mid_gain, d.corner_gain),
            None => println!("  camera look: no comparison possible (shapes differ)"),
        }
        if let Some(l) = &look { let g = l.local_contrast(); println!("  local contrast boost (fine, middle, coarse): {:.2} {:.2} {:.2}", g[0], g[1], g[2]); }
        println!("  time: decode {decode_s:.2} s, develop+lens {develop_s:.2} s, camera look {look_s:.2} s; develop per 24 MP {:.2} s",
            develop_s * 24.0 / megapixels);
        // The camera JPEG in our frame: same orientation as the sensor data.
        let (w, h) = (ours.width(), ours.height());
        let mut jpeg = preview;
        if (jpeg.width() > jpeg.height()) != (w > h) {
            jpeg = image::imageops::rotate90(&jpeg);
        }
        let size_ratio = jpeg.width() as f32 / w as f32;
        if (size_ratio - 1.0).abs() > 0.03 {
            println!("  camera JPEG is {}x{} ({:.0}% of the develop): detail ratios need a full-size JPEG, NOT MEASURED", jpeg.width(), jpeg.height(), size_ratio * 100.0);
            summary.push((name, camera, diag.map(|d| (d.before, d.after)), look.is_some(), None, develop_s * 24.0 / megapixels));
            continue;
        }
        let lo = luma16(&ours);
        let lj = luma8(&jpeg);
        let ((gx, gy), mismatch) = {
            let (pw, ph) = (lj.w, lj.h);
            let window = (pw * 3 / 8, ph * 3 / 8, pw * 5 / 8, ph * 5 / 8);
            let coarse = best_offset(&lo, &lj, window, (0, 0), 16, 4);
            best_offset(&lo, &lj, window, coarse.0, 2, 1)
        };
        println!("  camera JPEG {}x{}, aligned at offset ({gx}, {gy}), gradient mismatch {mismatch:.3}", jpeg.width(), jpeg.height());
        {
            // Local offsets near the corners: a difference between Kestrel's and the camera's distortion correction.
            let (pw, ph) = (lj.w, lj.h);
            let s = 400.min(pw / 4).min(ph / 4);
            let corners = [(pw / 12, ph / 12), (pw - pw / 12 - s, ph / 12), (pw / 12, ph - ph / 12 - s), (pw - pw / 12 - s, ph - ph / 12 - s)];
            let offsets: Vec<String> = corners.iter().map(|&(x, y)| {
                let ((ox, oy), _) = best_offset(&lo, &lj, (x, y, x + s, y + s), (gx, gy), 8, 2);
                format!("({},{})", ox - gx, oy - gy)
            }).collect();
            println!("  local offsets near the corners relative to the centre (TL TR BL BR): {}", offsets.join(" "));
        }
        // Choose crops on the JPEG: a grid of tiles inside a 6% border.
        let tile = 384usize;
        let (pw, ph) = (lj.w, lj.h);
        let border = (pw.max(ph) * 6 / 100).max(24);
        let mut tiles = vec![];
        let mut y = border;
        while y + tile + border <= ph {
            let mut x = border;
            while x + tile + border <= pw {
                let c = crop(&lj, x, y, tile, tile);
                let clipped = c.v.iter().filter(|&&v| !(4.0..=250.0).contains(&v)).count() as f32 / c.v.len() as f32;
                let m = mean(&c);
                // Cheap detail measure for ranking: mean absolute Laplacian.
                let mut lap = 0f32;
                for yy in 1..tile - 1 { for xx in 1..tile - 1 {
                    let i = yy * tile + xx;
                    lap += (4.0 * c.v[i] - c.v[i - 1] - c.v[i + 1] - c.v[i - tile] - c.v[i + tile]).abs();
                }}
                if clipped < 0.01 && (25.0..=230.0).contains(&m) { tiles.push((lap / ((tile - 2) * (tile - 2)) as f32, x, y)); }
                x += tile;
            }
            y += tile;
        }
        if tiles.len() < 4 { println!("  too few usable tiles for crops"); continue; }
        tiles.sort_by(|a, b| b.0.total_cmp(&a.0));
        let picks: Vec<(&'static str, usize, usize)> = tiles.iter().take(3).map(|t| ("subject", t.1, t.2))
            .chain(tiles.iter().rev().take(2).map(|t| ("flat", t.1, t.2))).collect();
        println!("  {:<8} {:>11} {:>6} {:>6} {:>6} {:>6} {:>7} {:>7} {:>10} {:>6} {:>6}", "crop", "at", "b0.5", "b1", "grad", "noise", "jpegN", "oursN", "mean diff", "haloK", "haloJ");
        println!("  (colour noise per crop: cF finest band, cC coarse 1-4 px band; ours / camera, the camera's in levels in brackets)");
        let mut results = vec![];
        for (k, (kind, x, y)) in picks.iter().enumerate() {
            let ((ox, oy), _) = best_offset(&lo, &lj, (*x, *y, x + tile, y + tile), (gx, gy), 3, 2);
            if (*x as i32 + ox) < 0 || (*y as i32 + oy) < 0 || (*x as i32 + ox) as usize + tile > lo.w || (*y as i32 + oy) as usize + tile > lo.h { continue; }
            let jc = crop(&lj, *x, *y, tile, tile);
            let oc = crop(&lo, (*x as i32 + ox) as usize, (*y as i32 + oy) as usize, tile, tile);
            let (jb, ob) = (bands(&jc), bands(&oc));
            let (jn, on) = (noise(&jc), noise(&oc));
            let (ax, ay) = ((*x as i32 + ox) as u32, (*y as i32 + oy) as u32);
            let cj = chroma_bands(&|xx, yy| jpeg.get_pixel(*x as u32 + xx as u32, *y as u32 + yy as u32).0.map(|v| v as f32), tile, tile);
            let co = chroma_bands(&|xx, yy| ours.get_pixel(ax + xx as u32, ay + yy as u32).0.map(|v| v as f32 / 257.0), tile, tile);
            let r = CropResult { kind, chroma: [co[0], cj[0], co[1], cj[1]], b05: ob[0] / jb[0], b1: ob[1] / jb[1], grad: ob[2] / jb[2], noise: on / jn, mean_diff: mean(&oc) - mean(&jc), halo_ours: overshoot(&oc), halo_jpeg: overshoot(&jc) };
            println!("  {:<8} {:>11} {:>6.2} {:>6.2} {:>6.2} {:>6.2} {:>7.2} {:>7.2} {:>+10.2} {:>6.2} {:>6.2}", kind, format!("{x},{y}"), r.b05, r.b1, r.grad, r.noise, jn, on, r.mean_diff, r.halo_ours, r.halo_jpeg);
            println!("  {:<8} {:>11} cF {:.2} ({:.2})  cC {:.2} ({:.2})", "", "", r.chroma[0] / r.chroma[1].max(1e-6), r.chroma[1], r.chroma[2] / r.chroma[3].max(1e-6), r.chroma[3]);
            if let Some(dir) = &out_dir {
                let stem = Path::new(&name).file_stem().unwrap().to_string_lossy().to_string();
                let size = 192u32;
                let (cx, cy) = (*x as u32 + (tile as u32 - size) / 2, *y as u32 + (tile as u32 - size) / 2);
                side_by_side(&jpeg, &ours, (cx, cy), (ox, oy), size, &dir.join(format!("{stem}_{kind}{k}_{tag}.png")));
            }
            results.push(r);
        }
        // Whole-frame brightness agreement (centre 80%), luminance in 8-bit levels.
        let (mut abs, mut signed, mut n) = (0f64, 0f64, 0f64);
        for y in (ph / 10..ph * 9 / 10).step_by(5) { for x in (pw / 10..pw * 9 / 10).step_by(5) {
            let (ox, oy) = (x as i32 + gx, y as i32 + gy);
            if ox < 0 || oy < 0 || ox as usize >= lo.w || oy as usize >= lo.h { continue; }
            let d = (lo.v[oy as usize * lo.w + ox as usize] - lj.v[y * pw + x]) as f64;
            abs += d.abs(); signed += d; n += 1.0;
        }}
        // The same on copies blurred by 4 px: brightness and tone only, not detail or a pixel of misalignment.
        let (bo, bj) = (blur(&lo.v, lo.w, lo.h, 4.0), blur(&lj.v, pw, ph, 4.0));
        let (mut babs, mut bn) = (0f64, 0f64);
        for y in (ph / 10..ph * 9 / 10).step_by(5) { for x in (pw / 10..pw * 9 / 10).step_by(5) {
            let (ox, oy) = (x as i32 + gx, y as i32 + gy);
            if ox < 0 || oy < 0 || ox as usize >= lo.w || oy as usize >= lo.h { continue; }
            babs += (bo[oy as usize * lo.w + ox as usize] - bj[y * pw + x]).abs() as f64; bn += 1.0;
        }}
        // Where the camera JPEG is white (a clipped sky), over the whole frame: how far below it ours falls. The crops
        // leave out clipped tiles, so without this a highlight darkened by the look (a grey arc in a white sky) is
        // invisible to the report. Mean and 95th percentile shortfall on the 4 px blurred copies, and the share more
        // than 10 levels short.
        let mut short = vec![];
        for y in (0..ph).step_by(3) { for x in (0..pw).step_by(3) {
            let (ox, oy) = (x as i32 + gx, y as i32 + gy);
            if ox < 0 || oy < 0 || ox as usize >= lo.w || oy as usize >= lo.h || bj[y * pw + x] < 250.0 { continue; }
            short.push((bj[y * pw + x] - bo[oy as usize * lo.w + ox as usize]).max(0.0));
        }}
        // Only where there is a real white area (at least 0.5% of the frame), not a few specular glints.
        let clip_short = if (short.len() * 9) as f32 / ((pw * ph) as f32) < 0.005 { None } else {
            let m = short.iter().sum::<f32>() / short.len() as f32;
            let over10 = short.iter().filter(|&&s| s > 10.0).count() as f32 / short.len() as f32;
            let k = short.len() * 95 / 100;
            let p95 = *short.select_nth_unstable_by(k, |a, b| a.total_cmp(b)).1;
            println!("  where the camera JPEG is white ({:.1}% of the frame): ours short by {m:.1} levels on average, {p95:.1} at the 95th percentile, {:.1}% more than 10 short",
                short.len() as f32 * 900.0 / (pw * ph) as f32, over10 * 100.0);
            Some(p95)
        };
        drop((bo, bj));
        {
            let cs = colour_stats(&jpeg, &ours, (gx, gy));
            println!("  OKLab L p5/p25/p75/p95: ours {:.3}/{:.3}/{:.3}/{:.3} camera {:.3}/{:.3}/{:.3}/{:.3}; chroma p99 ours {:.3} camera {:.3}",
                cs.l_ours[0], cs.l_ours[1], cs.l_ours[2], cs.l_ours[3], cs.l_jpeg[0], cs.l_jpeg[1], cs.l_jpeg[2], cs.l_jpeg[3], cs.c99[0], cs.c99[1]);
            match cs.sky { Some((d, r, f)) => println!("  blue sky ({:.1}% of blocks): hue error {d:+.1} deg, chroma ratio {r:.2}", f * 100.0), None => println!("  blue sky: none") }
            match cs.white { Some((o, j, f)) => println!("  near-white sky ({:.1}%): ours RGB {:.0},{:.0},{:.0} camera {:.0},{:.0},{:.0}", f * 100.0, o[0], o[1], o[2], j[0], j[1], j[2]), None => println!("  near-white sky: none") }
            match cs.foliage { Some((r, f)) => println!("  green foliage ({:.1}%): chroma ratio {r:.2}", f * 100.0), None => println!("  green foliage: none") }
        }
        println!("  whole frame luminance vs camera JPEG: mean |diff| {:.2} levels ({:.2} on 4 px blurred copies), mean diff {:+.2}", abs / n, babs / bn, signed / n);
        {
            // Local contrast by scale: RMS of difference-of-Gaussian bands (sigma s to 2s, px) on a centre crop, ours
            // over the camera's. 1.00 = as much contrast at that scale as the camera JPEG.
            let s = 2048.min(pw * 3 / 4).min(ph * 3 / 4);
            let (x0, y0) = ((pw - s) / 2, (ph - s) / 2);
            let jc = crop(&lj, x0, y0, s, s);
            let oc = crop(&lo, (x0 as i32 + gx) as usize, (y0 as i32 + gy) as usize, s, s);
            let sigmas = [1.0f32, 2.0, 4.0, 8.0, 16.0, 32.0];
            let (bj, bo): (Vec<Vec<f32>>, Vec<Vec<f32>>) = sigmas.iter().map(|&sg| (blur(&jc.v, s, s, sg), blur(&oc.v, s, s, sg))).unzip();
            let m = 100;
            let rms = |a: &[f32], b: &[f32]| { let (mut t, mut k) = (0f64, 0f64); for y in m..s - m { for x in m..s - m { let d = (a[y * s + x] - b[y * s + x]) as f64; t += d * d; k += 1.0; } } (t / k).sqrt() };
            let mut parts = vec![format!("0-1: {:.2}", rms(&oc.v, &bo[0]) / rms(&jc.v, &bj[0]))];
            for k in 0..sigmas.len() - 1 { parts.push(format!("{}-{}: {:.2}", sigmas[k], sigmas[k + 1], rms(&bo[k], &bo[k + 1]) / rms(&bj[k], &bj[k + 1]))); }
            println!("  local contrast by scale (px), ours / camera: {}", parts.join(", "));
        }
        if let (Some(dir), Ok(at)) = (&out_dir, std::env::var("KESTREL_REPORT_AT")) {
            // Extra crops chosen by hand: KESTREL_REPORT_AT=x,y,size[;x,y,size...] in camera JPEG pixels, saved like the
            // automatic ones (camera left, Kestrel right, 2x), aligned locally.
            let stem = Path::new(&name).file_stem().unwrap().to_string_lossy().to_string();
            for (k, spec) in at.split(';').enumerate() {
                let v: Vec<u32> = spec.split(',').filter_map(|t| t.trim().parse().ok()).collect();
                let [x, y, size] = v[..] else { continue };
                if (x + size) as usize > pw || (y + size) as usize > ph { continue; }
                let ((ox, oy), _) = best_offset(&lo, &lj, (x as usize, y as usize, (x + size) as usize, (y + size) as usize), (gx, gy), 3, 1);
                if (x as i32 + ox) < 0 || (y as i32 + oy) < 0 || (x as i32 + ox) as u32 + size > w || (y as i32 + oy) as u32 + size > h { continue; }
                side_by_side(&jpeg, &ours, (x, y), (ox, oy), size, &dir.join(format!("{stem}_at{k}_{tag}.png")));
            }
        }
        if let Some(dir) = &out_dir {
            // Both whole pictures at an eighth of the size, camera JPEG on top.
            let stem = Path::new(&name).file_stem().unwrap().to_string_lossy().to_string();
            let (sw, sh) = (pw as u32 / 8, ph as u32 / 8);
            let small_j = image::imageops::resize(&jpeg, sw, sh, image::imageops::FilterType::Triangle);
            let ours8 = RgbImage::from_fn(w, h, |x, y| Rgb(ours.get_pixel(x, y).0.map(|v| (v / 257) as u8)));
            let small_o = image::imageops::resize(&ours8, sw, sh, image::imageops::FilterType::Triangle);
            let mut both = RgbImage::new(sw, sh * 2 + 4);
            image::imageops::replace(&mut both, &small_j, 0, 0);
            image::imageops::replace(&mut both, &small_o, 0, sh as i64 + 4);
            both.save(dir.join(format!("{stem}_whole_{tag}.png"))).ok();
        }
        let subject: Vec<&CropResult> = results.iter().filter(|r| r.kind == "subject").collect();
        let flat: Vec<&CropResult> = results.iter().filter(|r| r.kind == "flat").collect();
        let avg = |v: &[&CropResult], f: fn(&CropResult) -> f32| v.iter().map(|r| f(r)).sum::<f32>() / v.len().max(1) as f32;
        let row = (avg(&subject, |r| r.b05), avg(&subject, |r| r.grad), avg(&flat, |r| r.noise), (babs / bn) as f32,
            avg(&subject, |r| r.halo_ours), avg(&subject, |r| r.halo_jpeg), clip_short, avg(&flat, |r| r.chroma[2] / r.chroma[3].max(1e-6)));
        summary.push((name, camera, diag.map(|d| (d.before, d.after)), look.is_some(), Some(row), develop_s * 24.0 / megapixels));
    }
    println!("\nSUMMARY ({tag})");
    println!("{:<58} {:>15} {:>8} {:>7} {:>6} {:>7} {:>7} {:>11} {:>8} {:>8} {:>7}", "file", "look bef/aft", "used", "b0.5", "grad", "flatN", "|dY|blur", "halo K/J", "clip p95", "s/24MP", "flatCc");
    for (name, _camera, fit, used, row, per24) in &summary {
        let fit = fit.map(|(b, a)| format!("{b:.2}/{a:.2}")).unwrap_or("-".into());
        match row {
            Some((b05, grad, flat, dy, hk, hj, clip, fcc)) => println!("{name:<58} {fit:>15} {:>8} {b05:>7.2} {grad:>6.2} {flat:>7.2} {dy:>7.2} {:>11} {:>8} {per24:>8.2} {fcc:>7.2}", if *used { "yes" } else { "NO" }, format!("{hk:.1}/{hj:.1}"), clip.map(|c| format!("{c:.1}")).unwrap_or("-".into())),
            None => println!("{name:<58} {fit:>15} {:>8} {:>7} {:>6} {:>7} {:>7} {:>11} {:>8} {per24:>8.2}", if *used { "yes" } else { "NO" }, "-", "-", "-", "-", "-", "-"),
        }
    }
}

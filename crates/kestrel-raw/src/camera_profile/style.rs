//! "Learn my style from my library": the desktop tool's half of the one-off style calibration.
//!
//! The camera-look mode (`pairs`, `align`, `sample`, ...) learns the *camera's* own JPEG and so refuses edited
//! exports. This mode is the opposite: it wants the person's finished JPEGs (Lightroom, Capture One, Kestrel or any
//! other software) and pairs them with their RAWs the same way (same folder and base name, or model + capture time +
//! sub-seconds across folders). A camera's own JPEG is left out here, because it is not the person's edit.
//!
//! The final may be cropped and resized, so alignment searches scale as well as position (`find_crop`): coarse at
//! 48 px over every crop width from the whole frame down to `MIN_CROP`, then 192 and 512 px around the best. Each
//! position is scored by normalised cross-correlation of high-passed log brightness, so the person's own tone and
//! colour changes do not matter. The crop is recorded, never fitted. `sample_grid` then takes the same grid of
//! box-averaged samples from both pictures. The fit into Kestrel's slider space runs in TypeScript
//! (src/core/styleCalibration.ts), because the slider maths lives there (src/core/photoEdits.ts) and the fit must
//! invert exactly that maths. The same alignment and sampling run in the app (src/core/styleAlign.ts); the unit tests
//! on both sides use the same synthetic cases.
//!
//! Output, per pair, is numbers and fixed words only (schema `kestrel-style-samples/1`): no path, file name, date,
//! GPS or serial number.

use super::json::Json;
use super::pairs::{editor_of, is_camera_firmware};

/// An 8-bit RGB picture, row-major, display-encoded sRGB.
#[derive(Clone, Debug)]
pub struct Rgb8 {
    pub w: usize,
    pub h: usize,
    pub data: Vec<u8>,
}

/// Smallest crop searched, as a fraction of the develop's width.
pub const MIN_CROP: f64 = 0.35;
pub const GRID_COLUMNS: usize = 48;

/// Why a pair is not used for the style calibration (`key()` goes in the receipt).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StyleRejection {
    /// The camera's own JPEG: not the person's edit.
    CameraOriginal,
    NotAligned,
}

impl StyleRejection {
    pub fn key(&self) -> &'static str {
        match self {
            StyleRejection::CameraOriginal => "camera-original-not-an-edit",
            StyleRejection::NotAligned => "not-aligned",
        }
    }
}

/// Which software made a final JPEG, as a fixed key, or a rejection for the camera's own JPEG.
/// Software naming a known editor gives that editor; camera firmware, or no Software with a maker note, is the
/// camera's original; anything else is `other`.
pub fn style_source(software: Option<&str>, has_maker_note: bool) -> Result<String, StyleRejection> {
    match software {
        Some(sw) => {
            if let Some(app) = editor_of(sw) {
                return Ok(app.to_string());
            }
            if is_camera_firmware(sw) && has_maker_note {
                return Err(StyleRejection::CameraOriginal);
            }
            Ok("other".into())
        }
        None if has_maker_note => Err(StyleRejection::CameraOriginal),
        None => Ok("other".into()),
    }
}

#[derive(Clone, Debug)]
struct P {
    w: usize,
    h: usize,
    v: Vec<f32>,
}

fn log_luma(img: &Rgb8) -> P {
    let v = img
        .data
        .chunks_exact(3)
        .map(|p| (1.0 + 0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32).ln())
        .collect();
    P { w: img.w, h: img.h, v }
}

/// Area-average resize (each target pixel averages the source pixels its footprint covers, at least one).
fn resize(p: &P, w: usize, h: usize) -> P {
    let mut out = vec![0f32; w * h];
    let (sx, sy) = (p.w as f64 / w as f64, p.h as f64 / h as f64);
    for y in 0..h {
        let y0 = (y as f64 * sy).floor() as usize;
        let y1 = ((((y + 1) as f64 * sy).floor() as usize).min(p.h)).max(y0 + 1);
        for x in 0..w {
            let x0 = (x as f64 * sx).floor() as usize;
            let x1 = ((((x + 1) as f64 * sx).floor() as usize).min(p.w)).max(x0 + 1);
            let mut s = 0f32;
            for yy in y0..y1 {
                for xx in x0..x1 {
                    s += p.v[yy * p.w + xx];
                }
            }
            out[y * w + x] = s / ((y1 - y0) * (x1 - x0)) as f32;
        }
    }
    P { w, h, v: out }
}

/// High-pass: each value minus its 5 x 5 box mean.
fn structure(p: &P) -> P {
    let mut out = vec![0f32; p.v.len()];
    for y in 0..p.h {
        for x in 0..p.w {
            let (mut s, mut n) = (0f32, 0f32);
            for yy in y.saturating_sub(2)..(y + 3).min(p.h) {
                for xx in x.saturating_sub(2)..(x + 3).min(p.w) {
                    s += p.v[yy * p.w + xx];
                    n += 1.0;
                }
            }
            out[y * p.w + x] = p.v[y * p.w + x] - s / n;
        }
    }
    P { w: p.w, h: p.h, v: out }
}

fn ncc(fin: &P, dev: &P, ox: usize, oy: usize) -> f64 {
    let (mut sa, mut sb, mut saa, mut sbb, mut sab, mut n) = (0f64, 0f64, 0f64, 0f64, 0f64, 0f64);
    for y in 2..fin.h.saturating_sub(2) {
        let dy = y + oy;
        if dy >= dev.h {
            continue;
        }
        for x in 2..fin.w.saturating_sub(2) {
            let dx = x + ox;
            if dx >= dev.w {
                continue;
            }
            let a = fin.v[y * fin.w + x] as f64;
            let b = dev.v[dy * dev.w + dx] as f64;
            sa += a;
            sb += b;
            saa += a * a;
            sbb += b * b;
            sab += a * b;
            n += 1.0;
        }
    }
    if n < 16.0 {
        return -1.0;
    }
    let cov = sab - sa * sb / n;
    let (va, vb) = (saa - sa * sa / n, sbb - sb * sb / n);
    if va > 1e-9 && vb > 1e-9 {
        cov / (va * vb).sqrt()
    } else {
        -1.0
    }
}

/// The final's frame inside the develop, as fractions of the develop's width and height, and the alignment score.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CropMatch {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub score: f64,
}

/// Find the (possibly cropped and resized) final inside the develop.
pub fn find_crop(develop: &Rgb8, fin: &Rgb8) -> CropMatch {
    let (dev_l, fin_l) = (log_luma(develop), log_luma(fin));
    let aspect = fin.h as f64 / fin.w as f64;
    let dev_aspect = develop.h as f64 / develop.w as f64;
    let level = |fw: usize, c: f64| {
        let fh = ((fw as f64 * aspect).round() as usize).max(8);
        let dw = (fw as f64 / c).round() as usize;
        let dh = ((dw as f64 * dev_aspect).round() as usize).max(1);
        (structure(&resize(&fin_l, fw, fh)), structure(&resize(&dev_l, dw, dh)))
    };
    let fits = |c: f64| c * aspect / dev_aspect <= 1.0001;
    // (crop width, x fraction, y fraction, score)
    let mut best = (1.0f64, 0.0f64, 0.0f64, -2.0f64);
    let coarse = 48usize;
    let mut k = 0;
    loop {
        let c = 1.0 - 0.025 * k as f64;
        if c < MIN_CROP - 1e-9 {
            break;
        }
        k += 1;
        if !fits(c) {
            continue;
        }
        let (f, d) = level(coarse, c);
        if d.h < f.h || d.w < f.w {
            continue;
        }
        for oy in 0..=(d.h - f.h) {
            for ox in 0..=(d.w - f.w) {
                let s = ncc(&f, &d, ox, oy);
                if s > best.3 {
                    best = (c, ox as f64 / d.w as f64, oy as f64 / d.h as f64, s);
                }
            }
        }
    }
    // Never finer than either picture really is: upsampling would score block edges, not the photo.
    let finest = (512usize.min(fin.w).min((develop.w as f64 * best.0).floor() as usize)).max(coarse);
    for (wanted, span, step) in [(192usize, 0.025f64, 0.005f64), (512, 0.004, 0.002)] {
        let fw = wanted.min(finest);
        let r: i64 = if wanted == 192 { 4 } else { 2 };
        let around = best;
        let mut local = (around.0, around.1, around.2, -2.0f64);
        let steps = (2.0 * span / step).round() as i64;
        for i in 0..=steps {
            let c = around.0 + span - i as f64 * step;
            if c > 1.0001 || c < MIN_CROP * 0.9 || !fits(c) {
                continue;
            }
            let c = c.min(1.0);
            let (f, d) = level(fw, c);
            if d.h < f.h || d.w < f.w {
                continue;
            }
            let (cx, cy) = ((around.1 * d.w as f64).round() as i64, (around.2 * d.h as f64).round() as i64);
            for oy in (cy - r).max(0)..=(cy + r).min((d.h - f.h) as i64) {
                for ox in (cx - r).max(0)..=(cx + r).min((d.w - f.w) as i64) {
                    let s = ncc(&f, &d, ox as usize, oy as usize);
                    if s > local.3 {
                        local = (c, ox as f64 / d.w as f64, oy as f64 / d.h as f64, s);
                    }
                }
            }
        }
        if local.3 > -2.0 {
            best = local;
        }
    }
    let r4 = |v: f64| (v * 10000.0).round() / 10000.0;
    let ch = (best.0 * aspect / dev_aspect).min(1.0);
    CropMatch { x: r4(best.1), y: r4(best.2), w: r4(best.0), h: r4(ch), score: (best.3 * 1000.0).round() / 1000.0 }
}

/// Mean of a (2r+1)² box per channel, and the spread (standard deviation) of its brightness.
fn box_at(img: &Rgb8, x: f64, y: f64, r: i64) -> ([u8; 3], f64) {
    let (cx, cy) = (x.round() as i64, y.round() as i64);
    let (mut s, mut n, mut l1, mut l2) = ([0f64; 3], 0f64, 0f64, 0f64);
    for yy in (cy - r).max(0)..=(cy + r).min(img.h as i64 - 1) {
        for xx in (cx - r).max(0)..=(cx + r).min(img.w as i64 - 1) {
            let i = (yy as usize * img.w + xx as usize) * 3;
            for c in 0..3 {
                s[c] += img.data[i + c] as f64;
            }
            let l = 0.2126 * img.data[i] as f64 + 0.7152 * img.data[i + 1] as f64 + 0.0722 * img.data[i + 2] as f64;
            l1 += l;
            l2 += l * l;
            n += 1.0;
        }
    }
    let n = n.max(1.0);
    let spread = (l2 / n - (l1 / n).powi(2)).max(0.0).sqrt();
    ([(s[0] / n).round() as u8, (s[1] / n).round() as u8, (s[2] / n).round() as u8], spread)
}

/// Samples from both pictures on the same grid inside the matched frame (6% margin), box-averaged.
pub struct GridSamples {
    pub cols: usize,
    pub rows: usize,
    pub neutral: Vec<u8>,
    pub fin: Vec<u8>,
}

/// In each grid cell the flattest of nine spots in the final (least brightness spread) is sampled, so samples sit on
/// smooth areas rather than edges or fine texture, where a pixel of misalignment or JPEG compression changes the value.
pub fn sample_grid(develop: &Rgb8, fin: &Rgb8, m: &CropMatch) -> GridSamples {
    let cols = GRID_COLUMNS;
    let rows = ((cols as f64 * fin.h as f64 / fin.w as f64).round() as usize).max(12);
    let long = fin.w.max(fin.h) as f64 / 300.0;
    let rf = (long.round() as i64).max(1);
    let rd = ((long * develop.w as f64 * m.w / fin.w as f64).round() as i64).max(1);
    let (mut neutral, mut out) = (Vec::with_capacity(cols * rows * 3), Vec::with_capacity(cols * rows * 3));
    const SPOTS: [f64; 3] = [0.0, -0.3, 0.3];
    for gy in 0..rows {
        for gx in 0..cols {
            let (mut flattest, mut pu, mut pv, mut best) = (f64::INFINITY, 0.0, 0.0, [0u8; 3]);
            for dv in SPOTS {
                for du in SPOTS {
                    let u = 0.06 + 0.88 * (gx as f64 + 0.5 + du) / cols as f64;
                    let v = 0.06 + 0.88 * (gy as f64 + 0.5 + dv) / rows as f64;
                    let (rgb, spread) = box_at(fin, u * fin.w as f64 - 0.5, v * fin.h as f64 - 0.5, rf);
                    if spread < flattest - 1e-9 {
                        flattest = spread;
                        pu = u;
                        pv = v;
                        best = rgb;
                    }
                }
            }
            out.extend_from_slice(&best);
            let (rgb, _) = box_at(develop, (m.x + pu * m.w) * develop.w as f64 - 0.5, (m.y + pv * m.h) * develop.h as f64 - 0.5, rd);
            neutral.extend_from_slice(&rgb);
        }
    }
    GridSamples { cols, rows, neutral, fin: out }
}

/// What the receipt-free per-pair record holds besides the samples.
pub struct StylePairMeta {
    pub id: String,
    pub make: String,
    pub model: String,
    pub iso: Option<u32>,
    pub editor: String,
    pub same_folder: bool,
}

/// One pair as `kestrel-style-samples/1` JSON (the shape src/core/styleCalibration.ts `parsePairSamples` accepts).
pub fn pair_json(meta: &StylePairMeta, m: &CropMatch, g: &GridSamples) -> Json {
    let bytes = |v: &[u8]| Json::Arr(v.iter().map(|b| Json::Num(*b as f64)).collect());
    let clean = |s: &str| s.chars().filter(|c| !c.is_control()).take(64).collect::<String>().trim().to_string();
    Json::obj(vec![
        ("id", Json::Str(meta.id.clone())),
        ("camera", Json::obj(vec![("make", Json::Str(clean(&meta.make))), ("model", Json::Str(clean(&meta.model)))])),
        ("iso", meta.iso.map(|i| Json::Num(i as f64)).unwrap_or(Json::Null)),
        ("editor", Json::Str(meta.editor.clone())),
        ("pairedBy", Json::Str(if meta.same_folder { "same-folder" } else { "capture-time" }.into())),
        ("crop", Json::obj(vec![("x", Json::Num(m.x)), ("y", Json::Num(m.y)), ("w", Json::Num(m.w)), ("h", Json::Num(m.h))])),
        ("alignment", Json::Num(m.score.max(0.0))),
        ("grid", Json::num_arr(&[g.cols as f64, g.rows as f64])),
        ("neutral", bytes(&g.neutral)),
        ("final", bytes(&g.fin)),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A deterministic synthetic scene: gradient, colour blobs and texture (no photographs).
    fn scene(w: usize, h: usize, seed: u32) -> Rgb8 {
        let mut s = seed;
        let mut rand = || {
            s = s.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            s as f64 / 4_294_967_296.0
        };
        let blobs: Vec<(f64, f64, f64, [f64; 3])> =
            (0..40).map(|_| (rand() * w as f64, rand() * h as f64, (0.03 + rand() * 0.12) * w as f64, [rand(), rand(), rand()])).collect();
        let mut data = Vec::with_capacity(w * h * 3);
        for y in 0..h {
            for x in 0..w {
                let (u, v) = (x as f64 / w as f64, y as f64 / h as f64);
                let base = 0.08 + 0.75 * (0.6 * u + 0.4 * (1.0 - v));
                let mut rgb = [base * 0.95, base, base * 1.05];
                for (bx, by, br, bc) in &blobs {
                    let d = ((x as f64 - bx).powi(2) + (y as f64 - by).powi(2)).sqrt();
                    if d < *br {
                        let k = ((1.0 - d / br) * 2.5).min(1.0);
                        for c in 0..3 {
                            rgb[c] = rgb[c] * (1.0 - k) + (0.15 + 0.8 * bc[c]) * k;
                        }
                    }
                }
                let tex = 0.04 * (x as f64 * 0.37 + (y as f64 * 0.11).sin() * 3.0).sin() * (y as f64 * 0.29).cos();
                for c in rgb {
                    data.push(((c + tex).clamp(0.0, 1.0) * 255.0).round() as u8);
                }
            }
        }
        Rgb8 { w, h, data }
    }

    /// Crop (fractions), resize by area averaging, and a tone change the alignment must ignore (gamma + gain).
    fn edited(img: &Rgb8, cx: f64, cy: f64, cw: f64, ch: f64, out_w: usize) -> Rgb8 {
        let (x0, y0, w, h) = (cx * img.w as f64, cy * img.h as f64, cw * img.w as f64, ch * img.h as f64);
        let out_h = (out_w as f64 * h / w).round() as usize;
        let mut data = Vec::with_capacity(out_w * out_h * 3);
        for y in 0..out_h {
            for x in 0..out_w {
                let (sx, sy) = ((x0 + (x as f64 + 0.5) * w / out_w as f64) as usize, (y0 + (y as f64 + 0.5) * h / out_h as f64) as usize);
                let i = (sy.min(img.h - 1) * img.w + sx.min(img.w - 1)) * 3;
                for c in 0..3 {
                    let v = img.data[i + c] as f64 / 255.0;
                    data.push(((v.powf(0.8) * 1.1).min(1.0) * 255.0).round() as u8);
                }
            }
        }
        Rgb8 { w: out_w, h: out_h, data }
    }

    #[test]
    fn finds_the_whole_frame_and_crops_with_resizes_and_tone_changes() {
        let dev = scene(480, 320, 3);
        for (cx, cy, cw, ch, out_w) in [(0.0, 0.0, 1.0, 1.0, 480), (0.1, 0.15, 0.7, 0.7, 260), (0.3, 0.05, 0.5, 0.75, 200)] {
            let fin = edited(&dev, cx, cy, cw, ch, out_w);
            let m = find_crop(&dev, &fin);
            assert!(m.score > 0.7, "score {m:?}");
            for (got, want) in [(m.x, cx), (m.y, cy), (m.w, cw), (m.h, ch)] {
                assert!((got - want).abs() < 0.012, "{m:?} vs ({cx}, {cy}, {cw}, {ch})");
            }
        }
    }

    #[test]
    fn another_picture_does_not_align() {
        let m = find_crop(&scene(480, 320, 3), &scene(480, 320, 99));
        assert!(m.score < 0.5, "{m:?}");
    }

    #[test]
    fn editors_are_accepted_and_the_camera_original_is_left_out() {
        assert_eq!(style_source(Some("Adobe Photoshop Lightroom Classic 14.0 (Windows)"), true), Ok("lightroom".into()));
        assert_eq!(style_source(Some("Capture One 23 Windows"), false), Ok("capture-one".into()));
        assert_eq!(style_source(Some("Kestrel 3.1"), false), Ok("inflight".into()));
        assert_eq!(style_source(Some("SomeTool"), false), Ok("other".into()));
        assert_eq!(style_source(Some("Ver.02.00"), true), Err(StyleRejection::CameraOriginal));
        assert_eq!(style_source(None, true).unwrap_err().key(), "camera-original-not-an-edit");
        assert_eq!(style_source(None, false), Ok("other".into()));
    }

    #[test]
    fn grid_samples_match_positions_and_the_record_holds_numbers_and_fixed_words_only() {
        let dev = scene(480, 320, 5);
        let fin = edited(&dev, 0.1, 0.15, 0.7, 0.7, 260);
        let m = find_crop(&dev, &fin);
        let g = sample_grid(&dev, &fin, &m);
        assert_eq!(g.cols, GRID_COLUMNS);
        assert_eq!(g.neutral.len(), g.cols * g.rows * 3);
        // The edit was gamma 0.8 x 1.1: neutral samples, so changed, predict the final samples closely.
        let mut err = 0f64;
        for (n, f) in g.neutral.iter().zip(&g.fin) {
            let want = ((*n as f64 / 255.0).powf(0.8) * 1.1).min(1.0) * 255.0;
            err += (want - *f as f64).abs();
        }
        assert!(err / (g.neutral.len() as f64) < 4.0, "mean error {}", err / g.neutral.len() as f64);
        let meta = StylePairMeta {
            id: "0123abcd".into(),
            make: "NIKON CORPORATION".into(),
            model: "NIKON Z 8\u{0}".into(),
            iso: Some(400),
            editor: "lightroom".into(),
            same_folder: true,
        };
        let j = pair_json(&meta, &m, &g);
        assert_eq!(j.keys(), ["id", "camera", "iso", "editor", "pairedBy", "crop", "alignment", "grid", "neutral", "final"]);
        assert_eq!(j.get("camera").and_then(|c| c.get("model")).and_then(Json::as_str), Some("NIKON Z 8"));
        let text = j.to_text();
        assert!(!text.contains('/') && !text.contains('\\'), "no paths");
    }
}

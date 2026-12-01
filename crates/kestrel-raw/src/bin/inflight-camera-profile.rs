//! inflight-camera-profile: learn "Your camera, measured" profiles from a folder of RAW + camera JPEG pairs.
//!
//! ```text
//! inflight-camera-profile <scan|sample|fit|validate|report|status|all> --in <photos> [--in <more>] --out <folder>
//!                         [--resume] [--key <text>] [--budget <pairs per style>] [--min-pairs <n>]
//! inflight-camera-profile style --in <photos> [--in <more>] --out <folder> [--budget <pairs, default 2000>]
//! ```
//!
//! `style` is "Learn my style from my library" (camera_profile/style.rs): it pairs RAWs with the person's own edited
//! JPEGs (any software; crops and resizes found and recorded), and writes `<out>/style-samples.json` for Kestrel's
//! Settings → "Learn my style from my library" to fit and summarise, plus `<out>/style-receipt.json` (numbers only;
//! paths only under `errors`). The camera's own JPEGs are left out there, as they are not the person's edits.
//!
//! * The photo folders are only read. `--out` must lie outside every `--in` (any spelling), or the tool refuses.
//! * Runs at below-normal priority, so the laptop stays usable.
//! * Creating `<out>/STOP` stops the run cleanly after the current pair. The next run removes the STOP file at
//!   start-up and carries on: each pair's samples are cached atomically, so nothing is redone. `--resume` with `all`
//!   also keeps the existing scan instead of scanning again.
//! * `<out>/journal.log` records each stage's counts; `<out>/receipt.json` holds numbers only. File paths appear only in
//!   its `errors` section, and the profiles in `<out>/profiles/` hold fitted statistics only (shareable).

use image::{ImageBuffer, Rgb, RgbImage};
use kestrel_raw::camera_profile::align::{measure_shift, Plane};
use kestrel_raw::camera_profile::cache::{sample_missing, write_atomic, Cache, StopFile};
use kestrel_raw::camera_profile::fit_colour::{delta_e00, fit_look, lab};
use kestrel_raw::camera_profile::fit_detail_noise::{fit as fit_detail_noise, measure as measure_detail};
use kestrel_raw::camera_profile::guard::check_output;
use kestrel_raw::camera_profile::json::Json;
use kestrel_raw::camera_profile::key::{fnv1a_hex, style_key, StyleKey};
use kestrel_raw::camera_profile::pairs::{camera_original, is_jpeg, is_raw, pair_files, FileMeta, PairedBy, RefFacts};
use kestrel_raw::camera_profile::profile::{pair_bucket, CameraProfile};
use kestrel_raw::camera_profile::style::{find_crop, pair_json, sample_grid, style_source, Rgb8, StylePairMeta};
use kestrel_raw::camera_profile::sample::{ev100, extract, is_clipped, scene_key, stratify, PairInfo, PairSamples, Rgb3};
use kestrel_raw::reference_jpeg::{colour_space, linear_from_rgb8, linear_to_srgb, read_exif_tiff, read_header, srgb_to_linear, Tiff};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Working size (long edge) for alignment and tone/colour samples.
const WORK_LONG: usize = 2048;
/// Samples taken per pair.
const SAMPLES_PER_PAIR: usize = 2500;
/// Side of the full-resolution centre crop used for detail and noise.
const DETAIL_CROP: usize = 768;

struct Args {
    cmd: String,
    inputs: Vec<PathBuf>,
    out: PathBuf,
    resume: bool,
    key: Option<String>,
    budget: usize,
    min_pairs: usize,
}

fn usage() -> ! {
    eprintln!(
        "usage: inflight-camera-profile <scan|sample|fit|validate|report|status|all> --in <photos> [--in <more>] --out <folder>\n\
         \x20      [--resume] [--key <text>] [--budget <pairs per style, default 400>] [--min-pairs <default 5>]\n\
         \x20      inflight-camera-profile style --in <photos> [--in <more>] --out <folder> [--budget <pairs, default 2000>]"
    );
    std::process::exit(2)
}

fn parse_args() -> Args {
    let mut it = std::env::args().skip(1);
    let cmd = it.next().unwrap_or_else(|| usage());
    if !["scan", "sample", "fit", "validate", "report", "status", "all", "style"].contains(&cmd.as_str()) {
        usage();
    }
    let mut a = Args { cmd, inputs: Vec::new(), out: PathBuf::new(), resume: false, key: None, budget: 400, min_pairs: 5 };
    while let Some(flag) = it.next() {
        match flag.as_str() {
            "--in" => a.inputs.push(PathBuf::from(it.next().unwrap_or_else(|| usage()))),
            "--out" => a.out = PathBuf::from(it.next().unwrap_or_else(|| usage())),
            "--resume" => a.resume = true,
            "--key" => a.key = Some(it.next().unwrap_or_else(|| usage()).to_lowercase()),
            "--budget" => a.budget = it.next().and_then(|v| v.parse().ok()).unwrap_or_else(|| usage()),
            "--min-pairs" => a.min_pairs = it.next().and_then(|v| v.parse().ok()).unwrap_or_else(|| usage()),
            _ => usage(),
        }
    }
    if a.out.as_os_str().is_empty() {
        usage();
    }
    // The style calibration samples every pair it can (it is a one-off): a larger default than one camera style's.
    if a.cmd == "style" && !std::env::args().any(|f| f == "--budget") {
        a.budget = 2000;
    }
    a
}

/// Lower this process's priority so the machine stays responsive.
fn below_normal_priority() {
    #[cfg(unix)]
    {
        extern "C" {
            fn setpriority(which: i32, who: u32, prio: i32) -> i32;
        }
        // PRIO_PROCESS = 0, this process = 0, nice 10.
        unsafe {
            setpriority(0, 0, 10);
        }
    }
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetCurrentProcess() -> isize;
            fn SetPriorityClass(process: isize, class: u32) -> i32;
        }
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x4000;
        unsafe {
            SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS);
        }
    }
}

struct Run {
    out: PathBuf,
    errors: Vec<(String, String)>,
}

impl Run {
    fn stop_requested(&self) -> bool {
        StopFile::new(&self.out).requested()
    }
    fn journal(&self, line: &str) {
        let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(self.out.join("journal.log")) {
            let _ = writeln!(f, "{secs} {line}");
        }
        println!("{line}");
    }
    fn error(&mut self, path: &Path, what: String) {
        self.errors.push((path.to_string_lossy().into_owned(), what));
    }
}

// ---------------------------------------------------------------- scan

fn read_prefix(path: &Path, n: usize) -> std::io::Result<Vec<u8>> {
    let mut f = fs::File::open(path)?;
    let mut buf = Vec::with_capacity(n);
    Read::take(&mut f, n as u64).read_to_end(&mut buf)?;
    Ok(buf)
}

fn read_at(path: &Path, offset: u64, n: usize) -> std::io::Result<Vec<u8>> {
    let mut f = fs::File::open(path)?;
    f.seek(SeekFrom::Start(offset))?;
    let mut buf = Vec::with_capacity(n);
    f.take(n as u64).read_to_end(&mut buf)?;
    Ok(buf)
}

fn walk(root: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(root) else { return };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.path());
    for e in entries {
        let p = e.path();
        let hidden = p.file_name().map(|n| n.to_string_lossy().starts_with('.')).unwrap_or(false);
        if hidden {
            continue;
        }
        match e.file_type() {
            Ok(t) if t.is_dir() => walk(&p, out),
            Ok(t) if t.is_file() => out.push(p),
            _ => {}
        }
    }
}

/// The pixel size of a RAW's largest embedded JPEG. TIFF-based RAWs (NEF, CR2, ARW, DNG, ...) are read through their
/// IFDs (only the header and each preview's first bytes are read); other containers are scanned for JPEG headers.
fn raw_preview_size(path: &Path) -> Option<(u32, u32)> {
    let head = read_prefix(path, 1 << 20).ok()?;
    let mut best: Option<(u32, u32)> = None;
    fn consider(best: &mut Option<(u32, u32)>, wh: (u32, u32)) {
        if best.map(|b| (wh.0 as u64 * wh.1 as u64) > (b.0 as u64 * b.1 as u64)).unwrap_or(true) {
            *best = Some(wh);
        }
    }
    if let Some(t) = Tiff::new(&head) {
        let mut ifds = vec![t.first_ifd()?];
        let mut seen = 0;
        while let Some(off) = ifds.pop() {
            seen += 1;
            if seen > 32 {
                break;
            }
            let entries = t.ifd(off);
            let (mut start, mut len) = (None, None);
            for e in &entries {
                match e.tag {
                    0x0201 => start = t.uint(e),
                    0x0202 => len = t.uint(e),
                    0x014A => {
                        for i in 0..e.count.min(8) as usize {
                            let v = if e.count == 1 { t.uint(e) } else { t.bytes(e).and_then(|b| b.get(4 * i..4 * i + 4)).map(|b| if t.le { u32::from_le_bytes(b.try_into().unwrap()) } else { u32::from_be_bytes(b.try_into().unwrap()) }) };
                            if let Some(v) = v {
                                ifds.push(v as usize);
                            }
                        }
                    }
                    _ => {}
                }
            }
            if let (Some(s), Some(l)) = (start, len) {
                if l > 1024 {
                    if let Ok(b) = read_at(path, s as u64, 256 * 1024) {
                        if let Some(h) = read_header(&b) {
                            consider(&mut best, (h.width, h.height));
                        }
                    }
                }
            }
            // Next IFD in the chain.
            let n = t.u16(off).unwrap_or(0) as usize;
            if let Some(next) = t.u32(off + 2 + 12 * n) {
                if next != 0 && (next as usize) < head.len() {
                    ifds.push(next as usize);
                }
            }
        }
        if best.is_some() {
            return best;
        }
    }
    // Other containers: scan the whole file for JPEG headers.
    let all = fs::read(path).ok()?;
    let mut i = 0;
    while i + 3 < all.len() {
        if all[i] == 0xFF && all[i + 1] == 0xD8 && all[i + 2] == 0xFF {
            if let Some(h) = read_header(&all[i..(i + 512 * 1024).min(all.len())]) {
                if h.width >= 640 {
                    consider(&mut best, (h.width, h.height));
                }
            }
        }
        i += 1;
    }
    best
}

fn key_json(k: &StyleKey) -> Json {
    let opt = |o: &Option<String>| o.clone().map(Json::Str).unwrap_or(Json::Null);
    Json::obj(vec![
        ("make", Json::Str(k.make.clone())),
        ("model", Json::Str(k.model.clone())),
        ("style", Json::Str(k.style.clone())),
        ("base", opt(&k.base)),
        ("adjustHash", opt(&k.adjust_hash)),
        ("activeDLighting", opt(&k.active_d_lighting)),
        ("highIsoNr", opt(&k.high_iso_nr)),
        ("firmwareMajor", k.firmware_major.map(|v| Json::Num(v as f64)).unwrap_or(Json::Null)),
    ])
}

fn key_from_json(j: &Json) -> Option<StyleKey> {
    let s = |k: &str| j.get(k).and_then(Json::as_str).map(String::from);
    Some(StyleKey {
        make: s("make")?,
        model: s("model")?,
        style: s("style")?,
        base: s("base"),
        adjust_hash: s("adjustHash"),
        active_d_lighting: s("activeDLighting"),
        high_iso_nr: s("highIsoNr"),
        firmware_major: j.get("firmwareMajor").and_then(Json::as_f64).map(|v| v as u32),
    })
}

fn scan(a: &Args, run: &mut Run) -> Result<(), String> {
    let mut files = Vec::new();
    for root in &a.inputs {
        walk(root, &mut files);
    }
    let (mut raws, mut jpegs) = (Vec::new(), Vec::new());
    for p in files {
        if is_raw(&p) {
            let meta = read_prefix(&p, 1 << 20).ok().map(|b| read_exif_tiff(&b)).unwrap_or_default();
            raws.push(FileMeta { path: p, model: meta.model, date_time_original: meta.date_time_original, sub_sec: meta.sub_sec_original });
        } else if is_jpeg(&p) {
            let h = read_prefix(&p, 1 << 20).ok().and_then(|b| read_header(&b));
            let e = h.map(|h| h.exif).unwrap_or_default();
            jpegs.push(FileMeta { path: p, model: e.model, date_time_original: e.date_time_original, sub_sec: e.sub_sec_original });
        }
    }
    let (pairs, unpaired) = pair_files(&raws, &jpegs);
    run.journal(&format!("scan: {} RAW, {} JPEG, {} pairs, {} RAW without a JPEG", raws.len(), jpegs.len(), pairs.len(), unpaired.len()));
    let mut rows = Vec::new();
    let mut rejections: BTreeMap<String, usize> = BTreeMap::new();
    for (k, p) in pairs.iter().enumerate() {
        if k % 200 == 0 && run.stop_requested() {
            return Err("stopped (STOP file); run again to carry on".into());
        }
        let head = match read_prefix(&p.jpeg, 4 << 20) {
            Ok(b) => b,
            Err(e) => {
                run.error(&p.jpeg, format!("unreadable: {e}"));
                continue;
            }
        };
        let Some(h) = read_header(&head) else {
            run.error(&p.jpeg, "not a readable JPEG header".into());
            continue;
        };
        let facts = RefFacts { has_maker_note: h.exif.maker_note.is_some(), software: h.exif.software.clone(), width: h.width, height: h.height };
        let verdict = camera_original(&facts, raw_preview_size(&p.raw));
        let key = style_key(&h.exif);
        let (space, evidence) = colour_space(&h);
        let size = fs::metadata(&p.raw).map(|m| m.len()).unwrap_or(0);
        let id = fnv1a_hex(format!("{}|{}|{size}", p.raw.to_string_lossy().to_lowercase(), p.jpeg.to_string_lossy().to_lowercase()).as_bytes());
        let reason = match (&verdict, &key) {
            (Err(r), _) => Some(r.key()),
            (Ok(()), None) => Some("no-make-or-model".into()),
            _ => None,
        };
        if let Some(r) = &reason {
            *rejections.entry(r.clone()).or_default() += 1;
        }
        let ev = match (h.exif.f_number, h.exif.exposure_time, h.exif.iso) {
            (Some(f), Some(t), Some(i)) => ev100(f, t, i),
            _ => None,
        };
        rows.push(Json::obj(vec![
            ("id", Json::Str(id)),
            ("raw", Json::Str(p.raw.to_string_lossy().into_owned())),
            ("jpeg", Json::Str(p.jpeg.to_string_lossy().into_owned())),
            ("pairedBy", Json::Str(if p.by == PairedBy::SameFolder { "same-folder" } else { "capture-time" }.into())),
            ("key", key.as_ref().map(key_json).unwrap_or(Json::Null)),
            ("iso", h.exif.iso.map(|v| Json::Num(v as f64)).unwrap_or(Json::Null)),
            ("ev", ev.map(|v| Json::Num(v as f64)).unwrap_or(Json::Null)),
            ("adobeRgb", Json::Bool(space == kestrel_raw::reference_jpeg::RefColourSpace::AdobeRgb)),
            ("colourEvidence", Json::Str(format!("{evidence:?}"))),
            ("orientation", Json::Num(h.exif.orientation.unwrap_or(1) as f64)),
            ("rejected", reason.map(Json::Str).unwrap_or(Json::Null)),
        ]));
    }
    let accepted = rows.iter().filter(|r| matches!(r.get("rejected"), Some(Json::Null))).count();
    write_atomic(&run.out.join("scan.json"), Json::Arr(rows).to_text().as_bytes()).map_err(|e| e.to_string())?;
    run.journal(&format!("scan: {accepted} camera-original pairs, {} left out", pairs.len() - accepted.min(pairs.len())));
    for (r, n) in &rejections {
        run.journal(&format!("scan: left out {n} ({r})"));
    }
    Ok(())
}

fn load_scan(out: &Path) -> Result<Vec<Json>, String> {
    let text = fs::read_to_string(out.join("scan.json")).map_err(|_| "no scan yet: run `scan` first".to_string())?;
    Ok(Json::parse(&text)?.as_arr().map(|a| a.to_vec()).unwrap_or_default())
}

/// Accepted pairs grouped by style key id (filtered by `--key`).
fn groups(rows: &[Json], filter: &Option<String>) -> BTreeMap<String, (StyleKey, Vec<Json>)> {
    let mut g: BTreeMap<String, (StyleKey, Vec<Json>)> = BTreeMap::new();
    for r in rows {
        if !matches!(r.get("rejected"), Some(Json::Null)) {
            continue;
        }
        let Some(k) = r.get("key").and_then(key_from_json) else { continue };
        let id = k.id();
        if filter.as_ref().is_some_and(|f| !id.contains(f.as_str())) {
            continue;
        }
        g.entry(id).or_insert_with(|| (k, Vec::new())).1.push(r.clone());
    }
    g
}

// ---------------------------------------------------------------- sample

fn planes_from_linear(w: usize, h: usize, rgb: impl Iterator<Item = [f32; 3]>) -> Rgb3 {
    let (mut r, mut g, mut b) = (Vec::with_capacity(w * h), Vec::with_capacity(w * h), Vec::with_capacity(w * h));
    for p in rgb {
        r.push(p[0]);
        g.push(p[1]);
        b.push(p[2]);
    }
    Rgb3 { r: Plane::new(w, h, r), g: Plane::new(w, h, g), b: Plane::new(w, h, b) }
}

/// Area-average resample to exactly (w, h).
fn resample(p: &Plane, w: usize, h: usize) -> Plane {
    let (sx, sy) = (p.w as f64 / w as f64, p.h as f64 / h as f64);
    let mut v = vec![0f32; w * h];
    for y in 0..h {
        let (y0, y1) = ((y as f64 * sy) as usize, (((y + 1) as f64 * sy).ceil() as usize).min(p.h).max((y as f64 * sy) as usize + 1));
        for x in 0..w {
            let (x0, x1) = ((x as f64 * sx) as usize, (((x + 1) as f64 * sx).ceil() as usize).min(p.w).max((x as f64 * sx) as usize + 1));
            let mut s = 0f64;
            for yy in y0..y1 {
                for xx in x0..x1 {
                    s += p.at(xx, yy) as f64;
                }
            }
            v[y * w + x] = (s / ((y1 - y0) * (x1 - x0)) as f64) as f32;
        }
    }
    Plane::new(w, h, v)
}

fn resample3(p: &Rgb3, w: usize, h: usize) -> Rgb3 {
    Rgb3 { r: resample(&p.r, w, h), g: resample(&p.g, w, h), b: resample(&p.b, w, h) }
}

fn crop(p: &Plane, x0: usize, y0: usize, s: usize) -> Plane {
    let mut v = Vec::with_capacity(s * s);
    for y in y0..y0 + s {
        v.extend_from_slice(&p.v[y * p.w + x0..y * p.w + x0 + s]);
    }
    Plane::new(s, s, v)
}

/// Map the develop crop onto the JPEG's tones per channel (median JPEG value per develop level bin), so detail and
/// noise are compared in the same tonal domain.
fn tone_match(dev: &Plane, jpeg: &Plane) -> Plane {
    let enc = |v: f32| linear_to_srgb(v as f64) as f32;
    let (d, j): (Vec<f32>, Vec<f32>) = (dev.v.iter().map(|v| enc(*v)).collect(), jpeg.v.iter().map(|v| enc(*v)).collect());
    const BINS: usize = 64;
    let mut bins: Vec<Vec<f32>> = vec![Vec::new(); BINS];
    for (a, b) in d.iter().zip(&j) {
        bins[((a.clamp(0.0, 0.9999)) * BINS as f32) as usize].push(*b);
    }
    let mut lut = vec![f32::NAN; BINS];
    for (i, b) in bins.iter_mut().enumerate() {
        if b.len() >= 20 {
            b.sort_by(|x, y| x.total_cmp(y));
            lut[i] = b[b.len() / 2];
        }
    }
    let mut last = f32::NAN;
    for v in lut.iter_mut() {
        if v.is_nan() {
            *v = last;
        } else {
            last = *v;
        }
    }
    let first = lut.iter().copied().find(|v| !v.is_nan()).unwrap_or(0.0);
    for v in lut.iter_mut() {
        if v.is_nan() {
            *v = first;
        }
    }
    let map = |a: f32| {
        let t = a.clamp(0.0, 0.9999) * BINS as f32 - 0.5;
        let i = (t.floor().max(0.0) as usize).min(BINS - 2);
        let f = (t - i as f32).clamp(0.0, 1.0);
        lut[i] * (1.0 - f) + lut[i + 1] * f
    };
    Plane::new(dev.w, dev.h, d.iter().map(|a| map(*a)).collect())
}

fn sample_pair(row: &Json) -> Result<PairSamples, String> {
    let raw_path = PathBuf::from(row.get("raw").and_then(Json::as_str).ok_or("scan row without raw")?);
    let jpeg_path = PathBuf::from(row.get("jpeg").and_then(Json::as_str).ok_or("scan row without jpeg")?);
    let id = row.get("id").and_then(Json::as_str).ok_or("scan row without id")?.to_string();
    let iso = row.get("iso").and_then(Json::as_f64).unwrap_or(0.0) as u32;
    let adobe = matches!(row.get("adobeRgb"), Some(Json::Bool(true)));
    let orientation = row.get("orientation").and_then(Json::as_f64).unwrap_or(1.0) as u16;

    let raw_bytes = fs::read(&raw_path).map_err(|e| format!("RAW unreadable: {e}"))?;
    let developed: ImageBuffer<Rgb<u16>, Vec<u16>> = kestrel_raw::develop_rgb16(&raw_bytes)?;
    drop(raw_bytes);
    let jpeg_bytes = fs::read(&jpeg_path).map_err(|e| format!("JPEG unreadable: {e}"))?;
    let jpeg: RgbImage = image::load_from_memory_with_format(&jpeg_bytes, image::ImageFormat::Jpeg)
        .map_err(|e| format!("JPEG undecodable: {e}"))?
        .to_rgb8();
    let jpeg = kestrel_raw::apply_orientation(jpeg, orientation);
    let space = if adobe { kestrel_raw::reference_jpeg::RefColourSpace::AdobeRgb } else { kestrel_raw::reference_jpeg::RefColourSpace::Srgb };
    let jl = linear_from_rgb8(&jpeg, space);
    let (jw, jh) = (jl.width, jl.height);
    let jfull = planes_from_linear(jw, jh, jl.rgb.into_iter());
    let lut: Vec<f32> = (0..65536).map(|v| srgb_to_linear(v as f64 / 65535.0) as f32).collect();
    let (dw, dh) = (developed.width() as usize, developed.height() as usize);
    let dfull = planes_from_linear(dw, dh, developed.pixels().map(|p| [lut[p[0] as usize], lut[p[1] as usize], lut[p[2] as usize]]));
    drop(developed);
    if ((dw as f64 / dh as f64) - (jw as f64 / jh as f64)).abs() > 0.03 {
        return Err("the develop and the JPEG have different shapes".into());
    }
    let f = (jw.max(jh) as f64 / WORK_LONG as f64).max(1.0);
    let (ww, wh) = ((jw as f64 / f).round() as usize, (jh as f64 / f).round() as usize);
    let (jw3, dw3) = (resample3(&jfull, ww, wh), resample3(&dfull, ww, wh));
    let shift = measure_shift(&jw3.luminance(), &dw3.luminance()).ok_or("the develop and the JPEG do not line up (not the same picture?)")?;
    let samples = extract(&jw3, &dw3, &shift, SAMPLES_PER_PAIR);
    if samples.len() < 200 {
        return Err("too few usable samples".into());
    }
    let clipped = samples.iter().filter(|s| s.jpeg.iter().any(|v| is_clipped(*v))).count() as f32 / samples.len() as f32;
    // Detail and noise: full-resolution centre crop, only when both are the same size.
    let detail = if dw == jw && dh == jh && jw > DETAIL_CROP + 64 && jh > DETAIL_CROP + 64 {
        let (sx, sy) = ((shift.dx as f64 * f).round() as i64, (shift.dy as f64 * f).round() as i64);
        let (jx, jy) = ((jw - DETAIL_CROP) / 2, (jh - DETAIL_CROP) / 2);
        let (dx, dy) = ((jx as i64 + sx) as usize, (jy as i64 + sy) as usize);
        let jc = Rgb3 { r: crop(&jfull.r, jx, jy, DETAIL_CROP), g: crop(&jfull.g, jx, jy, DETAIL_CROP), b: crop(&jfull.b, jx, jy, DETAIL_CROP) };
        let dc = Rgb3 { r: crop(&dfull.r, dx, dy, DETAIL_CROP), g: crop(&dfull.g, dx, dy, DETAIL_CROP), b: crop(&dfull.b, dx, dy, DETAIL_CROP) };
        let enc = |p: &Plane| Plane::new(p.w, p.h, p.v.iter().map(|v| linear_to_srgb(*v as f64) as f32).collect());
        let jenc = Rgb3 { r: enc(&jc.r), g: enc(&jc.g), b: enc(&jc.b) };
        let dmatched = Rgb3 { r: tone_match(&dc.r, &jc.r), g: tone_match(&dc.g, &jc.g), b: tone_match(&dc.b, &jc.b) };
        measure_detail(&jenc, &dmatched)
    } else {
        None
    };
    Ok(PairSamples {
        id,
        iso,
        ev: row.get("ev").and_then(Json::as_f64).map(|v| v as f32),
        scene: scene_key(&samples),
        clipped,
        samples,
        detail,
    })
}

fn sample(a: &Args, run: &mut Run) -> Result<(), String> {
    let rows = load_scan(&run.out)?;
    let cache = Cache::new(&run.out);
    for (key_id, (_, members)) in groups(&rows, &a.key) {
        let infos: Vec<PairInfo> = members
            .iter()
            .map(|r| PairInfo {
                id: r.get("id").and_then(Json::as_str).unwrap_or_default().to_string(),
                iso: r.get("iso").and_then(Json::as_f64).unwrap_or(0.0) as u32,
                ev: r.get("ev").and_then(Json::as_f64).map(|v| v as f32),
                // The scene is only known after sampling; stratify by ISO and exposure first.
                scene: 1,
            })
            .collect();
        let chosen = stratify(&infos, a.budget);
        let by_id: BTreeMap<&str, &Json> = members.iter().map(|r| (r.get("id").and_then(Json::as_str).unwrap_or_default(), r)).collect();
        let mut failures = Vec::new();
        let (computed, skipped, errors) = sample_missing(
            &cache,
            &chosen,
            |id| {
                let row = by_id.get(id).ok_or("unknown pair")?;
                let r = sample_pair(row);
                if let Err(e) = &r {
                    failures.push((row.get("raw").and_then(Json::as_str).unwrap_or_default().to_string(), e.clone()));
                }
                r
            },
            || run.stop_requested(),
        );
        let failed = failures.len();
        run.errors.extend(failures);
        // Cache write failures carry no path (only the opaque pair id).
        run.errors.extend(errors.into_iter().filter(|(_, e)| e.starts_with("cache write")).map(|(id, e)| (format!("pair {id}"), e)));
        run.journal(&format!("sample [{key_id}]: {computed} sampled, {skipped} already cached, {failed} failed"));
        if run.stop_requested() {
            return Err("stopped (STOP file); run again to carry on".into());
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- style ("Learn my style from my library")

/// Long edge the develop is shrunk to before the crop search and sampling.
const STYLE_DEVELOP_LONG: u32 = 1024;
/// Long edge the final is shrunk to.
const STYLE_FINAL_LONG: u32 = 768;

fn to_rgb8(img: &RgbImage) -> Rgb8 {
    Rgb8 { w: img.width() as usize, h: img.height() as usize, data: img.as_raw().clone() }
}

fn shrink(img: RgbImage, long: u32) -> RgbImage {
    let (w, h) = (img.width(), img.height());
    if w.max(h) <= long {
        return img;
    }
    let f = long as f64 / w.max(h) as f64;
    image::imageops::thumbnail(&img, ((w as f64 * f).round() as u32).max(1), ((h as f64 * f).round() as u32).max(1))
}

/// One style pair: neutral develop and the final, shrunk, aligned (crop found), sampled.
fn style_pair(raw: &Path, jpeg: &Path, meta: StylePairMeta, adobe: bool, orientation: u16) -> Result<Json, String> {
    let raw_bytes = fs::read(raw).map_err(|e| format!("RAW unreadable: {e}"))?;
    let developed: ImageBuffer<Rgb<u16>, Vec<u16>> = kestrel_raw::develop_rgb16(&raw_bytes)?;
    drop(raw_bytes);
    // The develop is display-encoded sRGB, as the editor shows it with a neutral recipe.
    let dev8: RgbImage = ImageBuffer::from_fn(developed.width(), developed.height(), |x, y| {
        let p = developed.get_pixel(x, y);
        Rgb([(p[0] as u32 * 255 / 65535) as u8, (p[1] as u32 * 255 / 65535) as u8, (p[2] as u32 * 255 / 65535) as u8])
    });
    drop(developed);
    let dev8 = shrink(dev8, STYLE_DEVELOP_LONG);
    let jpeg_bytes = fs::read(jpeg).map_err(|e| format!("JPEG unreadable: {e}"))?;
    let fin: RgbImage = image::load_from_memory_with_format(&jpeg_bytes, image::ImageFormat::Jpeg)
        .map_err(|e| format!("JPEG undecodable: {e}"))?
        .to_rgb8();
    let fin = kestrel_raw::apply_orientation(fin, orientation);
    let fin = shrink(fin, STYLE_FINAL_LONG);
    let fin = if adobe {
        let lin = linear_from_rgb8(&fin, kestrel_raw::reference_jpeg::RefColourSpace::AdobeRgb);
        let enc = |v: f32| (linear_to_srgb(v.clamp(0.0, 1.0) as f64) * 255.0).round() as u8;
        ImageBuffer::from_fn(lin.width as u32, lin.height as u32, |x, y| {
            let p = lin.rgb[y as usize * lin.width + x as usize];
            Rgb([enc(p[0]), enc(p[1]), enc(p[2])])
        })
    } else {
        fin
    };
    let (d, f) = (to_rgb8(&dev8), to_rgb8(&fin));
    let m = find_crop(&d, &f);
    let g = sample_grid(&d, &f, &m);
    Ok(pair_json(&meta, &m, &g))
}

fn style(a: &Args, run: &mut Run) -> Result<(), String> {
    let mut files = Vec::new();
    for root in &a.inputs {
        walk(root, &mut files);
    }
    let (mut raws, mut jpegs) = (Vec::new(), Vec::new());
    let mut raw_exif = BTreeMap::new();
    for p in files {
        if is_raw(&p) {
            let meta = read_prefix(&p, 1 << 20).ok().map(|b| read_exif_tiff(&b)).unwrap_or_default();
            raws.push(FileMeta { path: p.clone(), model: meta.model.clone(), date_time_original: meta.date_time_original.clone(), sub_sec: meta.sub_sec_original.clone() });
            raw_exif.insert(p, meta);
        } else if is_jpeg(&p) {
            let h = read_prefix(&p, 1 << 20).ok().and_then(|b| read_header(&b));
            let e = h.map(|h| h.exif).unwrap_or_default();
            jpegs.push(FileMeta { path: p, model: e.model, date_time_original: e.date_time_original, sub_sec: e.sub_sec_original });
        }
    }
    let (pairs, unpaired) = pair_files(&raws, &jpegs);
    run.journal(&format!("style scan: {} RAW, {} JPEG, {} pairs, {} RAW without a JPEG", raws.len(), jpegs.len(), pairs.len(), unpaired.len()));
    let cache_dir = run.out.join("style-cache");
    fs::create_dir_all(&cache_dir).map_err(|e| e.to_string())?;
    let mut left_out: BTreeMap<String, usize> = BTreeMap::new();
    let (mut sampled, mut cached, mut failed) = (0usize, 0usize, 0usize);
    let mut stopped = false;
    for p in pairs.iter().take(a.budget) {
        if run.stop_requested() {
            stopped = true;
            break;
        }
        let Some(h) = read_prefix(&p.jpeg, 4 << 20).ok().and_then(|b| read_header(&b)) else {
            run.error(&p.jpeg, "not a readable JPEG header".into());
            failed += 1;
            continue;
        };
        let editor = match style_source(h.exif.software.as_deref(), h.exif.maker_note.is_some()) {
            Ok(e) => e,
            Err(r) => {
                *left_out.entry(r.key().into()).or_default() += 1;
                continue;
            }
        };
        let size = fs::metadata(&p.raw).map(|m| m.len()).unwrap_or(0);
        let id = fnv1a_hex(format!("style|{}|{}|{size}", p.raw.to_string_lossy().to_lowercase(), p.jpeg.to_string_lossy().to_lowercase()).as_bytes());
        let entry = cache_dir.join(format!("{id}.json"));
        if fs::read_to_string(&entry).ok().and_then(|t| Json::parse(&t).ok()).is_some() {
            cached += 1;
            continue;
        }
        let rexif = raw_exif.get(&p.raw).cloned().unwrap_or_default();
        let meta = StylePairMeta {
            id: id.clone(),
            make: rexif.make.clone().or(h.exif.make.clone()).unwrap_or_default(),
            model: rexif.model.clone().or(h.exif.model.clone()).unwrap_or_default(),
            iso: rexif.iso.or(h.exif.iso),
            editor,
            same_folder: p.by == PairedBy::SameFolder,
        };
        let (space, _) = colour_space(&h);
        let adobe = space == kestrel_raw::reference_jpeg::RefColourSpace::AdobeRgb;
        match style_pair(&p.raw, &p.jpeg, meta, adobe, h.exif.orientation.unwrap_or(1)) {
            Ok(j) => {
                if j.get("alignment").and_then(Json::as_f64).unwrap_or(0.0) < 0.5 {
                    *left_out.entry("not-aligned".into()).or_default() += 1;
                }
                write_atomic(&entry, j.to_text().as_bytes()).map_err(|e| format!("cache write: {e}"))?;
                sampled += 1;
            }
            Err(e) => {
                run.error(&p.raw, e);
                failed += 1;
            }
        }
    }
    // Everything sampled so far (this run and earlier ones), in a stable order.
    let mut all = Vec::new();
    if let Ok(dir) = fs::read_dir(&cache_dir) {
        let mut names: Vec<PathBuf> = dir.flatten().map(|e| e.path()).filter(|p| p.extension().map(|x| x == "json").unwrap_or(false)).collect();
        names.sort();
        for n in names {
            if let Some(j) = fs::read_to_string(&n).ok().and_then(|t| Json::parse(&t).ok()) {
                all.push(j);
            }
        }
    }
    let file = Json::obj(vec![("schema", Json::Str("kestrel-style-samples/1".into())), ("pairs", Json::Arr(all.clone()))]);
    write_atomic(&run.out.join("style-samples.json"), file.to_text().as_bytes()).map_err(|e| e.to_string())?;
    let receipt = Json::obj(vec![
        ("schema", Json::Str("kestrel-style-receipt/1".into())),
        ("stage", Json::Str(if stopped { "stopped" } else { "done" }.into())),
        ("pairsFound", Json::Num(pairs.len() as f64)),
        ("rawWithoutJpeg", Json::Num(unpaired.len() as f64)),
        ("sampledThisRun", Json::Num(sampled as f64)),
        ("alreadySampled", Json::Num(cached as f64)),
        ("pairsInFile", Json::Num(all.len() as f64)),
        ("failed", Json::Num(failed as f64)),
        ("leftOut", Json::Obj(left_out.iter().map(|(k, v)| (k.clone(), Json::Num(*v as f64))).collect())),
        (
            "errors",
            Json::Arr(run.errors.iter().map(|(p, e)| Json::obj(vec![("path", Json::Str(p.clone())), ("error", Json::Str(e.clone()))])).collect()),
        ),
    ]);
    write_atomic(&run.out.join("style-receipt.json"), receipt.to_text().as_bytes()).map_err(|e| e.to_string())?;
    run.journal(&format!("style: {sampled} sampled, {cached} already sampled, {failed} failed, {} in style-samples.json", all.len()));
    for (r, n) in &left_out {
        run.journal(&format!("style: left out {n} ({r})"));
    }
    if stopped {
        return Err("stopped (STOP file); run again to carry on".into());
    }
    Ok(())
}

// ---------------------------------------------------------------- fit / validate

fn cached_for(cache: &Cache, members: &[Json]) -> Vec<PairSamples> {
    members.iter().filter_map(|r| r.get("id").and_then(Json::as_str)).filter_map(|id| cache.get(id)).collect()
}

fn fit(a: &Args, run: &mut Run) -> Result<Vec<Json>, String> {
    let rows = load_scan(&run.out)?;
    let cache = Cache::new(&run.out);
    let mut summary = Vec::new();
    for (key_id, (key, members)) in groups(&rows, &a.key) {
        let pairs = cached_for(&cache, &members);
        if pairs.len() < a.min_pairs {
            run.journal(&format!("fit [{key_id}]: {} sampled pairs, needs {}; not fitted", pairs.len(), a.min_pairs));
            continue;
        }
        let Some(look) = fit_look(&pairs) else {
            run.journal(&format!("fit [{key_id}]: the fit did not converge; not fitted"));
            continue;
        };
        let dn: Vec<(u32, _)> = pairs.iter().filter_map(|p| p.detail.map(|d| (p.iso, d))).collect();
        let detail = fit_detail_noise(&dn);
        let profile = CameraProfile::from_fit(&key, members.len(), &look, detail);
        let path = run.out.join("profiles").join(format!("{}.json", key.file_stem()));
        write_atomic(&path, profile.to_text().as_bytes()).map_err(|e| e.to_string())?;
        run.journal(&format!(
            "fit [{key_id}]: {} pairs, tone RMS {:.2} levels, mid-tone slope {:.1} levels/stop, held-out ΔE00 {:.2} (sectors {})",
            pairs.len(),
            look.tone_rms_levels,
            look.mid_slope_levels_per_stop,
            look.held_out_de00,
            if look.sectors.is_some() { "kept" } else { "not kept" }
        ));
        summary.push(Json::obj(vec![
            ("key", Json::Str(key_id)),
            ("pairsAvailable", Json::Str(pair_bucket(members.len()).into())),
            ("pairsFitted", Json::Num(pairs.len() as f64)),
            ("toneRmsLevels", Json::Num(look.tone_rms_levels)),
            ("midSlopeLevelsPerStop", Json::Num(look.mid_slope_levels_per_stop)),
            ("heldOutDeltaE00", Json::Num(look.held_out_de00)),
            ("heldOutDeltaE00WithSectors", Json::Num(look.held_out_de00_sectors)),
            ("hueSectorsKept", Json::Bool(look.sectors.is_some())),
            ("detailAndNoiseFitted", Json::Bool(detail.is_some())),
            ("medianExposureOffsetStops", Json::Num(kestrel_raw::camera_profile::robust::median(&look.offsets).unwrap_or(0.0))),
        ]));
    }
    Ok(summary)
}

/// Re-read every profile strictly and measure it against its cached pairs.
fn validate(a: &Args, run: &mut Run) -> Result<Vec<Json>, String> {
    let rows = load_scan(&run.out)?;
    let cache = Cache::new(&run.out);
    let mut out = Vec::new();
    for (key_id, (key, members)) in groups(&rows, &a.key) {
        let path = run.out.join("profiles").join(format!("{}.json", key.file_stem()));
        let Ok(text) = fs::read_to_string(&path) else { continue };
        let profile = match CameraProfile::parse(&text) {
            Ok(p) => p,
            Err(e) => {
                run.error(&path, format!("profile refused: {e}"));
                continue;
            }
        };
        let curves = [profile.curve(0), profile.curve(1), profile.curve(2)];
        let pairs = cached_for(&cache, &members);
        let (mut se, mut sw, mut de, mut dn) = (0.0, 0.0, 0.0, 0.0);
        for p in &pairs {
            // Each pair's own exposure offset: the median over its mid-tones, as in the fit.
            let mut offs = Vec::new();
            for s in &p.samples {
                let z = kestrel_raw::camera_profile::fit_colour::mul(&profile.matrix, s.dev.map(|v| v as f64));
                let y = linear_to_srgb(s.jpeg[1] as f64);
                if (0.15..=0.85).contains(&y) && z[1] > 1e-5 {
                    offs.push(curves[1].inverse(y) - z[1].log2());
                }
            }
            let e = kestrel_raw::camera_profile::robust::median(&offs).unwrap_or(0.0);
            for s in &p.samples {
                if s.jpeg.iter().any(|v| is_clipped(*v)) {
                    continue;
                }
                let z = kestrel_raw::camera_profile::fit_colour::mul(&profile.matrix, s.dev.map(|v| v as f64));
                let pred = [0, 1, 2].map(|c| curves[c].eval(z[c].max(1e-6).log2() + e));
                let act = s.jpeg.map(|v| linear_to_srgb(v as f64));
                for c in 0..3 {
                    se += ((pred[c] - act[c]) * 255.0).powi(2);
                    sw += 1.0;
                }
                let mut pl = lab(pred.map(|v| srgb_to_linear(v.max(0.0))));
                if let Some(sec) = &profile.sectors {
                    pl = sec.apply(pl);
                }
                de += delta_e00(pl, lab(s.jpeg.map(|v| v as f64)));
                dn += 1.0;
            }
        }
        let rms = if sw > 0.0 { (se / sw).sqrt() } else { f64::NAN };
        let mean_de = if dn > 0.0 { de / dn } else { f64::NAN };
        run.journal(&format!("validate [{key_id}]: {} pairs, RMS {rms:.2} levels, mean ΔE00 {mean_de:.2}", pairs.len()));
        out.push(Json::obj(vec![
            ("key", Json::Str(key_id)),
            ("pairs", Json::Num(pairs.len() as f64)),
            ("rmsLevels", Json::Num(rms)),
            ("meanDeltaE00", Json::Num(mean_de)),
        ]));
    }
    Ok(out)
}

fn write_receipt(run: &Run, stage: &str, fits: &[Json], validation: &[Json]) {
    let rows = load_scan(&run.out).unwrap_or_default();
    let mut rejections: BTreeMap<String, usize> = BTreeMap::new();
    for r in &rows {
        if let Some(reason) = r.get("rejected").and_then(Json::as_str) {
            *rejections.entry(reason.to_string()).or_default() += 1;
        }
    }
    let cached = Cache::new(&run.out).all().len();
    let receipt = Json::obj(vec![
        ("schema", Json::Str("inflight-camera-profile-receipt/1".into())),
        ("stage", Json::Str(stage.into())),
        ("pairsFound", Json::Num(rows.len() as f64)),
        ("pairsCameraOriginal", Json::Num(rows.iter().filter(|r| matches!(r.get("rejected"), Some(Json::Null))).count() as f64)),
        ("pairsSampled", Json::Num(cached as f64)),
        ("leftOut", Json::Obj(rejections.into_iter().map(|(k, v)| (k, Json::Num(v as f64))).collect())),
        ("fits", Json::Arr(fits.to_vec())),
        ("validation", Json::Arr(validation.to_vec())),
        (
            "errors",
            Json::Arr(run.errors.iter().map(|(p, e)| Json::obj(vec![("path", Json::Str(p.clone())), ("error", Json::Str(e.clone()))])).collect()),
        ),
    ]);
    let _ = write_atomic(&run.out.join("receipt.json"), receipt.to_text().as_bytes());
}

fn report(run: &Run) {
    match fs::read_to_string(run.out.join("receipt.json")).ok().and_then(|t| Json::parse(&t).ok()) {
        Some(r) => {
            let n = |k: &str| r.get(k).and_then(Json::as_f64).unwrap_or(0.0);
            println!("Pairs found: {}  camera-original: {}  sampled: {}", n("pairsFound"), n("pairsCameraOriginal"), n("pairsSampled"));
            if let Some(Json::Obj(left)) = r.get("leftOut") {
                for (k, v) in left {
                    println!("  left out ({k}): {}", v.as_f64().unwrap_or(0.0));
                }
            }
            for f in r.get("fits").and_then(Json::as_arr).unwrap_or(&[]) {
                println!(
                    "{}: {} pairs fitted, tone RMS {:.2} levels, mid-tone {:.1} levels/stop, held-out ΔE00 {:.2}",
                    f.get("key").and_then(Json::as_str).unwrap_or("?"),
                    f.get("pairsFitted").and_then(Json::as_f64).unwrap_or(0.0),
                    f.get("toneRmsLevels").and_then(Json::as_f64).unwrap_or(f64::NAN),
                    f.get("midSlopeLevelsPerStop").and_then(Json::as_f64).unwrap_or(f64::NAN),
                    f.get("heldOutDeltaE00").and_then(Json::as_f64).unwrap_or(f64::NAN),
                );
            }
            let errors = r.get("errors").and_then(Json::as_arr).map(|e| e.len()).unwrap_or(0);
            println!("Errors: {errors} (listed in receipt.json)");
        }
        None => println!("No receipt yet."),
    }
}

fn status(run: &Run) {
    let journal = fs::read_to_string(run.out.join("journal.log")).unwrap_or_default();
    for line in journal.lines().rev().take(12).collect::<Vec<_>>().into_iter().rev() {
        println!("{line}");
    }
    let profiles = fs::read_dir(run.out.join("profiles")).map(|d| d.count()).unwrap_or(0);
    println!("Sampled pairs cached: {}  profiles: {profiles}  stop requested: {}", Cache::new(&run.out).all().len(), run.stop_requested());
}

fn main() {
    let a = parse_args();
    below_normal_priority();
    if a.inputs.is_empty() && ["scan", "all", "style"].contains(&a.cmd.as_str()) {
        eprintln!("give at least one --in folder of photos");
        std::process::exit(2);
    }
    if let Err(r) = check_output(&a.out, &a.inputs) {
        eprintln!("refused: {}", r.reason);
        std::process::exit(3);
    }
    if let Err(e) = fs::create_dir_all(&a.out) {
        eprintln!("cannot create the output folder: {e}");
        std::process::exit(1);
    }
    let mut run = Run { out: a.out.clone(), errors: Vec::new() };
    // Starting a run is the request to go again: clear a stop left by an earlier run (`status` only looks).
    if a.cmd != "status" {
        match StopFile::new(&a.out).clear() {
            Ok(true) => run.journal("start: removed the STOP file left by the previous run"),
            Ok(false) => {}
            Err(e) => {
                eprintln!("cannot remove {}: {e}", StopFile::new(&a.out).path.display());
                std::process::exit(1);
            }
        }
    }
    let result: Result<(), String> = (|| {
        match a.cmd.as_str() {
            "scan" => {
                scan(&a, &mut run)?;
                write_receipt(&run, "scan", &[], &[]);
            }
            "sample" => {
                sample(&a, &mut run)?;
                write_receipt(&run, "sample", &[], &[]);
            }
            "fit" => {
                let f = fit(&a, &mut run)?;
                write_receipt(&run, "fit", &f, &[]);
            }
            "validate" => {
                let v = validate(&a, &mut run)?;
                write_receipt(&run, "validate", &[], &v);
            }
            "style" => style(&a, &mut run)?,
            "report" => report(&run),
            "status" => status(&run),
            "all" => {
                if !(a.resume && run.out.join("scan.json").exists()) {
                    scan(&a, &mut run)?;
                }
                sample(&a, &mut run)?;
                let f = fit(&a, &mut run)?;
                let v = validate(&a, &mut run)?;
                write_receipt(&run, "all", &f, &v);
                report(&run);
            }
            _ => usage(),
        }
        Ok(())
    })();
    if let Err(e) = result {
        write_receipt(&run, "stopped", &[], &[]);
        eprintln!("{e}");
        std::process::exit(1);
    }
}

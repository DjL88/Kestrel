//! The half-size As shot develop (`kestrel_raw::develop_rgb16_half`) against the full one: speed, memory, and how close
//! the half develop is to the full develop shrunk by half (2 x 2 box average).
//!
//!   cargo run --release --example half_develop_report -- time <full|half> <file.raw>
//!   cargo run --release --example half_develop_report -- compare <file.raw>...
//!
//! `time` develops once and prints the wall time and this process's peak memory (Windows: peak committed bytes; run
//! each develop in its own process so the peaks don't mix). `compare` prints, per file: colour difference (CIE ΔE76,
//! per pixel and on 8 x 8 block means, mean and 95th percentile), and detail ratios half / shrunk full on luminance
//! (the finest band, luminance minus its sigma-1 blur, RMS over the most detailed tenth of 32 x 32 blocks, and over the
//! quietest fifth: noise). Files are only read; nothing is written.

use image::{ImageBuffer, Rgb};

type Img16 = ImageBuffer<Rgb<u16>, Vec<u16>>;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("time") if args.len() == 4 => time(&args[2], &args[3]),
        Some("compare") if args.len() >= 3 => for file in &args[2..] { compare(file) },
        Some("looks") if args.len() >= 3 => for file in &args[2..] { looks(file) },
        Some("stages") if args.len() == 4 => stages(&args[2], &args[3]),
        _ => { eprintln!("usage: half_develop_report time <full|half> <raw> | compare <raw>..."); std::process::exit(2); }
    }
}

fn time(mode: &str, file: &str) {
    let bytes = std::fs::read(file).expect("read");
    let t = std::time::Instant::now();
    let picture = if mode == "half" { kestrel_raw::develop_rgb16_half(&bytes) } else { kestrel_raw::develop_rgb16(&bytes) }.expect("develop");
    let ms = t.elapsed().as_millis();
    println!("{mode} | {} x {} | {ms} ms | peak {} MB", picture.width(), picture.height(), peak_mb().map(|v| format!("{v:.0}")).unwrap_or("not measured".into()));
}

#[cfg(windows)]
fn peak_mb() -> Option<f64> {
    #[repr(C)]
    #[allow(non_snake_case)]
    struct Counters { cb: u32, PageFaultCount: u32, PeakWorkingSetSize: usize, WorkingSetSize: usize, QuotaPeakPagedPoolUsage: usize,
        QuotaPagedPoolUsage: usize, QuotaPeakNonPagedPoolUsage: usize, QuotaNonPagedPoolUsage: usize, PagefileUsage: usize, PeakPagefileUsage: usize }
    extern "system" {
        fn GetCurrentProcess() -> isize;
        fn K32GetProcessMemoryInfo(process: isize, counters: *mut Counters, cb: u32) -> i32;
    }
    let mut c: Counters = unsafe { std::mem::zeroed() };
    c.cb = std::mem::size_of::<Counters>() as u32;
    let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb) };
    (ok != 0).then(|| c.PeakPagefileUsage as f64 / 1048576.0)
}

#[cfg(not(windows))]
fn peak_mb() -> Option<f64> { None }

/// Where the time goes: decode, lens shading on the sensor, the camera's JPEG, the develop, the look's fit and apply.
fn stages(mode: &str, file: &str) {
    let half = mode == "half";
    let bytes = std::fs::read(file).expect("read");
    let mut t = std::time::Instant::now();
    let mut lap = |what: &str| { println!("  {what}: {} ms (peak {:.0} MB)", t.elapsed().as_millis(), peak_mb().unwrap_or(0.0)); t = std::time::Instant::now(); };
    let (mut raw, _) = kestrel_raw::nikon_he::decode_sensor(&bytes).expect("decode");
    lap("decode");
    let lens = kestrel_raw::correct_sensor(&bytes, &mut raw);
    lap("lens on sensor");
    let preview = kestrel_raw::camera_look::embedded_preview(&bytes);
    lap("camera JPEG");
    let mut display = kestrel_raw::develop_corrected(&raw, &lens, &kestrel_raw::scene_develop::Look::for_camera_look(), half).expect("develop").expect("covered");
    lap("develop");
    let look = preview.as_ref().and_then(|p| kestrel_raw::camera_look::fit(&display, p));
    lap("look fit");
    if let Some(look) = look { look.apply(&mut display); }
    lap("look apply");
}

/// The camera look each size fitted (or none), and the lens corrections used.
fn looks(file: &str) {
    let bytes = std::fs::read(file).expect("read");
    let (mut raw, _) = kestrel_raw::nikon_he::decode_sensor(&bytes).expect("decode");
    let lens = kestrel_raw::correct_sensor(&bytes, &mut raw);
    for half in [false, true] {
        let look = kestrel_raw::develop_as_shot(&bytes, &raw, &lens, half).ok().flatten().and_then(|(_, look)| look);
        println!("{} | {} | lens: {} | look: {}", std::path::Path::new(file).file_name().unwrap().to_string_lossy(), if half { "half" } else { "full" },
            lens.summary(), look.map(|l| format!("{} local {:?} corner {:.3}", l.comment(), l.local_contrast(), l.corner_gain())).unwrap_or("none".into()));
    }
}

fn compare(file: &str) {
    let bytes = std::fs::read(file).expect("read");
    let name = std::path::Path::new(file).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    // KESTREL_HALF_NO_LOOK=1: the develop under the camera's look only (no look fitted), to tell the look's fit apart
    // from the develop.
    let developed = |half: bool| -> Result<Img16, String> {
        if std::env::var_os("KESTREL_HALF_NO_LOOK").is_none() {
            return if half { kestrel_raw::develop_rgb16_half(&bytes) } else { kestrel_raw::develop_rgb16(&bytes) };
        }
        let (mut raw, _) = kestrel_raw::nikon_he::decode_sensor(&bytes)?;
        let lens = kestrel_raw::correct_sensor(&bytes, &mut raw);
        // KESTREL_HALF_REFINE=<chroma>,<luma>,<sharpen>: those strengths instead (for example 0,0,0: no refining at all).
        let mut look = kestrel_raw::scene_develop::Look::for_camera_look();
        if let Some(v) = std::env::var("KESTREL_HALF_REFINE").ok().map(|s| s.split(',').filter_map(|v| v.parse::<f32>().ok()).collect::<Vec<_>>()).filter(|v| v.len() == 3) {
            (look.chroma_denoise, look.luma_denoise, look.sharpen) = (v[0], v[1], v[2]);
        }
        kestrel_raw::develop_corrected(&raw, &lens, &look, half)?.ok_or("not covered".into())
    };
    let (full, half) = match (developed(false), developed(true)) {
        (Ok(f), Ok(h)) => (f, h),
        (f, h) => { println!("{name} | not developed: {:?} {:?}", f.err(), h.err()); return; }
    };
    if half.width() * 2 > full.width() + 1 {
        println!("{name} | half develop fell back to full size ({}x{})", half.width(), half.height());
        return;
    }
    let shrunk = shrink(&full, half.width(), half.height());
    let r = measure(&half, &shrunk);
    // KESTREL_HALF_OUT=<folder>: both pictures as 8-bit PNGs and a ΔE map (white = ΔE 10), for looking (keep out of Git).
    if let Some(out) = std::env::var_os("KESTREL_HALF_OUT") {
        let out = std::path::PathBuf::from(out);
        let eight = |img: &Img16| image::RgbImage::from_fn(img.width(), img.height(), |x, y| image::Rgb(img.get_pixel(x, y).0.map(|v| (v / 257) as u8)));
        eight(&half).save(out.join(format!("{name}-half.png"))).ok();
        eight(&shrunk).save(out.join(format!("{name}-full-shrunk.png"))).ok();
        // A 400 x 300 crop from the centre of each, side by side (half left, full shrunk right).
        let (cx, cy) = (half.width() / 2 - 200, half.height() / 2 - 150);
        image::RgbImage::from_fn(800, 300, |x, y| {
            let src = if x < 400 { &half } else { &shrunk };
            image::Rgb(src.get_pixel(cx + x % 400, cy + y).0.map(|v| (v / 257) as u8))
        }).save(out.join(format!("{name}-crop.png"))).ok();
        let px = |img: &Img16, x: u32, y: u32| img.get_pixel(x, y).0.map(|v| v as f32 / 65535.0);
        image::GrayImage::from_fn(half.width(), half.height(), |x, y| image::Luma([(de(px(&half, x, y), px(&shrunk, x, y)) * 25.5).min(255.0) as u8]))
            .save(out.join(format!("{name}-de.png"))).ok();
    }
    println!("{name} | {}x{} vs {}x{} | ΔE px mean {:.2} p95 {:.2} | ΔE 8x8 mean {:.2} p95 {:.2} | detail {:.2} | noise {:.2} | mean luma diff {:+.4}",
        full.width(), full.height(), half.width(), half.height(), r.de_px.0, r.de_px.1, r.de_block.0, r.de_block.1, r.detail, r.noise, r.luma_bias);
}

/// The full develop shrunk to `w` x `h` by averaging each 2 x 2 block.
pub fn shrink(full: &Img16, w: u32, h: u32) -> Img16 {
    ImageBuffer::from_fn(w, h, |x, y| {
        let at = |dx: u32, dy: u32| full.get_pixel((2 * x + dx).min(full.width() - 1), (2 * y + dy).min(full.height() - 1)).0;
        let (a, b, c, d) = (at(0, 0), at(1, 0), at(0, 1), at(1, 1));
        // Averaged in linear light, as the half-size develop's 2 x 2 blocks are (averaging display values would darken
            // fine texture and noise and read as a tone difference).
            Rgb([0, 1, 2].map(|i| {
                let mean = [a[i], b[i], c[i], d[i]].iter().map(|&v| lin(v as f32 / 65535.0)).sum::<f32>() / 4.0;
                (enc(mean).clamp(0.0, 1.0) * 65535.0 + 0.5) as u16
            }))
    })
}

struct Report { de_px: (f32, f32), de_block: (f32, f32), detail: f32, noise: f32, luma_bias: f32 }

fn lab(p: [f32; 3]) -> [f32; 3] {
    let lin = p.map(|v| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) });
    let x = (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047;
    let y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    let z = (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883;
    let f = |t: f32| if t > 0.008856 { t.cbrt() } else { 7.787 * t + 16.0 / 116.0 };
    [116.0 * f(y) - 16.0, 500.0 * (f(x) - f(y)), 200.0 * (f(y) - f(z))]
}

fn de(a: [f32; 3], b: [f32; 3]) -> f32 {
    let (la, lb) = (lab(a), lab(b));
    ((la[0] - lb[0]).powi(2) + (la[1] - lb[1]).powi(2) + (la[2] - lb[2]).powi(2)).sqrt()
}

fn mean_p95(mut v: Vec<f32>) -> (f32, f32) {
    let mean = v.iter().sum::<f32>() / v.len().max(1) as f32;
    v.sort_by(f32::total_cmp);
    (mean, v.get(v.len() * 95 / 100).copied().unwrap_or(0.0))
}

fn measure(ours: &Img16, reference: &Img16) -> Report {
    let (w, h) = (ours.width() as usize, ours.height() as usize);
    let px = |img: &Img16, i: usize| { let s = &img.as_raw()[i * 3..i * 3 + 3]; [s[0] as f32 / 65535.0, s[1] as f32 / 65535.0, s[2] as f32 / 65535.0] };
    // Per pixel, on a sample (every 3rd pixel each way) to stay quick on 45-megapixel files.
    let de_px: Vec<f32> = (0..h).step_by(3).flat_map(|y| (0..w).step_by(3).map(move |x| y * w + x)).map(|i| de(px(ours, i), px(reference, i))).collect();
    let block = |img: &Img16, bx: usize, by: usize| {
        let mut s = [0f32; 3];
        for y in by * 8..by * 8 + 8 { for x in bx * 8..bx * 8 + 8 { let p = px(img, y * w + x); for c in 0..3 { s[c] += p[c] / 64.0; } } }
        s
    };
    let de_block: Vec<f32> = (0..h / 8).flat_map(|by| (0..w / 8).map(move |bx| (bx, by))).map(|(bx, by)| de(block(ours, bx, by), block(reference, bx, by))).collect();
    let luma = |img: &Img16| -> Vec<f32> { (0..w * h).map(|i| { let p = px(img, i); 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2] }).collect() };
    let (lo, lr) = (luma(ours), luma(reference));
    let luma_bias = (lo.iter().sum::<f32>() - lr.iter().sum::<f32>()) / (w * h) as f32;
    let (fo, fr) = (fine_band(&lo, w, h), fine_band(&lr, w, h));
    // Per 32 x 32 block: the fine band's RMS in each picture; blocks ranked by the reference's.
    let b = 32;
    let mut blocks: Vec<(f32, f32)> = (0..h / b).flat_map(|by| (0..w / b).map(move |bx| (bx, by))).map(|(bx, by)| {
        let (mut so, mut sr) = (0f32, 0f32);
        for y in by * b..by * b + b { for x in bx * b..bx * b + b { let i = y * w + x; so += fo[i] * fo[i]; sr += fr[i] * fr[i]; } }
        (so.sqrt(), sr.sqrt())
    }).collect();
    blocks.sort_by(|a, b| a.1.total_cmp(&b.1));
    let n = blocks.len();
    let ratio = |s: &[(f32, f32)]| s.iter().map(|p| p.0).sum::<f32>() / s.iter().map(|p| p.1).sum::<f32>().max(1e-9);
    Report { de_px: mean_p95(de_px), de_block: mean_p95(de_block), detail: ratio(&blocks[n - (n / 10).max(1)..]), noise: ratio(&blocks[..(n / 5).max(1)]), luma_bias }
}

/// Luminance minus its Gaussian blur (sigma 1 px).
fn fine_band(l: &[f32], w: usize, h: usize) -> Vec<f32> {
    let k: Vec<f32> = { let k: Vec<f32> = (-3i32..=3).map(|i| (-(i * i) as f32 / 2.0).exp()).collect(); let s: f32 = k.iter().sum(); k.iter().map(|v| v / s).collect() };
    let mut tmp = vec![0f32; w * h];
    for y in 0..h { for x in 0..w { tmp[y * w + x] = (0..7).map(|j| k[j] * l[y * w + (x as i32 + j as i32 - 3).clamp(0, w as i32 - 1) as usize]).sum(); } }
    let mut out = vec![0f32; w * h];
    for y in 0..h { for x in 0..w { out[y * w + x] = l[y * w + x] - (0..7).map(|j| k[j] * tmp[(y as i32 + j as i32 - 3).clamp(0, h as i32 - 1) as usize * w + x]).sum::<f32>(); } }
    out
}

fn lin(v: f32) -> f32 { if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) } }
fn enc(v: f32) -> f32 { if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 } }

//! The full-size develop's speed, stage by stage (`kestrel_raw::stage_timing`), on real files.
//!
//!   cargo run --release --example develop_stages -- [--half] [--threads N] [--runs R] [--save DIR | --compare DIR] <file.raw>...
//!
//! `--half`: the half-size develop (`develop_rgb16_half`, the editor's working copy) instead of the full one.
//! `--threads`: the size of the thread pool (default: all cores; 1 is what WebAssembly gets). `--runs`: develops per file;
//! the fastest run is reported. `--save DIR` writes each develop as `<name>.rgb16` (`kestrel_raw::rgb16_bytes`), and
//! `--compare DIR` reads those back and reports how far today's pixels are from them (max and mean, in 16-bit levels),
//! so a speed change can be shown to keep the same picture. Uses only files you give it; writes only where you say.
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let (mut threads, mut runs, mut save, mut compare, mut files, mut half) = (0usize, 1usize, None, None, Vec::new(), false);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--threads" => threads = args.next().and_then(|v| v.parse().ok()).expect("--threads N"),
            "--runs" => runs = args.next().and_then(|v| v.parse().ok()).expect("--runs R"),
            "--save" => save = args.next(),
            "--compare" => compare = args.next(),
            "--half" => half = true,
            _ => files.push(arg),
        }
    }
    if files.is_empty() {
        eprintln!("usage: develop_stages [--half] [--threads N] [--runs R] [--save DIR | --compare DIR] <file.raw>...");
        std::process::exit(2);
    }
    let pool = rayon::ThreadPoolBuilder::new().num_threads(threads).build().expect("thread pool");
    println!("threads: {}", pool.current_num_threads());
    kestrel_raw::stage_timing::enable(true);
    for file in &files {
        let bytes = std::fs::read(file).expect("read the RAW file");
        let name = std::path::Path::new(file).file_name().unwrap().to_string_lossy().to_string() + if half { ".half" } else { "" };
        let mut best: Option<(f64, Vec<(&'static str, f64)>, image::ImageBuffer<image::Rgb<u16>, Vec<u16>>)> = None;
        for _ in 0..runs {
            kestrel_raw::stage_timing::take();
            let start = Instant::now();
            let picture = pool.install(|| if half { kestrel_raw::develop_rgb16_half(&bytes) } else { kestrel_raw::develop_rgb16(&bytes) }).expect("develop");
            let total = start.elapsed().as_secs_f64();
            let stages = kestrel_raw::stage_timing::take();
            if best.as_ref().map_or(true, |(t, _, _)| total < *t) { best = Some((total, stages, picture)); }
        }
        let (total, stages, picture) = best.unwrap();
        println!("\n{name}: {} x {}, total {:.2} s", picture.width(), picture.height(), total);
        let mut listed = 0.0;
        for (stage, seconds) in &stages {
            println!("  {stage:<20} {seconds:>7.2} s");
            if !stage.starts_with(' ') { listed += seconds; }
        }
        println!("  {:<20} {:>7.2} s", "(other)", total - listed);
        if let Some(dir) = &save {
            std::fs::write(format!("{dir}/{name}.rgb16"), kestrel_raw::rgb16_bytes(&picture)).expect("write");
        }
        if let Some(dir) = &compare {
            let before = std::fs::read(format!("{dir}/{name}.rgb16")).expect("read the saved develop");
            let now = kestrel_raw::rgb16_bytes(&picture);
            if before.len() != now.len() || before[..8] != now[..8] {
                println!("  compare: DIFFERENT SIZE");
                continue;
            }
            let (mut max, mut at, mut sum) = (0u32, 0usize, 0u64);
            // Samples differing by more than 0, 1, 16 and 256 levels.
            let mut over = [0usize; 4];
            for (i, (a, b)) in before[8..].chunks_exact(2).zip(now[8..].chunks_exact(2)).enumerate() {
                let d = (u16::from_le_bytes([a[0], a[1]]) as i32 - u16::from_le_bytes([b[0], b[1]]) as i32).unsigned_abs();
                if d > max { max = d; at = i; }
                sum += d as u64;
                for (k, limit) in [0, 1, 16, 256].into_iter().enumerate() { if d > limit { over[k] += 1; } }
            }
            let n = (now.len() - 8) / 2;
            let pct = |c: usize| 100.0 * c as f64 / n as f64;
            let w = picture.width() as usize;
            println!("  compare: max {max} / 65535 (at x {}, y {}), mean {:.4}; samples over 0 / 1 / 16 / 256 levels: {:.4}% / {:.4}% / {:.5}% / {:.6}%",
                (at / 3) % w, (at / 3) / w, sum as f64 / n as f64, pct(over[0]), pct(over[1]), pct(over[2]), pct(over[3]));
        }
    }
}

//! Time InFlight's JPEG encoder on a 16-bit picture (the `rgb16_bytes` layout, e.g. from develop_full16), and write the
//! JPEG so it can be compared byte for byte with the WebAssembly and TypeScript encoders.
//!
//!   cargo run --release --example jpeg_encode_bench -- <picture.rgb16> <out.jpg> [quality, default 92]
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: jpeg_encode_bench <picture.rgb16> <out.jpg> [quality]");
        std::process::exit(2);
    }
    let quality: u32 = args.get(3).and_then(|q| q.parse().ok()).unwrap_or(92);
    let bytes = std::fs::read(&args[1]).expect("read");
    let width = u32::from_le_bytes(bytes[0..4].try_into().unwrap()) as usize;
    let height = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    let samples: Vec<u16> = bytes[8..].chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    let mut best = f64::MAX;
    let mut jpeg = Vec::new();
    for _ in 0..3 {
        let started = std::time::Instant::now();
        jpeg = kestrel_raw::jpeg_encode::encode_rgb16(&samples, width, height, quality).expect("encode");
        best = best.min(started.elapsed().as_secs_f64());
    }
    std::fs::write(&args[2], &jpeg).expect("write");
    println!("{width} x {height} q{quality}: {:.3} s (best of 3), {} bytes, {} threads", best, jpeg.len(), rayon::current_num_threads());
}

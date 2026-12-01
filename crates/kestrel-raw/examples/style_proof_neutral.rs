//! Write the neutral develop the style calibration starts from (the same `develop_rgb16` the `style` command uses),
//! shrunk to a long edge, as raw 8-bit RGB: u32 width, u32 height (little-endian), then the pixels.
//!
//!   cargo run --release --example style_proof_neutral -- <file.raw> <out.rgb8> [long edge, default 2048]
//!
//! Reads the original only. Used by scripts/style-calibration-proof.ts to make "final JPEGs" with known recipes from
//! CC0 RAWs (no one's own photos).
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: style_proof_neutral <raw> <out.rgb8> [long edge]");
        std::process::exit(2);
    }
    let long: u32 = args.get(3).and_then(|v| v.parse().ok()).unwrap_or(2048);
    let bytes = std::fs::read(&args[1]).unwrap_or_else(|e| {
        eprintln!("read: {e}");
        std::process::exit(1)
    });
    let dev = kestrel_raw::develop_rgb16(&bytes).unwrap_or_else(|e| {
        eprintln!("develop: {e}");
        std::process::exit(1)
    });
    let img: image::RgbImage = image::ImageBuffer::from_fn(dev.width(), dev.height(), |x, y| {
        let p = dev.get_pixel(x, y);
        image::Rgb([(p[0] as u32 * 255 / 65535) as u8, (p[1] as u32 * 255 / 65535) as u8, (p[2] as u32 * 255 / 65535) as u8])
    });
    let f = (long as f64 / img.width().max(img.height()) as f64).min(1.0);
    let (w, h) = (((img.width() as f64) * f).round() as u32, ((img.height() as f64) * f).round() as u32);
    let small = image::imageops::thumbnail(&img, w, h);
    let mut out = Vec::with_capacity(8 + (w * h * 3) as usize);
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend_from_slice(small.as_raw());
    std::fs::write(&args[2], out).expect("write");
}

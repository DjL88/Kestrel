//! Develop a RAW with the app's own pipeline at FULL size and write the 16-bit picture as a flat file.
//!
//!   cargo run --release --example develop_full16 -- <file.raw> <out.rgb16>
//!
//! Output: width and height (u32 little-endian), then R, G, B samples (u16 little-endian), row by row: the same bytes the
//! editor's 16-bit export starts from (`kestrel_raw::rgb16_bytes`). Used by `scripts/denoise-real/` to run the
//! camera-aware denoise on real files. The original is only read; the output goes where you say (keep it out of Git).
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: develop_full16 <raw> <out.rgb16>");
        std::process::exit(2);
    }
    let bytes = match std::fs::read(&args[1]) {
        Ok(b) => b,
        Err(e) => { eprintln!("read: {e}"); std::process::exit(1); }
    };
    match kestrel_raw::develop_rgb16(&bytes) {
        Ok(image) => { std::fs::write(&args[2], kestrel_raw::rgb16_bytes(&image)).expect("write"); }
        Err(e) => { eprintln!("develop: {e}"); std::process::exit(1); }
    }
}

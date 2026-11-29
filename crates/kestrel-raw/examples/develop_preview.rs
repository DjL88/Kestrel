//! Develop a RAW with the app's own pipeline and write the half-size JPEG (what the editor keeps after import).
//!
//!   cargo run --release --example develop_preview -- <file.raw> <out.jpg>
//!
//! Reads the original only. Used by `scripts/real-eval/` to evaluate the pipeline on real RAWs, Nikon HE/HE* included.
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        eprintln!("usage: develop_preview <raw> <out.jpg>");
        std::process::exit(2);
    }
    let bytes = match std::fs::read(&args[1]) {
        Ok(b) => b,
        Err(e) => { eprintln!("read: {e}"); std::process::exit(1); }
    };
    match kestrel_raw::develop_jpeg_screen(&bytes) {
        Ok(jpeg) => { std::fs::write(&args[2], jpeg).expect("write"); }
        Err(e) => { eprintln!("develop: {e}"); std::process::exit(1); }
    }
}

//! inflight-jpeg: encode a 16-bit picture, read from stdin, as InFlight's JPEG on stdout.
//!
//!   inflight-jpeg <quality 1..100> < picture.rgb16 > picture.jpg
//!
//! Input: the `kestrel_raw::rgb16_bytes` layout (width and height as u32 little-endian, then R, G, B u16 little-endian
//! samples, row by row), as `inflight-develop16` writes and the V3 export edits. Output: the same bytes the app's
//! encoder makes everywhere (`kestrel_raw::jpeg_encode`, the WebAssembly build of it, and src/core/jpegEncode.ts), using
//! every core. Reads only stdin and writes only stdout; on failure it exits with status 1 and a plain message on stderr.
use std::io::{Read, Write};

fn main() {
    let quality: u32 = std::env::args().nth(1).and_then(|q| q.parse().ok()).filter(|q| (1..=100).contains(q)).unwrap_or_else(|| {
        eprintln!("usage: inflight-jpeg <quality 1..100> < picture.rgb16 > picture.jpg");
        std::process::exit(2)
    });
    let mut bytes = Vec::new();
    if std::io::stdin().lock().read_to_end(&mut bytes).is_err() || bytes.len() < 8 {
        eprintln!("The picture could not be read.");
        std::process::exit(1);
    }
    match kestrel_raw::jpeg_encode::encode_rgb16_bytes(&bytes, quality) {
        Ok(jpeg) => {
            let mut stdout = std::io::stdout().lock();
            if stdout.write_all(&jpeg).and_then(|_| stdout.flush()).is_err() {
                std::process::exit(1);
            }
        }
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(1);
        }
    }
}

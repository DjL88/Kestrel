//! inflight-develop16: develop one RAW file, read from stdin, to its full-size 16-bit picture on stdout.
//!
//! Output: the same bytes as the WebAssembly decoder's `kr_develop16` (`kestrel_raw::rgb16_bytes`: width and height as
//! u32 little-endian, then R, G, B u16 little-endian samples, row by row). Built natively it uses every core (rayon, and
//! multi-threaded Nikon HE decoding), so the processing service (`services/processing/`) can develop a large RAW several
//! times faster than one WebAssembly thread. It reads only stdin and writes only stdout: no files, no logging of the
//! photo. On failure it exits with status 1 and a plain-English message on stderr.
use std::io::{Read, Write};

fn main() {
    let mut bytes = Vec::new();
    if std::io::stdin().lock().read_to_end(&mut bytes).is_err() || bytes.is_empty() {
        eprintln!("This RAW file could not be read.");
        std::process::exit(1);
    }
    match kestrel_raw::develop_rgb16(&bytes) {
        Ok(picture) => {
            drop(bytes);
            let out = kestrel_raw::rgb16_bytes(&picture);
            drop(picture);
            let mut stdout = std::io::stdout().lock();
            if stdout.write_all(&out).and_then(|_| stdout.flush()).is_err() { std::process::exit(1); }
        }
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(1);
        }
    }
}

//! inflight-develop16: develop one RAW file, read from stdin, to its full-size 16-bit picture on stdout.
//!
//! Output: the same bytes as the WebAssembly decoder's `kr_develop16` (`kestrel_raw::rgb16_bytes`: width and height as
//! u32 little-endian, then R, G, B u16 little-endian samples, row by row). Built natively it uses every core (rayon, and
//! multi-threaded Nikon HE decoding), so the processing service (`services/processing/`) can develop a large RAW several
//! times faster than one WebAssembly thread. It reads only stdin and writes only stdout: no files, no logging of the
//! photo. On failure it exits with status 1 and a plain-English message on stderr.
//!
//! `inflight-develop16 --recovery-offset`: print the recovery develop's exposure offset for this RAW (EV) and exit.
//! `inflight-develop16 --recovery-ev <ev>` (ev 0 to -3, e.g. -1.875): the recovery develop instead
//! (`kestrel_raw::develop_rgb16_recovery`, the same bytes as the WebAssembly `kr_develop16_recovery` at full size).
use std::io::{Read, Write};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let recovery_ev: Option<f32> = match args.iter().position(|a| a == "--recovery-ev") {
        Some(i) => match args.get(i + 1).and_then(|v| v.parse::<f32>().ok()).filter(|v| v.is_finite() && *v <= 0.0 && *v >= -3.0) {
            Some(ev) => Some(ev),
            None => { eprintln!("usage: inflight-develop16 [--recovery-ev <0 to -3>] < file.raw > picture.rgb16"); std::process::exit(2) }
        },
        None => None,
    };
    let mut bytes = Vec::new();
    if std::io::stdin().lock().read_to_end(&mut bytes).is_err() || bytes.is_empty() {
        eprintln!("This RAW file could not be read.");
        std::process::exit(1);
    }
    if args.iter().any(|a| a == "--recovery-offset") {
        match kestrel_raw::recovery_offset_of(&bytes) {
            Ok(ev) => { println!("{ev}"); return; }
            Err(message) => { eprintln!("{message}"); std::process::exit(1); }
        }
    }
    // Thousandths of an EV, as the WebAssembly takes it, so both give the same develop for the same recorded value.
    let developed = match recovery_ev {
        Some(ev) => kestrel_raw::develop_rgb16_recovery(&bytes, (ev * 1000.0).round() / 1000.0, false).map(|(picture, _)| picture),
        None => kestrel_raw::develop_rgb16(&bytes),
    };
    match developed {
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

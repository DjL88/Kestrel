//! Runs one pinned V3 pack graph natively on a request file in the app's wire format (src/session.rs), for the
//! equality and speed checks against the web view's onnxruntime-web. Nothing is fetched; the graph's files must already
//! be in `dir` with their pinned bytes.
//!
//!     cargo run --release --example native_session -- <dir> <graph> <graph-sha256> <request> <threads> <answer> [repeats]
use kestrel_vision::session::{decode_run, encode_outputs, file_ok, NativeSession};
use std::path::Path;

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let [_, dir, graph, sha, request, threads, answer, ..] = args.as_slice() else {
        anyhow::bail!("usage: native_session <dir> <graph> <graph-sha256> <request> <threads> <answer> [repeats]")
    };
    let repeats: usize = args.get(7).and_then(|r| r.parse().ok()).unwrap_or(1);
    let dir = Path::new(dir);
    if !file_ok(dir, graph, sha) { anyhow::bail!("{graph} is missing or does not match its pin") }
    let mut session = NativeSession::open(dir, graph, threads.parse()?)?;
    let body = std::fs::read(request)?;
    let mut runs = Vec::new();
    let mut last = Vec::new();
    for _ in 0..repeats.max(1) {
        let (inputs, wanted) = decode_run(&body)?;
        let (outputs, ms) = session.run(inputs, wanted.as_deref())?;
        runs.push(ms);
        last = encode_outputs(&outputs, ms);
    }
    std::fs::write(answer, &last)?;
    println!("{}", serde_json::json!({ "graph": graph, "threads": session.threads, "loadMs": session.load_ms as u64, "runMs": runs }));
    Ok(())
}

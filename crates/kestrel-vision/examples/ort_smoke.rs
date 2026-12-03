//! Smoke check for the ONNX Runtime this build uses (linked on Windows and Linux, loaded at first use on macOS): load one
//! small model and run it once on the CPU.
//! Used by CI on both Mac architectures (Apple silicon, and Intel under Rosetta), so the universal app's native models
//! are proven to load and run, not only to link. No network, nothing written.
//!
//!   cargo run --release --example ort_smoke -- path/to/model.onnx [--input NAME] [--shape 1,3,416,416]
//!
//! CI runs it on the bundled YOLOX-tiny detector (`--input images --shape 1,3,416,416`). The defaults (input.1, 1,3,320,320)
//! are kept for any 320-pixel model whose input is called input.1.
use anyhow::{anyhow, Result};
use ort::session::Session;
use ort::value::Tensor;

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let path = args.first().ok_or_else(|| anyhow!("usage: ort_smoke <model.onnx> [--input NAME] [--shape 1,3,416,416]"))?.clone();
    let option = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    let input_name = option("--input").unwrap_or_else(|| "input.1".to_string());
    let shape: Vec<usize> = match option("--shape") {
        Some(text) => text.split(',').map(|n| n.trim().parse::<usize>().map_err(|e| anyhow!("bad --shape value {n}: {e}"))).collect::<Result<_>>()?,
        None => vec![1, 3, 320, 320],
    };
    if shape.is_empty() || shape.iter().any(|&d| d == 0) { return Err(anyhow!("--shape needs positive sizes")); }
    // The app's own way in: on macOS this loads the runtime from ORT_DYLIB_PATH or beside the executable, as the app
    // loads its Contents/Frameworks copy (kestrel_vision::runtime_library); a runtime that will not load is an error.
    let environment = kestrel_vision::shared_environment()?;
    let mut session = Session::builder(&environment).map_err(|e| anyhow!("{e}"))?
        .with_execution_providers([ort::ep::CPU::default().build()]).map_err(|e| anyhow!("{e}"))?
        .with_intra_threads(1).map_err(|e| anyhow!("{e}"))?
        .commit_from_file(&path).map_err(|e| anyhow!("could not load {path}: {e}"))?;
    // One mid-grey picture of the requested shape is enough to prove the model loads and runs on this architecture.
    let count: usize = shape.iter().product();
    let input = Tensor::from_array((shape, vec![0.5f32; count])).map_err(|e| anyhow!("{e}"))?;
    let outputs = session.run(vec![(input_name, input.into_dyn())]).map_err(|e| anyhow!("{e}"))?;
    let mut values = 0usize;
    for (name, value) in outputs.iter() {
        let (shape, data) = value.try_extract_tensor::<f32>().map_err(|e| anyhow!("{e}"))?;
        if !data.iter().all(|v| v.is_finite()) { return Err(anyhow!("output {name} is not finite")); }
        values += data.len();
        println!("output {name}: {shape:?}");
    }
    if values == 0 { return Err(anyhow!("the model returned nothing")); }
    println!("ORT SMOKE PASS on {} ({} values)", std::env::consts::ARCH, values);
    Ok(())
}

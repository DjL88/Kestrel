//! Native sessions for InFlight V3's optional subject model packs (SigLIP 2 labels, RF-DETR boxes, the SAM 2.1 outline
//! and BioCLIP 2 species), so the desktop app runs them on its own ONNX Runtime with several threads instead of in the
//! web view's single-threaded WebAssembly. Only inference moves here: every model's pre- and post-processing stays in
//! the app's shared TypeScript (src/providers/v3Models/*, src/core/*), so the answers follow one set of rules on every
//! platform.
//!
//! Only the pinned files below are accepted (the same SHA-256 digests and sizes as src/core/optionalModels.ts). A file
//! is checked when it arrives and again every time a session is opened from it. Nothing here touches the network.
use anyhow::{anyhow, bail, Context, Result};
use ort::environment::Environment;
use ort::session::{builder::AutoDevicePolicy, Session};
use ort::value::{DynValue, Tensor};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Instant;

/// One file of a pinned pack, as src/core/optionalModels.ts pins it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PinnedFile {
    pub sha256: &'static str,
    pub bytes: u64,
}

/// The graphs (and their external weights) of V3's packs. A digest not listed here is never stored or loaded.
pub const V3_PACK_FILES: &[PinnedFile] = &[
    // SigLIP 2 base patch16-224, vision, int8 (onnx-community, revision ba1f3b08).
    PinnedFile { sha256: "0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70", bytes: 94_553_333 },
    // RF-DETR Nano fp16.
    PinnedFile { sha256: "e83b810bff55423a019564fcc3cd0bc188fd15d88f2f39dea287abb61f707002", bytes: 54_560_489 },
    // SAM 2.1 hiera-tiny (onnx-community, revision 814a0666): encoder int8 and its data, decoder and its data.
    PinnedFile { sha256: "d848e08b747ba44ee59b31246988528d5ecc67d1e1c0a2f5c08395c86d92176f", bytes: 440_423 },
    PinnedFile { sha256: "4359d45f8aafcbc69f945e714af7fb06b74b24c753b5af86b6a230ecd0e737bc", bytes: 52_573_088 },
    PinnedFile { sha256: "874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf", bytes: 213_114 },
    PinnedFile { sha256: "e9874d900dd4134ed60eab1e97910327c2419e0b2954485d8fd6e7f1a1470f47", bytes: 20_958_208 },
    // BioCLIP 2 image encoder fp16.
    PinnedFile { sha256: "6f4fede093651f33a83ea0a0061833e0e8245fe0e218e558230ee56ac77360de", bytes: 608_152_397 },
];

/// The pin for a digest, when it is one of V3's pack files.
pub fn pinned(sha256: &str) -> Option<&'static PinnedFile> {
    V3_PACK_FILES.iter().find(|file| file.sha256 == sha256)
}

/// A plain file name for the cache (a graph refers to its weights by name): letters, digits, '.', '-', '_' only, ending
/// in .onnx or .onnx_data. Anything else (a path, "..") is refused.
pub fn safe_name(name: &str) -> Result<&str> {
    let ok = !name.is_empty() && name.len() <= 120 && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        && (name.ends_with(".onnx") || name.ends_with(".onnx_data"));
    if ok { Ok(name) } else { bail!("not a model file name: {name}") }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn sha256_file(path: &Path) -> Result<String> {
    let mut hasher = Sha256::new();
    let mut file = fs::File::open(path)?;
    std::io::copy(&mut file, &mut hasher)?;
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// The folder for one graph and its weights: named by the graph's digest, so two packs never share files.
pub fn graph_dir(cache: &Path, graph_sha256: &str) -> Result<PathBuf> {
    if pinned(graph_sha256).is_none() { bail!("not a pinned model graph") }
    Ok(cache.join(&graph_sha256[..16]))
}

/// Keep one checked file in `dir` under `name`: refused unless its digest is pinned and its bytes match the pin.
/// Written beside the target and renamed into place, so a half-written file is never read.
pub fn store_file(dir: &Path, name: &str, sha256: &str, bytes: &[u8]) -> Result<PathBuf> {
    let name = safe_name(name)?;
    let pin = pinned(sha256).ok_or_else(|| anyhow!("not a pinned model file"))?;
    if bytes.len() as u64 != pin.bytes { bail!("{name}: {} bytes, the pin says {}", bytes.len(), pin.bytes) }
    if sha256_hex(bytes) != pin.sha256 { bail!("{name}: the SHA-256 does not match its pin") }
    fs::create_dir_all(dir)?;
    let target = dir.join(name);
    let part = dir.join(format!("{name}.part"));
    {
        let mut out = fs::File::create(&part)?;
        out.write_all(bytes)?;
        out.sync_all()?;
    }
    fs::rename(&part, &target)?;
    Ok(target)
}

/// Keep one checked file in `dir` under `name`, copied from a file already on this disk (the installer's own models
/// folder), so a carried pack never crosses into the web view and back. The source is streamed (never held in memory);
/// refused unless its digest is pinned and the copy's size and bytes match the pin. Written beside the target and
/// renamed into place, so a half-written file is never read.
pub fn adopt_file(dir: &Path, name: &str, sha256: &str, source: &Path) -> Result<PathBuf> {
    let name = safe_name(name)?;
    let pin = pinned(sha256).ok_or_else(|| anyhow!("not a pinned model file"))?;
    let size = fs::metadata(source).with_context(|| format!("{name}: the installer's copy is missing"))?.len();
    if size != pin.bytes { bail!("{name}: {size} bytes, the pin says {}", pin.bytes) }
    fs::create_dir_all(dir)?;
    let target = dir.join(name);
    let part = dir.join(format!("{name}.part"));
    fs::copy(source, &part)?;
    // The copy is what will be loaded, so the copy is what is checked.
    if sha256_file(&part)? != pin.sha256 {
        let _ = fs::remove_file(&part);
        bail!("{name}: the installer's copy does not match its pin")
    }
    fs::rename(&part, &target)?;
    Ok(target)
}

/// Is `dir/name` present with exactly the pinned bytes? Read and hashed again each time (a changed file is never used).
pub fn file_ok(dir: &Path, name: &str, sha256: &str) -> bool {
    let (Ok(name), Some(pin)) = (safe_name(name), pinned(sha256)) else { return false };
    let path = dir.join(name);
    match fs::metadata(&path) {
        Ok(meta) if meta.len() == pin.bytes => sha256_file(&path).map(|hex| hex == pin.sha256).unwrap_or(false),
        _ => false,
    }
}

/// An input tensor as it arrives from the app.
#[derive(Debug, Clone, PartialEq)]
pub enum InTensor {
    F32 { name: String, dims: Vec<usize>, data: Vec<f32> },
    I64 { name: String, dims: Vec<usize>, data: Vec<i64> },
}

/// An output tensor for the app (float32 only, as every V3 model answers).
#[derive(Debug, Clone, PartialEq)]
pub struct OutTensor {
    pub name: String,
    pub dims: Vec<usize>,
    pub data: Vec<f32>,
}

pub struct NativeSession {
    _environment: Environment,
    session: Session,
    pub inputs: Vec<String>,
    pub outputs: Vec<String>,
    pub threads: usize,
    pub load_ms: u128,
}

/// Threads for one native session: at least 1, at most 8 (the page sends its core budget's share).
pub fn clamp_threads(threads: usize) -> usize { threads.clamp(1, 8) }

impl NativeSession {
    /// Open `dir/graph` (its weights, if any, beside it under the names the graph uses) on `threads` CPU threads.
    pub fn open(dir: &Path, graph: &str, threads: usize) -> Result<Self> {
        let graph = safe_name(graph)?;
        let started = Instant::now();
        let threads = clamp_threads(threads);
        // ONNX Runtime allows one environment per process: every session here shares it (crate::shared_environment).
        let environment = crate::shared_environment()?;
        let session = Session::builder(&environment).map_err(|e| anyhow!("{e}"))?
            .with_auto_device(AutoDevicePolicy::PreferCPU).map_err(|e| anyhow!("{e}"))?
            .with_execution_providers([ort::ep::CPU::default().build()]).map_err(|e| anyhow!("{e}"))?
            .with_intra_threads(threads).map_err(|e| anyhow!("{e}"))?
            .commit_from_file(dir.join(graph)).map_err(|e| anyhow!("{e}"))
            .with_context(|| format!("could not load {graph}"))?;
        let inputs = session.inputs().iter().map(|input| input.name().to_string()).collect();
        let outputs = session.outputs().iter().map(|output| output.name().to_string()).collect();
        Ok(Self { _environment: environment, session, inputs, outputs, threads, load_ms: started.elapsed().as_millis() })
    }

    /// Run once. Only float32 outputs come back; `wanted` (when given) must all be among them.
    pub fn run(&mut self, inputs: Vec<InTensor>, wanted: Option<&[String]>) -> Result<(Vec<OutTensor>, u128)> {
        let mut feeds: Vec<(String, DynValue)> = Vec::with_capacity(inputs.len());
        for input in inputs {
            match input {
                InTensor::F32 { name, dims, data } => feeds.push((name, Tensor::from_array((dims, data)).map_err(|e| anyhow!("{e}"))?.into_dyn())),
                InTensor::I64 { name, dims, data } => feeds.push((name, Tensor::from_array((dims, data)).map_err(|e| anyhow!("{e}"))?.into_dyn())),
            }
        }
        let started = Instant::now();
        let results = self.session.run(feeds).map_err(|e| anyhow!("{e}"))?;
        let ms = started.elapsed().as_millis();
        let mut out = Vec::new();
        for (name, value) in results.iter() {
            if let Some(list) = wanted { if !list.iter().any(|w| w == name) { continue } }
            let Ok((shape, data)) = value.try_extract_tensor::<f32>() else { continue };
            out.push(OutTensor { name: name.to_string(), dims: shape.iter().map(|&d| d as usize).collect(), data: data.to_vec() });
        }
        if let Some(list) = wanted {
            for name in list { if !out.iter().any(|o| &o.name == name) { bail!("the model did not answer {name} as float32") } }
        }
        Ok((out, ms))
    }
}

// ------------------------------------------------------------------ the wire format between the web view and here

/// An input in a request: its bytes, or a reference to an output kept from an earlier run (`Kept`), so a large reading
/// (SAM 2.1's 16.8 MB image embeddings) crosses from the app once, not with every tap.
#[derive(Debug, Clone, PartialEq)]
pub enum InSpec {
    Tensor(InTensor),
    Kept { name: String, key: String, output: String },
}

/// A decoded request: its inputs, the outputs to answer (all when None), and the outputs to keep under a key.
#[derive(Debug, Clone, PartialEq)]
pub struct RunRequest {
    pub inputs: Vec<InSpec>,
    pub wanted: Option<Vec<String>>,
    pub keep: Option<(String, Vec<String>)>,
}

/// A request: little-endian u32 header length, a JSON header, then the tensors' bytes (little-endian) one after another:
/// `{ "inputs": [{ "name", "type": "f32"|"i64", "dims": [..] } | { "name", "kept": key, "output": name }],
///    "outputs": [..]?, "keep": { "key", "outputs": [..] }? }`. Lengths follow from the dims; a kept input has no bytes.
pub fn decode_request(body: &[u8]) -> Result<RunRequest> {
    if body.len() < 4 { bail!("empty request") }
    let header_len = u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    let header_end = 4usize.checked_add(header_len).filter(|&end| end <= body.len()).ok_or_else(|| anyhow!("short request"))?;
    let header: serde_json::Value = serde_json::from_slice(&body[4..header_end])?;
    let mut at = header_end;
    let mut inputs = Vec::new();
    for spec in header["inputs"].as_array().ok_or_else(|| anyhow!("no inputs"))? {
        let name = spec["name"].as_str().ok_or_else(|| anyhow!("input without a name"))?.to_string();
        if let Some(key) = spec["kept"].as_str() {
            let output = spec["output"].as_str().ok_or_else(|| anyhow!("{name}: a kept input names no output"))?.to_string();
            inputs.push(InSpec::Kept { name, key: key.to_string(), output });
            continue;
        }
        let dims: Vec<usize> = spec["dims"].as_array().ok_or_else(|| anyhow!("{name}: no dims"))?
            .iter().map(|d| d.as_u64().and_then(|v| usize::try_from(v).ok()).ok_or_else(|| anyhow!("{name}: bad dim"))).collect::<Result<_>>()?;
        let count = dims.iter().try_fold(1usize, |acc, &d| acc.checked_mul(d)).ok_or_else(|| anyhow!("{name}: too large"))?;
        match spec["type"].as_str() {
            Some("f32") => {
                let bytes = count.checked_mul(4).ok_or_else(|| anyhow!("{name}: too large"))?;
                let end = at.checked_add(bytes).filter(|&e| e <= body.len()).ok_or_else(|| anyhow!("{name}: short data"))?;
                let data = body[at..end].chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
                inputs.push(InSpec::Tensor(InTensor::F32 { name, dims, data }));
                at = end;
            }
            Some("i64") => {
                let bytes = count.checked_mul(8).ok_or_else(|| anyhow!("{name}: too large"))?;
                let end = at.checked_add(bytes).filter(|&e| e <= body.len()).ok_or_else(|| anyhow!("{name}: short data"))?;
                let data = body[at..end].chunks_exact(8).map(|c| i64::from_le_bytes(c.try_into().unwrap())).collect();
                inputs.push(InSpec::Tensor(InTensor::I64 { name, dims, data }));
                at = end;
            }
            other => bail!("{name}: unsupported type {other:?}"),
        }
    }
    if at != body.len() { bail!("unexpected bytes after the tensors") }
    let names = |v: &serde_json::Value| v.as_array().map(|list| list.iter().filter_map(|v| v.as_str().map(str::to_string)).collect::<Vec<_>>());
    let wanted = names(&header["outputs"]);
    let keep = match header["keep"]["key"].as_str() {
        Some(key) => Some((key.to_string(), names(&header["keep"]["outputs"]).ok_or_else(|| anyhow!("keep names no outputs"))?)),
        None => None,
    };
    Ok(RunRequest { inputs, wanted, keep })
}

/// A request with every input's bytes in it (no kept inputs): the inputs and the outputs to answer.
pub fn decode_run(body: &[u8]) -> Result<(Vec<InTensor>, Option<Vec<String>>)> {
    let request = decode_request(body)?;
    let inputs = request.inputs.into_iter().map(|spec| match spec {
        InSpec::Tensor(tensor) => Ok(tensor),
        InSpec::Kept { name, .. } => Err(anyhow!("{name}: kept inputs need the kept readings")),
    }).collect::<Result<_>>()?;
    Ok((inputs, request.wanted))
}

/// Outputs kept between runs, by key (a photo's reading), at most `limit` keys: the oldest is let go first. About 16.8 MB
/// per SAM 2.1 reading, so the default keeps the last three photos, as the app's own reading cache does.
#[derive(Debug)]
pub struct Kept {
    limit: usize,
    order: std::collections::VecDeque<String>,
    readings: std::collections::HashMap<String, Vec<OutTensor>>,
}

impl Default for Kept {
    fn default() -> Self { Self::with_limit(3) }
}

impl Kept {
    pub fn with_limit(limit: usize) -> Self { Self { limit: limit.max(1), order: Default::default(), readings: Default::default() } }

    /// Keep `names` of `outputs` under `key` (replacing what that key held).
    pub fn put(&mut self, key: &str, outputs: &[OutTensor], names: &[String]) -> Result<()> {
        let mut kept = Vec::new();
        for name in names {
            kept.push(outputs.iter().find(|o| &o.name == name).cloned().ok_or_else(|| anyhow!("{name} is not an output to keep"))?);
        }
        self.order.retain(|k| k != key);
        self.order.push_back(key.to_string());
        self.readings.insert(key.to_string(), kept);
        while self.order.len() > self.limit {
            if let Some(old) = self.order.pop_front() { self.readings.remove(&old); }
        }
        Ok(())
    }

    pub fn has(&self, key: &str) -> bool { self.readings.contains_key(key) }

    pub fn forget(&mut self, key: &str) {
        self.order.retain(|k| k != key);
        self.readings.remove(key);
    }

    /// The request's inputs with every kept reference filled in (a copy: the reading stays kept for the next tap).
    pub fn resolve(&self, inputs: Vec<InSpec>) -> Result<Vec<InTensor>> {
        inputs.into_iter().map(|spec| match spec {
            InSpec::Tensor(tensor) => Ok(tensor),
            InSpec::Kept { name, key, output } => {
                let reading = self.readings.get(&key).ok_or_else(|| anyhow!("not kept: {key}"))?;
                let found = reading.iter().find(|o| o.name == output).ok_or_else(|| anyhow!("not kept: {key}/{output}"))?;
                Ok(InTensor::F32 { name, dims: found.dims.clone(), data: found.data.clone() })
            }
        }).collect()
    }
}

/// An answer: u32 header length, JSON `{ "runMs", "outputs": [{ "name", "dims" }] }`, then each output's float32 bytes.
pub fn encode_outputs(outputs: &[OutTensor], run_ms: u128) -> Vec<u8> {
    let header = serde_json::json!({
        "runMs": run_ms as u64,
        "outputs": outputs.iter().map(|o| serde_json::json!({ "name": o.name, "dims": o.dims })).collect::<Vec<_>>(),
    }).to_string();
    let total: usize = outputs.iter().map(|o| o.data.len() * 4).sum();
    let mut out = Vec::with_capacity(4 + header.len() + total);
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(header.as_bytes());
    for o in outputs { for v in &o.data { out.extend_from_slice(&v.to_le_bytes()); } }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(header: serde_json::Value, payload: &[u8]) -> Vec<u8> {
        let h = header.to_string();
        let mut body = (h.len() as u32).to_le_bytes().to_vec();
        body.extend_from_slice(h.as_bytes());
        body.extend_from_slice(payload);
        body
    }

    #[test]
    fn adopting_an_installer_copy_refuses_anything_but_the_pinned_file() {
        let dir = std::env::temp_dir().join(format!("kestrel-adopt-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("source.onnx");
        fs::write(&source, b"not the encoder").unwrap();
        let cache = dir.join("cache");
        let sam = "d848e08b747ba44ee59b31246988528d5ecc67d1e1c0a2f5c08395c86d92176f";
        // Not pinned, wrong size, missing source and a path for a name are all refused, and nothing is left behind.
        assert!(adopt_file(&cache, "x.onnx", &sha256_hex(b"not the encoder"), &source).is_err());
        assert!(adopt_file(&cache, "sam.onnx", sam, &source).is_err());
        assert!(adopt_file(&cache, "sam.onnx", sam, &dir.join("absent.onnx")).is_err());
        assert!(adopt_file(&cache, "../sam.onnx", sam, &source).is_err());
        assert!(!file_ok(&cache, "sam.onnx", sam));
        assert!(!cache.join("sam.onnx.part").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_pinned_files_with_their_exact_bytes_are_stored() {
        let dir = std::env::temp_dir().join(format!("kestrel-native-{}", std::process::id()));
        // A digest that is not pinned is refused before anything is written.
        assert!(store_file(&dir, "x.onnx", &sha256_hex(b"hello"), b"hello").is_err());
        // A pinned digest with other bytes (wrong size) is refused.
        let sam = "d848e08b747ba44ee59b31246988528d5ecc67d1e1c0a2f5c08395c86d92176f";
        assert!(store_file(&dir, "sam.onnx", sam, b"not the encoder").is_err());
        assert!(!file_ok(&dir, "sam.onnx", sam));
        assert!(graph_dir(&dir, &sha256_hex(b"x")).is_err());
        assert!(graph_dir(&dir, sam).unwrap().ends_with("d848e08b747ba44e"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn file_names_are_plain_model_names() {
        for good in ["sam21-hiera-tiny-encoder-int8.onnx", "vision_encoder_int8.onnx_data", "rfdetr-nano-fp16.onnx"] { assert!(safe_name(good).is_ok(), "{good}") }
        for bad in ["../x.onnx", "a/b.onnx", ".onnx", "x.json", "", "x.onnx ", "x\\y.onnx"] { assert!(safe_name(bad).is_err(), "{bad}") }
    }

    #[test]
    fn pins_match_the_app() {
        // The same digests and sizes as src/core/optionalModels.ts (checked from the TypeScript side too).
        let source = include_str!("../../../src/core/optionalModels.ts");
        for file in V3_PACK_FILES {
            assert!(source.contains(file.sha256), "{} is not pinned in optionalModels.ts", file.sha256);
            let size = file.bytes.to_string();
            assert!(source.contains(&format!("'{}', {}", file.sha256, size)), "{} is not {} bytes there", file.sha256, size);
        }
    }

    #[test]
    fn requests_and_answers_round_trip() {
        let f: Vec<u8> = [1.5f32, -2.0, 3.25, 0.0].iter().flat_map(|v| v.to_le_bytes()).collect();
        let i: Vec<u8> = [7i64, -1].iter().flat_map(|v| v.to_le_bytes()).collect();
        let body = request(serde_json::json!({ "inputs": [
            { "name": "pixel_values", "type": "f32", "dims": [1, 2, 2] },
            { "name": "input_labels", "type": "i64", "dims": [1, 2] }
        ], "outputs": ["pred_masks"] }), &[f.clone(), i].concat());
        let (inputs, wanted) = decode_run(&body).unwrap();
        assert_eq!(inputs[0], InTensor::F32 { name: "pixel_values".into(), dims: vec![1, 2, 2], data: vec![1.5, -2.0, 3.25, 0.0] });
        assert_eq!(inputs[1], InTensor::I64 { name: "input_labels".into(), dims: vec![1, 2], data: vec![7, -1] });
        assert_eq!(wanted, Some(vec!["pred_masks".to_string()]));
        // Short, long and badly typed requests are refused.
        assert!(decode_run(&body[..body.len() - 1]).is_err());
        assert!(decode_run(&[body.clone(), vec![0]].concat()).is_err());
        assert!(decode_run(&request(serde_json::json!({ "inputs": [{ "name": "x", "type": "u8", "dims": [1] }] }), &[0])).is_err());

        let out = encode_outputs(&[OutTensor { name: "a".into(), dims: vec![2], data: vec![0.5, 4.0] }], 12);
        let len = u32::from_le_bytes(out[..4].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&out[4..4 + len]).unwrap();
        assert_eq!(header["runMs"], 12);
        assert_eq!(header["outputs"][0]["dims"], serde_json::json!([2]));
        let data: Vec<f32> = out[4 + len..].chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
        assert_eq!(data, vec![0.5, 4.0]);
    }

    #[test]
    fn oversized_requests_return_errors_instead_of_panicking_or_wrapping() {
        for (kind, bytes) in [("f32", 4usize), ("i64", 8usize)] {
            // The element count fits in usize but converting it to a byte count does not.
            let count = usize::MAX / bytes + 1;
            let body = request(serde_json::json!({ "inputs": [
                { "name": "pixel_values", "type": kind, "dims": [count] }
            ] }), &[]);
            assert!(decode_request(&body).unwrap_err().to_string().contains("too large"));
        }
        let overflowing_shape = request(serde_json::json!({ "inputs": [
            { "name": "pixel_values", "type": "f32", "dims": [usize::MAX, 2] }
        ] }), &[]);
        assert!(decode_request(&overflowing_shape).unwrap_err().to_string().contains("too large"));
        assert!(decode_request(&u32::MAX.to_le_bytes()).is_err());
    }

    #[test]
    fn kept_readings_answer_later_runs_and_the_oldest_is_let_go() {
        let out = |name: &str, v: f32| OutTensor { name: name.into(), dims: vec![2], data: vec![v, v] };
        let mut kept = Kept::with_limit(2);
        kept.put("photo-a", &[out("emb", 1.0), out("other", 9.0)], &["emb".to_string()]).unwrap();
        assert!(kept.put("photo-x", &[out("emb", 1.0)], &["missing".to_string()]).is_err());
        let body = request(serde_json::json!({ "inputs": [
            { "name": "image_embeddings.0", "kept": "photo-a", "output": "emb" },
            { "name": "input_points", "type": "f32", "dims": [1, 1] }
        ], "keep": { "key": "k", "outputs": ["a"] } }), &2.5f32.to_le_bytes());
        let req = decode_request(&body).unwrap();
        assert_eq!(req.keep, Some(("k".to_string(), vec!["a".to_string()])));
        assert!(decode_run(&body).is_err(), "a plain run cannot take kept inputs");
        let inputs = kept.resolve(req.inputs.clone()).unwrap();
        assert_eq!(inputs[0], InTensor::F32 { name: "image_embeddings.0".into(), dims: vec![2], data: vec![1.0, 1.0] });
        assert_eq!(inputs[1], InTensor::F32 { name: "input_points".into(), dims: vec![1, 1], data: vec![2.5] });
        // The third photo pushes out the first; a reference to it is then an error the app answers by sending the reading.
        kept.put("photo-b", &[out("emb", 2.0)], &["emb".to_string()]).unwrap();
        kept.put("photo-c", &[out("emb", 3.0)], &["emb".to_string()]).unwrap();
        assert!(!kept.has("photo-a") && kept.has("photo-b") && kept.has("photo-c"));
        assert!(kept.resolve(req.inputs).unwrap_err().to_string().contains("not kept"));
        kept.forget("photo-b");
        assert!(!kept.has("photo-b"));
    }

    #[test]
    fn threads_are_kept_between_one_and_eight() {
        assert_eq!(clamp_threads(0), 1);
        assert_eq!(clamp_threads(3), 3);
        assert_eq!(clamp_threads(64), 8);
    }
}

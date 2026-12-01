//! V3's optional subject model packs (SigLIP 2 labels, RF-DETR boxes, the SAM 2.1 outline, BioCLIP 2 species) run on the
//! desktop app's own ONNX Runtime with several threads, instead of the web view's single-threaded WebAssembly. Only
//! inference happens here; the shared TypeScript prepares every input and reads every answer
//! (src/providers/nativeSession.ts), so the results follow the same rules on every platform, and anything that fails
//! here falls back to the WebAssembly path. The pinned files, the checks and the wire format live in the
//! `kestrel-vision` crate (`session.rs`), where they are tested. No network is used.
use kestrel_vision::session::{adopt_file, decode_request, encode_outputs, file_ok, graph_dir, store_file, Kept, NativeSession};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[derive(Default)]
pub struct NativeModels {
    next: AtomicU32,
    sessions: Mutex<HashMap<u32, Arc<Mutex<NativeSession>>>>,
    /// Outputs kept between runs (a photo's SAM 2.1 reading), so each tap sends only its points.
    kept: Arc<Mutex<Kept>>,
}

/// The checked model files kept for native sessions, one folder per graph, in the app's cache.
fn cache_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_cache_dir().map(|dir| dir.join("native-models")).map_err(|_| "The app's cache folder could not be found.".to_string())
}

/// The model packs the desktop installer carries (tauri.conf.json bundle.resources: model-packs/* to models/).
fn installer_models_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Option<PathBuf> {
    app.path().resource_dir().ok().map(|dir| dir.join("models"))
}

#[derive(serde::Deserialize)]
pub struct FileRef {
    name: String,
    sha256: String,
    /// The file's published name in the installer's models folder, when this copy carries the pack. A missing file is
    /// then copied from there on this disk (streamed and checked against its pin), instead of the app reading it into
    /// the web view and sending it back: for BioCLIP 2 that was 608 MB each way, plus a JavaScript hash on the UI thread.
    #[serde(default)]
    resource: Option<String>,
}

/// Open a session for `graph` (with its weights in `files`, under the names the graph uses) on `threads` threads. When a
/// file is not here yet (or no longer matches its pin), the answer lists what to send with `native_model_put`.
#[tauri::command]
pub async fn native_model_open<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, NativeModels>, graph: FileRef, files: Vec<FileRef>, threads: usize)
    -> Result<serde_json::Value, String> {
    let dir = graph_dir(&cache_dir(&app)?, &graph.sha256).map_err(|e| e.to_string())?;
    let all: Vec<FileRef> = std::iter::once(FileRef { name: graph.name.clone(), sha256: graph.sha256.clone(), resource: graph.resource.clone() }).chain(files).collect();
    let check_dir = dir.clone();
    let installer = installer_models_dir(&app);
    let names: Vec<(String, String, Option<String>)> = all.iter().map(|f| (f.name.clone(), f.sha256.clone(), f.resource.clone())).collect();
    // Every file is read and hashed again before it is used (a changed file is never loaded). A file not kept yet is
    // copied from the installer's own models folder when this copy carries it; only what is still missing is asked for.
    let missing: Vec<String> = tauri::async_runtime::spawn_blocking(move || {
        names.iter().filter(|(name, sha, resource)| {
            if file_ok(&check_dir, name, sha) { return false }
            let from_installer = match (resource, &installer) {
                (Some(resource), Some(models)) if kestrel_vision::session::safe_name(resource).is_ok() => adopt_file(&check_dir, name, sha, &models.join(resource)).is_ok(),
                _ => false,
            };
            !from_installer
        }).map(|(_, sha, _)| sha.clone()).collect()
    }).await.map_err(|_| "The model check stopped unexpectedly.".to_string())?;
    if !missing.is_empty() { return Ok(serde_json::json!({ "missing": missing })) }
    let name = graph.name.clone();
    let session = tauri::async_runtime::spawn_blocking(move || NativeSession::open(&dir, &name, threads))
        .await.map_err(|_| "The model stopped unexpectedly while loading.".to_string())?
        .map_err(|e| format!("{e:#}"))?;
    let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
    let answer = serde_json::json!({ "id": id, "inputs": session.inputs, "outputs": session.outputs, "loadMs": session.load_ms as u64, "threads": session.threads });
    state.sessions.lock().map_err(|_| "busy")?.insert(id, Arc::new(Mutex::new(session)));
    Ok(answer)
}

/// Keep one checked file for a graph. Body: u32 header length, JSON `{ graphSha256, name, sha256 }`, then the file's
/// bytes. Refused unless the digest is one of the pinned pack files and the bytes match it.
#[tauri::command]
pub async fn native_model_put<R: tauri::Runtime>(app: tauri::AppHandle<R>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else { return Err("No file was sent.".into()) };
    if body.len() < 4 { return Err("No file was sent.".into()) }
    let len = u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    if body.len() < 4 + len { return Err("The file header was cut short.".into()) }
    let header: serde_json::Value = serde_json::from_slice(&body[4..4 + len]).map_err(|_| "The file header could not be read.")?;
    let (Some(graph), Some(name), Some(sha)) = (header["graphSha256"].as_str(), header["name"].as_str(), header["sha256"].as_str())
        else { return Err("The file header is incomplete.".into()) };
    let dir = graph_dir(&cache_dir(&app)?, graph).map_err(|e| e.to_string())?;
    let (name, sha, bytes) = (name.to_string(), sha.to_string(), body[4 + len..].to_vec());
    tauri::async_runtime::spawn_blocking(move || store_file(&dir, &name, &sha, &bytes).map(|_| ()))
        .await.map_err(|_| "Keeping the model file stopped unexpectedly.".to_string())?
        .map_err(|e| format!("{e:#}"))
}

/// Run a session once. Body: the wire format of `kestrel_vision::session::decode_request`, its header also naming the
/// session (`"session": id`). Inputs may refer to outputs kept by an earlier run (`kept`), and outputs may be kept for
/// later runs (`keep`). Answers the outputs in the same format, off the window's thread. A reference to a reading that is
/// no longer kept is an error starting "not kept", which the app answers by sending the reading again.
#[tauri::command]
pub async fn native_model_run(state: tauri::State<'_, NativeModels>, request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else { return Err("No input was sent.".into()) };
    if body.len() < 4 { return Err("No input was sent.".into()) }
    let len = u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    let id = serde_json::from_slice::<serde_json::Value>(body.get(4..4 + len).ok_or("The input header was cut short.")?)
        .ok().and_then(|h| h["session"].as_u64()).ok_or("The input does not name its model.")? as u32;
    let session = state.sessions.lock().map_err(|_| "busy")?.get(&id).cloned().ok_or("That model is not open.")?;
    let body = body.to_vec();
    let kept = Arc::clone(&state.kept);
    let answer = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let request = decode_request(&body).map_err(|e| format!("{e:#}"))?;
        let inputs = kept.lock().map_err(|_| "busy")?.resolve(request.inputs).map_err(|e| format!("{e:#}"))?;
        // Kept outputs must come back from the run even when the app does not read them now.
        let wanted = match (&request.wanted, &request.keep) {
            (Some(list), Some((_, keep))) => Some(list.iter().chain(keep.iter()).cloned().collect::<Vec<_>>()),
            (wanted, _) => wanted.clone(),
        };
        let mut session = session.lock().map_err(|_| "The model stopped unexpectedly.")?;
        let (outputs, ms) = session.run(inputs, wanted.as_deref()).map_err(|e| format!("{e:#}"))?;
        drop(session);
        if let Some((key, names)) = &request.keep { kept.lock().map_err(|_| "busy")?.put(key, &outputs, names).map_err(|e| format!("{e:#}"))?; }
        let answered: Vec<_> = match &request.wanted {
            Some(list) => outputs.into_iter().filter(|o| list.contains(&o.name)).collect(),
            None => outputs,
        };
        Ok(encode_outputs(&answered, ms))
    }).await.map_err(|_| "The model stopped unexpectedly.".to_string())??;
    Ok(tauri::ipc::Response::new(answer))
}

/// Let a session go (its memory comes back).
#[tauri::command]
pub fn native_model_close(state: tauri::State<'_, NativeModels>, id: u32) {
    if let Ok(mut sessions) = state.sessions.lock() { sessions.remove(&id); }
}

#[cfg(test)]
mod tests {
    //! The four commands over the real IPC (Tauri's mock runtime), with the pinned RF-DETR Nano graph. Opt-in: set
    //! KESTREL_NATIVE_MODELS_DIR to a folder holding rfdetr-nano-fp16.onnx with its pinned bytes; skipped otherwise.
    use super::*;
    use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::webview::InvokeRequest;

    const RFDETR: &str = "e83b810bff55423a019564fcc3cd0bc188fd15d88f2f39dea287abb61f707002";

    fn call(webview: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str, body: InvokeBody) -> Result<InvokeResponseBody, serde_json::Value> {
        get_ipc_response(webview, InvokeRequest {
            cmd: cmd.into(), callback: CallbackFn(0), error: CallbackFn(1), url: "tauri://localhost".parse().unwrap(),
            body, headers: Default::default(), invoke_key: INVOKE_KEY.to_string(),
        })
    }

    fn framed(header: serde_json::Value, payload: &[u8]) -> Vec<u8> {
        let h = header.to_string();
        let mut out = (h.len() as u32).to_le_bytes().to_vec();
        out.extend_from_slice(h.as_bytes());
        out.extend_from_slice(payload);
        out
    }

    fn put_file(webview: &tauri::WebviewWindow<tauri::test::MockRuntime>, dir: &std::path::Path, graph: &str, disk: &str, name: &str, sha: &str) {
        let bytes = std::fs::read(dir.join(disk)).unwrap_or_else(|_| panic!("{disk} in KESTREL_NATIVE_MODELS_DIR"));
        call(webview, "native_model_put", InvokeBody::Raw(framed(serde_json::json!({ "graphSha256": graph, "name": name, "sha256": sha }), &bytes))).unwrap();
    }

    fn open_session(webview: &tauri::WebviewWindow<tauri::test::MockRuntime>, graph: (&str, &str), files: &[(&str, &str)], threads: usize) -> u64 {
        let body = serde_json::json!({ "graph": { "name": graph.0, "sha256": graph.1 },
            "files": files.iter().map(|(n, s)| serde_json::json!({ "name": n, "sha256": s })).collect::<Vec<_>>(), "threads": threads });
        let answer = call(webview, "native_model_open", InvokeBody::Json(body)).unwrap().deserialize::<serde_json::Value>().unwrap();
        answer["id"].as_u64().unwrap_or_else(|| panic!("opened: {answer}"))
    }

    fn raw(response: InvokeResponseBody) -> Vec<u8> {
        let InvokeResponseBody::Raw(bytes) = response else { panic!("a binary answer") };
        bytes
    }

    /// The outputs of an answer: (name, dims, byte range).
    fn outputs_of(answer: &[u8]) -> Vec<(String, Vec<usize>, std::ops::Range<usize>)> {
        let len = u32::from_le_bytes(answer[..4].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&answer[4..4 + len]).unwrap();
        let mut at = 4 + len;
        header["outputs"].as_array().unwrap().iter().map(|o| {
            let dims: Vec<usize> = o["dims"].as_array().unwrap().iter().map(|d| d.as_u64().unwrap() as usize).collect();
            let n = dims.iter().product::<usize>() * 4;
            let range = at..at + n;
            at += n;
            (o["name"].as_str().unwrap().to_string(), dims, range)
        }).collect()
    }

    /// SAM 2.1 over the real IPC: the encoder's reading is kept on this side, and each tap then sends only its points.
    /// Timed per tap both ways (points only, and the whole 16.8 MB reading with every tap), with the same masks.
    /// Opt-in: KESTREL_NATIVE_MODELS_DIR with the four pinned SAM 2.1 files under their pack names (ORT >= 1.31: int8).
    #[test]
    fn sam_taps_send_only_points_once_the_reading_is_kept() {
        let Some(dir) = std::env::var_os("KESTREL_NATIVE_MODELS_DIR").map(PathBuf::from) else { return };
        if !dir.join("sam21-hiera-tiny-encoder-int8.onnx_data").exists() { return }
        const ENC: &str = "d848e08b747ba44ee59b31246988528d5ecc67d1e1c0a2f5c08395c86d92176f";
        const ENC_DATA: &str = "4359d45f8aafcbc69f945e714af7fb06b74b24c753b5af86b6a230ecd0e737bc";
        const DEC: &str = "874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf";
        const DEC_DATA: &str = "e9874d900dd4134ed60eab1e97910327c2419e0b2954485d8fd6e7f1a1470f47";
        let app = mock_builder()
            .manage(NativeModels::default())
            .invoke_handler(tauri::generate_handler![native_model_open, native_model_put, native_model_run, native_model_close])
            .build(mock_context(noop_assets())).unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        put_file(&webview, &dir, ENC, "sam21-hiera-tiny-encoder-int8.onnx", "sam21-hiera-tiny-encoder-int8.onnx", ENC);
        put_file(&webview, &dir, ENC, "sam21-hiera-tiny-encoder-int8.onnx_data", "vision_encoder_int8.onnx_data", ENC_DATA);
        put_file(&webview, &dir, DEC, "sam21-hiera-tiny-decoder.onnx", "sam21-hiera-tiny-decoder.onnx", DEC);
        put_file(&webview, &dir, DEC, "sam21-hiera-tiny-decoder.onnx_data", "prompt_encoder_mask_decoder.onnx_data", DEC_DATA);
        let threads = std::env::var("KESTREL_NATIVE_THREADS").ok().and_then(|t| t.parse().ok()).unwrap_or(4);
        let encoder = open_session(&webview, ("sam21-hiera-tiny-encoder-int8.onnx", ENC), &[("vision_encoder_int8.onnx_data", ENC_DATA)], threads);
        let decoder = open_session(&webview, ("sam21-hiera-tiny-decoder.onnx", DEC), &[("prompt_encoder_mask_decoder.onnx_data", DEC_DATA)], threads);

        // A picture with a bright square on a dark ground, as the app sends it (planar, 1024 x 1024).
        let side = 1024usize;
        let mut pixels = vec![-1.0f32; 3 * side * side];
        for c in 0..3 { for y in 384..640 { for x in 384..640 { pixels[c * side * side + y * side + x] = 1.0; } } }
        let names = ["image_embeddings.0", "image_embeddings.1", "image_embeddings.2"];
        let encode = framed(serde_json::json!({ "session": encoder, "inputs": [{ "name": "pixel_values", "type": "f32", "dims": [1, 3, side, side] }],
            "keep": { "key": "photo-1", "outputs": names } }), &pixels.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<_>>());
        let started = std::time::Instant::now();
        let reading = raw(call(&webview, "native_model_run", InvokeBody::Raw(encode)).unwrap());
        let encode_ms = started.elapsed().as_millis();
        let embeddings = outputs_of(&reading);

        let point = |x: f32, y: f32| -> Vec<u8> { [x, y].iter().flat_map(|v| v.to_le_bytes()).chain(1i64.to_le_bytes()).collect() };
        let small_inputs = serde_json::json!([
            { "name": "input_points", "type": "f32", "dims": [1, 1, 1, 2] }, { "name": "input_labels", "type": "i64", "dims": [1, 1, 1] },
            { "name": "input_boxes", "type": "f32", "dims": [1, 0, 4] }]);
        let outputs = serde_json::json!(["iou_scores", "pred_masks", "object_score_logits"]);
        let mut by_ref = Vec::new();
        let mut by_bytes = Vec::new();
        let mut masks = (Vec::new(), Vec::new());
        for tap in 0..8 {
            let p = point(480.0 + tap as f32 * 4.0, 512.0);
            // Points only: the reading is referred to.
            let mut inputs: Vec<serde_json::Value> = names.iter().map(|n| serde_json::json!({ "name": n, "kept": "photo-1", "output": n })).collect();
            inputs.extend(small_inputs.as_array().unwrap().iter().cloned());
            let body = framed(serde_json::json!({ "session": decoder, "inputs": inputs, "outputs": outputs }), &p);
            let t = std::time::Instant::now();
            let answer = raw(call(&webview, "native_model_run", InvokeBody::Raw(body.clone())).unwrap());
            by_ref.push((t.elapsed().as_secs_f64() * 1000.0, body.len()));
            masks.0 = answer;
            // The whole reading with every tap, as the app would without keeping it.
            let mut inputs: Vec<serde_json::Value> = embeddings.iter().map(|(n, d, _)| serde_json::json!({ "name": n, "type": "f32", "dims": d })).collect();
            inputs.extend(small_inputs.as_array().unwrap().iter().cloned());
            let mut payload: Vec<u8> = embeddings.iter().flat_map(|(_, _, r)| reading[r.clone()].to_vec()).collect();
            payload.extend_from_slice(&p);
            let body = framed(serde_json::json!({ "session": decoder, "inputs": inputs, "outputs": outputs }), &payload);
            let t = std::time::Instant::now();
            let answer = raw(call(&webview, "native_model_run", InvokeBody::Raw(body.clone())).unwrap());
            by_bytes.push((t.elapsed().as_secs_f64() * 1000.0, body.len()));
            masks.1 = answer;
        }
        let median = |v: &mut Vec<(f64, usize)>| { v.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap()); (v[v.len() / 2].0, v[0].1) };
        let (ref_ms, ref_bytes) = median(&mut by_ref);
        let (bytes_ms, bytes_bytes) = median(&mut by_bytes);
        // The runMs inside an answer is the model alone; the rest of a round trip is the IPC and the copies.
        let run_ms = { let len = u32::from_le_bytes(masks.0[..4].try_into().unwrap()) as usize;
            serde_json::from_slice::<serde_json::Value>(&masks.0[4..4 + len]).unwrap()["runMs"].as_u64().unwrap() };
        println!("{}", serde_json::json!({ "threads": threads, "encodeRoundTripMs": encode_ms as u64, "readingBytes": reading.len(),
            "tapPointsOnly": { "requestBytes": ref_bytes, "medianRoundTripMs": (ref_ms * 10.0).round() / 10.0 },
            "tapWithReading": { "requestBytes": bytes_bytes, "medianRoundTripMs": (bytes_ms * 10.0).round() / 10.0 },
            "lastDecoderRunMs": run_ms }));
        let payload = |answer: &[u8]| { let len = u32::from_le_bytes(answer[..4].try_into().unwrap()) as usize; answer[4 + len..].to_vec() };
        assert!(payload(&masks.0) == payload(&masks.1), "the mask is the same whether the reading is kept or sent");
        assert!(ref_bytes < 1024, "a tap sends only its points");
        // A reading that is no longer kept is refused with "not kept", so the app can send it again.
        let mut inputs: Vec<serde_json::Value> = names.iter().map(|n| serde_json::json!({ "name": n, "kept": "photo-9", "output": n })).collect();
        inputs.extend(small_inputs.as_array().unwrap().iter().cloned());
        let err = call(&webview, "native_model_run", InvokeBody::Raw(framed(serde_json::json!({ "session": decoder, "inputs": inputs }), &point(1.0, 1.0)))).unwrap_err();
        assert!(err.to_string().contains("not kept"), "{err}");
    }

    #[test]
    fn open_put_run_close_over_ipc_with_the_pinned_rfdetr() {
        let Some(dir) = std::env::var_os("KESTREL_NATIVE_MODELS_DIR").map(PathBuf::from) else { return };
        let model = std::fs::read(dir.join("rfdetr-nano-fp16.onnx")).expect("rfdetr-nano-fp16.onnx in KESTREL_NATIVE_MODELS_DIR");
        let app = mock_builder()
            .manage(NativeModels::default())
            .invoke_handler(tauri::generate_handler![native_model_open, native_model_put, native_model_run, native_model_close])
            .build(mock_context(noop_assets())).unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        // Only this graph's own folder: the SAM test keeps its files in the same cache at the same time, and clearing the
        // whole cache under it failed (ignored), so an earlier run's RF-DETR stayed and "first use" was not first.
        let own = graph_dir(&cache_dir(app.handle()).unwrap(), RFDETR).unwrap();
        match std::fs::remove_dir_all(&own) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => panic!("could not clear {}: {e}", own.display()),
            _ => {}
        }
        let open = serde_json::json!({ "graph": { "name": "rfdetr-nano-fp16.onnx", "sha256": RFDETR }, "files": [], "threads": 2 });

        // First use: the file is asked for. A wrong file under the pinned digest is refused; the right one is kept.
        let first = call(&webview, "native_model_open", InvokeBody::Json(open.clone())).unwrap().deserialize::<serde_json::Value>().unwrap();
        assert_eq!(first["missing"], serde_json::json!([RFDETR]));
        let header = serde_json::json!({ "graphSha256": RFDETR, "name": "rfdetr-nano-fp16.onnx", "sha256": RFDETR });
        assert!(call(&webview, "native_model_put", InvokeBody::Raw(framed(header.clone(), b"not the model"))).is_err());
        assert!(call(&webview, "native_model_put", InvokeBody::Raw(framed(serde_json::json!({ "graphSha256": RFDETR, "name": "../x.onnx", "sha256": RFDETR }), &model))).is_err());
        call(&webview, "native_model_put", InvokeBody::Raw(framed(header, &model))).unwrap();

        let opened = call(&webview, "native_model_open", InvokeBody::Json(open)).unwrap().deserialize::<serde_json::Value>().unwrap();
        let id = opened["id"].as_u64().expect("opened");
        assert_eq!(opened["threads"], 2);
        assert!(opened["outputs"].as_array().unwrap().iter().any(|o| o == "pred_boxes"));

        // One run on a grey picture: the answer has the 300 queries' logits and boxes.
        let pixels: Vec<u8> = std::iter::repeat(0.5f32).take(3 * 384 * 384).flat_map(|v| v.to_le_bytes()).collect();
        let request = framed(serde_json::json!({ "session": id, "inputs": [{ "name": "pixel_values", "type": "f32", "dims": [1, 3, 384, 384] }], "outputs": ["logits", "pred_boxes"] }), &pixels);
        let InvokeResponseBody::Raw(answer) = call(&webview, "native_model_run", InvokeBody::Raw(request)).unwrap() else { panic!("a binary answer") };
        let len = u32::from_le_bytes(answer[..4].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&answer[4..4 + len]).unwrap();
        assert_eq!(header["outputs"][0]["name"], "logits");
        assert_eq!(header["outputs"][1]["dims"], serde_json::json!([1, 300, 4]));
        assert_eq!(answer.len() - 4 - len, 4 * (300 * 91 + 300 * 4));

        call(&webview, "native_model_close", InvokeBody::Json(serde_json::json!({ "id": id }))).unwrap();
        let gone = framed(serde_json::json!({ "session": id, "inputs": [] }), &[]);
        assert!(call(&webview, "native_model_run", InvokeBody::Raw(gone)).is_err(), "a closed session refuses runs");
    }
}

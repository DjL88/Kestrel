//! V3's optional subject model packs (SigLIP 2 labels, RF-DETR boxes, the SAM 2.1 outline, BioCLIP 2 species) run on the
//! desktop app's own ONNX Runtime with several threads, instead of the web view's single-threaded WebAssembly. Only
//! inference happens here; the shared TypeScript prepares every input and reads every answer
//! (src/providers/nativeSession.ts), so the results follow the same rules on every platform, and anything that fails
//! here falls back to the WebAssembly path. The pinned files, the checks and the wire format live in the
//! `kestrel-vision` crate (`session.rs`), where they are tested. No network is used.
use kestrel_vision::session::{decode_run, encode_outputs, file_ok, graph_dir, store_file, NativeSession};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[derive(Default)]
pub struct NativeModels {
    next: AtomicU32,
    sessions: Mutex<HashMap<u32, Arc<Mutex<NativeSession>>>>,
}

/// The checked model files kept for native sessions, one folder per graph, in the app's cache.
fn cache_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_cache_dir().map(|dir| dir.join("native-models")).map_err(|_| "The app's cache folder could not be found.".to_string())
}

#[derive(serde::Deserialize)]
pub struct FileRef {
    name: String,
    sha256: String,
}

/// Open a session for `graph` (with its weights in `files`, under the names the graph uses) on `threads` threads. When a
/// file is not here yet (or no longer matches its pin), the answer lists what to send with `native_model_put`.
#[tauri::command]
pub async fn native_model_open<R: tauri::Runtime>(app: tauri::AppHandle<R>, state: tauri::State<'_, NativeModels>, graph: FileRef, files: Vec<FileRef>, threads: usize)
    -> Result<serde_json::Value, String> {
    let dir = graph_dir(&cache_dir(&app)?, &graph.sha256).map_err(|e| e.to_string())?;
    let all: Vec<FileRef> = std::iter::once(FileRef { name: graph.name.clone(), sha256: graph.sha256.clone() }).chain(files).collect();
    let check_dir = dir.clone();
    let names: Vec<(String, String)> = all.iter().map(|f| (f.name.clone(), f.sha256.clone())).collect();
    // Every file is read and hashed again before it is used (a changed file is never loaded).
    let missing: Vec<String> = tauri::async_runtime::spawn_blocking(move || {
        names.iter().filter(|(name, sha)| !file_ok(&check_dir, name, sha)).map(|(_, sha)| sha.clone()).collect()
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

/// Run a session once. Body: the wire format of `kestrel_vision::session::decode_run`, its header also naming the
/// session (`"session": id`). Answers the outputs in the same format, off the window's thread.
#[tauri::command]
pub async fn native_model_run(state: tauri::State<'_, NativeModels>, request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(body) = request.body() else { return Err("No input was sent.".into()) };
    if body.len() < 4 { return Err("No input was sent.".into()) }
    let len = u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    let id = serde_json::from_slice::<serde_json::Value>(body.get(4..4 + len).ok_or("The input header was cut short.")?)
        .ok().and_then(|h| h["session"].as_u64()).ok_or("The input does not name its model.")? as u32;
    let session = state.sessions.lock().map_err(|_| "busy")?.get(&id).cloned().ok_or("That model is not open.")?;
    let body = body.to_vec();
    let answer = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let (inputs, wanted) = decode_run(&body).map_err(|e| format!("{e:#}"))?;
        let mut session = session.lock().map_err(|_| "The model stopped unexpectedly.")?;
        let (outputs, ms) = session.run(inputs, wanted.as_deref()).map_err(|e| format!("{e:#}"))?;
        Ok(encode_outputs(&outputs, ms))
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

    #[test]
    fn open_put_run_close_over_ipc_with_the_pinned_rfdetr() {
        let Some(dir) = std::env::var_os("KESTREL_NATIVE_MODELS_DIR").map(PathBuf::from) else { return };
        let model = std::fs::read(dir.join("rfdetr-nano-fp16.onnx")).expect("rfdetr-nano-fp16.onnx in KESTREL_NATIVE_MODELS_DIR");
        let app = mock_builder()
            .manage(NativeModels::default())
            .invoke_handler(tauri::generate_handler![native_model_open, native_model_put, native_model_run, native_model_close])
            .build(mock_context(noop_assets())).unwrap();
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let _ = std::fs::remove_dir_all(cache_dir(app.handle()).unwrap());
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

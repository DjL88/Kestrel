#[cfg(target_os = "ios")]
mod ios_orientation;
// Tested on desktop too: it is only arithmetic.
#[cfg(any(target_os = "ios", all(test, desktop)))]
mod resize_guard;
#[cfg(target_os = "ios")]
static FILL_GUARD: resize_guard::ResizeGuard = resize_guard::ResizeGuard::new();
#[cfg(desktop)]
use kestrel_raw::nikon_he;
#[cfg(desktop)]
mod raw;
#[cfg(desktop)]
mod oauth_loopback;
#[cfg(desktop)]
mod ftp_inbox;
#[cfg(desktop)]
mod shoot_room;
#[cfg(desktop)]
mod ptp_usb;
#[cfg(desktop)]
mod ptp_ip;
#[cfg(desktop)]
mod copy_verified;
#[cfg(desktop)]
mod local_vision;
// The native model runner sits on kestrel-vision (onnxruntime), a desktop-only dependency (Cargo.toml): phones and
// tablets run V3's models in the web view. Ungated, the iOS and Android shells did not compile (#2141, 1 Dec 2026).
#[cfg(desktop)]
mod native_models;
#[cfg(desktop)]
mod external_edit;
#[cfg(desktop)]
mod preview_cache;
#[cfg(desktop)]
mod import_io;
#[cfg(desktop)]
mod developed;
// Desktop, phones and tablets: the develop pool's memory figure (V3).
mod resource_sample;
mod sent_file;
#[cfg(desktop)]
mod sftp;
#[cfg(desktop)]
mod drive_upload;
// The person's own keys in the OS credential store (BYO AI). The pure checks build everywhere; the commands are desktop only.
mod secrets;
#[cfg(desktop)]
mod edit_stage;
#[cfg(desktop)]
pub use kestrel_raw::scene_develop;
#[cfg(desktop)]
pub mod raw_precision;
#[cfg(desktop)]
mod app_menu;
#[cfg(desktop)]
use tauri::{Emitter, Manager};
#[cfg(desktop)]
use tauri_plugin_fs::FsExt;

/// Photos the system asked InFlight to open (Open With, double-click, or a path on the command line) that the page has not
/// taken yet. Kept here so a file that launches the app is not lost before the page is ready to listen.
#[cfg(desktop)]
#[derive(Default)]
struct OpenedFiles(std::sync::Mutex<Vec<String>>);

/// The listener that waits for a cloud sign-in to come back to this computer. One at a time; starting again replaces it.
#[cfg(desktop)]
#[derive(Default)]
struct OauthListener(std::sync::Mutex<Option<std::net::TcpListener>>);

/// The live-shoot FTP inbox, while the person has it switched on. One at a time; starting again replaces it.
#[cfg(desktop)]
#[derive(Default)]
struct FtpInboxState(std::sync::Mutex<Option<ftp_inbox::InboxHandle>>);

#[cfg(desktop)]
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FtpInboxInfo { port: u16, addresses: Vec<String>, received: u64, last_name: Option<String> }

#[cfg(desktop)]
fn ftp_inbox_info(handle: &ftp_inbox::InboxHandle) -> FtpInboxInfo {
    use std::sync::atomic::Ordering;
    FtpInboxInfo {
        port: handle.port,
        addresses: ftp_inbox::local_addresses(),
        received: handle.counters.received.load(Ordering::SeqCst),
        last_name: handle.counters.last_name.lock().ok().and_then(|last| last.clone()),
    }
}

/// Start receiving photos from a camera over Wi-Fi into `folder` (a folder the person chose). Tries `port` first, then
/// any free port, and says which one to type into the camera.
#[cfg(desktop)]
#[tauri::command]
fn ftp_inbox_start(state: tauri::State<'_, FtpInboxState>, folder: String, user: String, password: String, port: u16) -> Result<FtpInboxInfo, String> {
    let mut slot = state.0.lock().map_err(|_| "The camera inbox is busy. Try again.".to_string())?;
    if let Some(old) = slot.take() { old.stop(); }
    let config = ftp_inbox::InboxConfig { folder: std::path::PathBuf::from(folder), user, password };
    let handle = ftp_inbox::start(config.clone(), port)
        .or_else(|_| ftp_inbox::start(config, 0))
        .map_err(|error| format!("The camera inbox could not start: {error}"))?;
    let info = ftp_inbox_info(&handle);
    *slot = Some(handle);
    Ok(info)
}

#[cfg(desktop)]
#[tauri::command]
fn ftp_inbox_status(state: tauri::State<'_, FtpInboxState>) -> Option<FtpInboxInfo> {
    state.0.lock().ok().and_then(|slot| slot.as_ref().map(ftp_inbox_info))
}

/// The live shoot room, while the photographer has it on. One at a time; starting again replaces it.
#[cfg(desktop)]
#[derive(Default)]
struct ShootRoomState(std::sync::Mutex<Option<shoot_room::RoomHandle>>);

#[cfg(desktop)]
#[derive(serde::Serialize)]
struct ShootRoomInfo { port: u16, addresses: Vec<String> }

/// Open the room for other screens on this network. `key` is the random part of the link; tries `port`, then any.
#[cfg(desktop)]
#[tauri::command]
fn shoot_room_start(state: tauri::State<'_, ShootRoomState>, key: String, title: String, port: u16) -> Result<ShootRoomInfo, String> {
    let mut slot = state.0.lock().map_err(|_| "The shoot room is busy. Try again.".to_string())?;
    if let Some(old) = slot.take() { old.stop(); }
    let handle = shoot_room::start(key.clone(), title.clone(), port)
        .or_else(|_| shoot_room::start(key, title, 0))
        .map_err(|error| format!("The shoot room could not open: {error}"))?;
    let info = ShootRoomInfo { port: handle.port, addresses: ftp_inbox::local_addresses() };
    *slot = Some(handle);
    Ok(info)
}

/// Show one frame in the room: a screen-sized JPEG as the raw body (never the original). Headers carry what it is.
#[cfg(desktop)]
#[tauri::command]
fn shoot_room_put(state: tauri::State<'_, ShootRoomState>, request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No picture was sent.".into()) };
    let header = |name: &str| request.headers().get(name).and_then(|value| value.to_str().ok()).map(str::to_string).unwrap_or_default();
    let name = preview_cache::percent_decode(&header("x-frame-name")).unwrap_or_default();
    let rating: u8 = header("x-frame-rating").parse().unwrap_or(0);
    let slot = state.0.lock().map_err(|_| "The shoot room is busy.".to_string())?;
    let Some(room) = slot.as_ref() else { return Ok(false) };
    let mut room = room.state.lock().map_err(|_| "The shoot room is busy.".to_string())?;
    Ok(room.put(&header("x-frame-id"), &name, rating, &header("x-frame-decision"), header("x-frame-camera") == "1", bytes.to_vec()))
}

#[cfg(desktop)]
#[tauri::command]
fn shoot_room_marks(state: tauri::State<'_, ShootRoomState>, id: String, rating: u8, decision: String, removed: bool) -> bool {
    let Ok(slot) = state.0.lock() else { return false };
    let Some(room) = slot.as_ref() else { return false };
    let Ok(mut room) = room.state.lock() else { return false };
    if removed { room.remove(&id); true } else { room.set_marks(&id, rating, &decision) }
}

/// Stars and picks sent from the room since the last call, as the page sent them; the app checks each one.
#[cfg(desktop)]
#[tauri::command]
fn shoot_room_take(state: tauri::State<'_, ShootRoomState>) -> Vec<String> {
    state.0.lock().ok().and_then(|slot| slot.as_ref().and_then(|room| room.state.lock().ok().map(|mut room| room.take_marks()))).unwrap_or_default()
}

#[cfg(desktop)]
#[tauri::command]
fn shoot_room_stop(state: tauri::State<'_, ShootRoomState>) {
    if let Ok(mut slot) = state.0.lock() { if let Some(handle) = slot.take() { handle.stop(); } }
}

#[cfg(desktop)]
#[tauri::command]
fn ftp_inbox_stop(state: tauri::State<'_, FtpInboxState>) {
    if let Ok(mut slot) = state.0.lock() { if let Some(handle) = slot.take() { handle.stop(); } }
}

/// The camera tethered by USB, while the person has it connected. One at a time; opening another replaces it.
#[cfg(desktop)]
#[derive(Default)]
struct PtpUsbState(std::sync::Arc<std::sync::Mutex<Option<ptp_usb::PtpUsb>>>);

#[cfg(desktop)]
fn ptp_usb_run<T: Send + 'static>(state: &PtpUsbState, job: impl FnOnce(&mut ptp_usb::PtpUsb) -> Result<T, String> + Send + 'static) -> impl std::future::Future<Output = Result<T, String>> {
    let slot = state.0.clone();
    async move {
        tauri::async_runtime::spawn_blocking(move || {
            let mut guard = slot.lock().map_err(|_| "The camera link is busy. Try again.".to_string())?;
            let link = guard.as_mut().ok_or_else(|| "The camera is not connected.".to_string())?;
            job(link)
        }).await.map_err(|error| error.to_string())?
    }
}

#[cfg(desktop)]
fn raw_body(request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() { tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes.clone()), _ => Err("Expected bytes.".to_string()) }
}

#[cfg(desktop)]
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let Ok(value) = u8::from_str_radix(&text[index + 1..index + 3], 16) { out.push(value); index += 3; continue; }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(desktop)]
fn header_text(request: &tauri::ipc::Request<'_>, name: &str) -> Result<String, String> {
    request.headers().get(name).and_then(|value| value.to_str().ok()).map(percent_decode).ok_or_else(|| format!("Missing {name}."))
}

/// Cameras plugged in by USB that speak PTP.
#[cfg(desktop)]
#[tauri::command]
async fn ptp_usb_list() -> Result<Vec<ptp_usb::CameraInfo>, String> {
    tauri::async_runtime::spawn_blocking(ptp_usb::list).await.map_err(|error| error.to_string())?
}

/// Claim a camera's PTP interface. Returns whether it has an event channel.
#[cfg(desktop)]
#[tauri::command]
async fn ptp_usb_open(state: tauri::State<'_, PtpUsbState>, id: String) -> Result<bool, String> {
    let slot = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let link = ptp_usb::open(&id)?;
        let events = link.has_events();
        *slot.lock().map_err(|_| "The camera link is busy. Try again.".to_string())? = Some(link);
        Ok(events)
    }).await.map_err(|error| error.to_string())?
}

#[cfg(desktop)]
#[tauri::command]
async fn ptp_usb_write(state: tauri::State<'_, PtpUsbState>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let bytes = raw_body(&request)?;
    ptp_usb_run(&state, move |link| link.write(bytes, std::time::Duration::from_secs(10))).await
}

#[cfg(desktop)]
#[tauri::command]
async fn ptp_usb_read(state: tauri::State<'_, PtpUsbState>, max: usize, timeout_ms: u64) -> Result<tauri::ipc::Response, String> {
    let max = max.clamp(512, 8 * 1024 * 1024);
    let bytes = ptp_usb_run(&state, move |link| link.read(max, std::time::Duration::from_millis(timeout_ms.clamp(50, 60_000)))).await?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(desktop)]
#[tauri::command]
async fn ptp_usb_event(state: tauri::State<'_, PtpUsbState>, timeout_ms: u64) -> Result<Option<Vec<u8>>, String> {
    ptp_usb_run(&state, move |link| link.read_event(std::time::Duration::from_millis(timeout_ms.clamp(10, 5_000)))).await
}

#[cfg(desktop)]
#[tauri::command]
fn ptp_usb_close(state: tauri::State<'_, PtpUsbState>) {
    if let Ok(mut slot) = state.0.lock() { slot.take(); }
}

/// Cameras tethered over Wi-Fi (PTP/IP): their command and event connections, by number (src/core/ptpIp.ts).
#[cfg(desktop)]
#[derive(Default)]
struct PtpIpState(std::sync::Arc<ptp_ip::Links>);

/// Connect one TCP stream to a camera on the local network (port 15740 unless given). Returns its number.
#[cfg(desktop)]
#[tauri::command]
async fn ptp_ip_connect(state: tauri::State<'_, PtpIpState>, host: String, port: Option<u16>) -> Result<u32, String> {
    let links = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || links.connect(&host, port.unwrap_or(ptp_ip::PTPIP_PORT), std::time::Duration::from_secs(5)))
        .await.map_err(|error| error.to_string())?
}

/// Send bytes on one stream (header x-link: its number; body: the bytes).
#[cfg(desktop)]
#[tauri::command]
async fn ptp_ip_write(state: tauri::State<'_, PtpIpState>, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let id: u32 = header_text(&request, "x-link")?.parse().map_err(|_| "Unknown link.".to_string())?;
    let bytes = raw_body(&request)?;
    let links = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || links.write(id, &bytes, std::time::Duration::from_secs(10)))
        .await.map_err(|error| error.to_string())?
}

/// What has arrived on one stream (empty when nothing came within the time).
#[cfg(desktop)]
#[tauri::command]
async fn ptp_ip_read(state: tauri::State<'_, PtpIpState>, link: u32, max: usize, timeout_ms: u64) -> Result<tauri::ipc::Response, String> {
    let links = state.0.clone();
    let max = max.clamp(512, 8 * 1024 * 1024);
    let bytes = tauri::async_runtime::spawn_blocking(move || links.read(link, max, std::time::Duration::from_millis(timeout_ms.clamp(1, 60_000))))
        .await.map_err(|error| error.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(desktop)]
#[tauri::command]
fn ptp_ip_close(state: tauri::State<'_, PtpIpState>, link: u32) {
    state.0.close(link);
}

/// Copy to: copy one original into a copy folder, verified by SHA-256 read-back, never overwriting (copy_verified.rs).
#[cfg(desktop)]
#[tauri::command]
async fn copy_original_verified(source: String, folder: String, name: String) -> Result<copy_verified::VerifiedCopy, String> {
    tauri::async_runtime::spawn_blocking(move || copy_verified::copy_verified(std::path::Path::new(&source), std::path::Path::new(&folder), &name))
        .await.map_err(|error| error.to_string())?
}

/// Save one tethered frame into the live-shoot folder (headers x-folder and x-name, percent-encoded; body: the file).
#[cfg(desktop)]
#[tauri::command]
async fn tether_save_frame(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let folder = std::path::PathBuf::from(header_text(&request, "x-folder")?);
    let name = header_text(&request, "x-name")?;
    let bytes = raw_body(&request)?;
    tauri::async_runtime::spawn_blocking(move || ptp_usb::save_frame(&folder, &name, &bytes).map(|path| path.display().to_string()))
        .await.map_err(|error| error.to_string())?
}

/// Start listening for the sign-in redirect and return the redirect address to give the provider.
#[cfg(desktop)]
#[tauri::command]
fn oauth_listen_start(state: tauri::State<'_, OauthListener>) -> Result<String, String> {
    let listener = oauth_loopback::bind(oauth_loopback::PORT).map_err(|_| "Another sign-in is already open, or something else is using the sign-in port. Close it and try again.".to_string())?;
    *state.0.lock().map_err(|_| "Sign-in is busy. Try again.".to_string())? = Some(listener);
    Ok(format!("http://localhost:{}{}", oauth_loopback::PORT, oauth_loopback::CALLBACK_PATH))
}

/// Wait for the one redirect and return its query string (`code` and `state`, or `error`). The page checks `state`.
#[cfg(desktop)]
#[tauri::command]
async fn oauth_listen_wait(app: tauri::AppHandle, state: tauri::State<'_, OauthListener>, timeout_secs: u64) -> Result<String, String> {
    let listener = state.0.lock().map_err(|_| "Sign-in is busy. Try again.".to_string())?.take().ok_or_else(|| "No sign-in is waiting.".to_string())?;
    let timeout = std::time::Duration::from_secs(timeout_secs.clamp(10, 600));
    let result = tauri::async_runtime::spawn_blocking(move || oauth_loopback::wait_for_callback(&listener, timeout))
        .await
        .map_err(|_| "Sign-in stopped unexpectedly.".to_string())?;
    // Bring InFlight back in front of the browser once the answer has arrived (not on a timeout).
    if result.is_ok() {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
    result
}

/// Stop listening, for example when the person closes the browser tab and cancels.
#[cfg(desktop)]
#[tauri::command]
fn oauth_listen_stop(state: tauri::State<'_, OauthListener>) {
    if let Ok(mut held) = state.0.lock() { *held = None; }
}

/// Only picture files InFlight can read. Anything else handed to the app is ignored.
#[cfg(desktop)]
fn is_photo(path: &std::path::Path) -> bool {
    // Keep in step with PHOTO_EXTENSIONS in src/core/rawFormats.ts (a unit test there compares them).
    const KNOWN: [&str; 25] = ["jpg", "jpeg", "png", "webp", "heic", "heif", "hif", "nef", "nrw", "arw", "srf", "sr2", "cr2", "cr3", "raf", "rw2", "orf", "pef", "dng", "srw", "3fr", "fff", "iiq", "rwl", "mos"];
    path.is_file() && path.extension().and_then(|e| e.to_str()).map(|e| KNOWN.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

/// Let the page read exactly these files, remember them, and tell the page. The window can read only what the person opened.
#[cfg(desktop)]
fn queue_opened_files(app: &tauri::AppHandle, paths: Vec<std::path::PathBuf>) {
    let accepted: Vec<String> = paths.into_iter().filter(|path| is_photo(path))
        .filter(|path| app.fs_scope().allow_file(path).is_ok())
        .map(|path| path.to_string_lossy().into_owned()).collect();
    if accepted.is_empty() { return; }
    if let Ok(mut pending) = app.state::<OpenedFiles>().0.lock() { pending.extend(accepted); }
    let _ = app.emit("open-files", ());
}

/// The working folder for files sent to another editor: inside the app's data folder, never beside an original.
#[cfg(desktop)]
fn external_edit_folder(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map(|dir| dir.join(external_edit::WORKING_FOLDER))
        .map_err(|_| "InFlight could not find its own data folder.".to_string())
}

/// Write the edit the page sends (a 16-bit PNG) as a 16-bit TIFF, tagged with its colour profile, in the working folder and open it in the chosen app
/// (header `x-open-with`, a path to the app) or the system's default app for TIFF files. Returns the TIFF's path and stamp.
#[cfg(desktop)]
#[tauri::command]
async fn external_edit_send(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<serde_json::Value, String> {
    use tauri_plugin_opener::OpenerExt;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No picture was sent.".into()) };
    let bytes = bytes.to_vec();
    let header = |name: &str| request.headers().get(name).and_then(|value| value.to_str().ok()).map(external_edit::percent_decode).transpose();
    let name = external_edit::safe_file_name(&header("x-file-name")?.unwrap_or_else(|| "InFlight edit".into()), "tif")?;
    let open_with = header("x-open-with")?.filter(|value| !value.is_empty()).map(std::path::PathBuf::from);
    if let Some(chosen) = &open_with { external_edit::check_app(std::env::consts::OS, chosen)?; }
    let folder = external_edit_folder(&app)?;
    let path = tauri::async_runtime::spawn_blocking(move || {
        let tiff = external_edit::png_to_tiff16(&bytes)?;
        external_edit::write_new(&folder, &name, &tiff)
    }).await.map_err(|_| "The TIFF could not be written.".to_string())??;
    match &open_with {
        Some(chosen) => {
            let (program, args) = external_edit::launch_plan(std::env::consts::OS, chosen, &path);
            std::process::Command::new(program).args(args).spawn()
                .map_err(|_| "The other app did not open. The TIFF is saved in InFlight's working folder.".to_string())?;
        }
        None => app.opener().open_path(path.to_string_lossy(), None::<&str>)
            .map_err(|_| "No app on this computer opened the TIFF. Choose an app instead.".to_string())?,
    }
    let stamp = external_edit::stamp(&path).ok_or_else(|| "The TIFF could not be checked after writing.".to_string())?;
    Ok(serde_json::json!({ "path": path.to_string_lossy(), "size": stamp.size, "modifiedMs": stamp.modified_ms }))
}

/// The size and modified time of a file InFlight sent to another app, or nothing when it has gone.
#[cfg(desktop)]
#[tauri::command]
fn external_edit_stamp(app: tauri::AppHandle, path: String) -> Result<Option<external_edit::FileStamp>, String> {
    let folder = external_edit_folder(&app)?;
    let path = std::path::PathBuf::from(path);
    if !path.exists() { return Ok(None); }
    if !external_edit::is_inside(&folder, &path) { return Err("That file is not one InFlight sent to another app.".into()); }
    Ok(external_edit::stamp(&path))
}

/// Read the TIFF the other app saved and write it as a new 16-bit PNG in the working folder, which the page may then
/// read and import, keeping the colour profile the other app saved. Returns the PNG's path, the bits per channel the
/// other app saved and its ICC profile (bytes) when it has one.
#[cfg(desktop)]
#[tauri::command]
async fn external_edit_bring_back(app: tauri::AppHandle, path: String, name: String) -> Result<serde_json::Value, String> {
    let folder = external_edit_folder(&app)?;
    let name = external_edit::safe_file_name(&name, "png")?;
    let source = std::path::PathBuf::from(path);
    let place = folder.clone();
    let (png_path, returned) = tauri::async_runtime::spawn_blocking(move || {
        let tiff = external_edit::read_returned(&place, &source)?;
        let returned = external_edit::tiff_to_png16(&tiff)?;
        external_edit::write_new(&place, &name, &returned.png).map(|written| (written, returned))
    }).await.map_err(|_| "The saved file could not be read.".to_string())??;
    app.fs_scope().allow_file(&png_path).map_err(|_| "InFlight could not open the returned picture.".to_string())?;
    Ok(serde_json::json!({ "path": png_path.to_string_lossy(), "bits": returned.bits, "profile": returned.profile }))
}

/// The photos waiting to be opened, handed over once.
#[cfg(desktop)]
#[tauri::command]
fn take_opened_files(state: tauri::State<'_, OpenedFiles>) -> Vec<String> {
    state.0.lock().map(|mut pending| std::mem::take(&mut *pending)).unwrap_or_default()
}

/// Develop a RAW file the page sends as raw bytes, and return the picture as JPEG bytes: full size, or half the sensor's
/// width and height when the page asks for the screen-size copy (header `x-develop-size: screen`).
#[cfg(desktop)]
#[tauri::command]
async fn develop_raw(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No file was sent.".into()) };
    let bytes = bytes.to_vec();
    // The file's extension, so the system decoder on a Mac knows what it is given.
    let extension = request.headers().get("x-file-extension").and_then(|value| value.to_str().ok())
        .filter(|value| value.chars().all(|c| c.is_ascii_alphanumeric()) && !value.is_empty() && value.len() <= 5).unwrap_or("nef").to_string();
    let screen = request.headers().get("x-develop-size").and_then(|value| value.to_str().ok()) == Some("screen");
    // A decoder can panic on a damaged file; run it apart so that becomes an error message, not a crash.
    let jpeg = tauri::async_runtime::spawn_blocking(move || raw::develop_any(&bytes, &extension, screen))
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    Ok(tauri::ipc::Response::new(jpeg))
}

/// The app's own preview folder (x-std-disk-previews): derived pictures only, never an original.
#[cfg(desktop)]
fn preview_root(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map(|dir| dir.join("previews")).map_err(|_| "The app's data folder could not be found.".to_string())
}

/// Make the disk previews (400 px, 2,200 px, and the 2,560 px smart preview) for photos named by their paths, on
/// `threads` threads, then hold the folder to `limit_bytes`. The page sends paths, never the RAW bytes.
#[cfg(desktop)]
#[tauri::command]
async fn preview_cache_build(app: tauri::AppHandle, requests: Vec<preview_cache::BuildRequest>, threads: usize, limit_bytes: Option<u64>) -> Result<Vec<preview_cache::BuildResult>, String> {
    let root = preview_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let develop = |bytes: &[u8], extension: &str| raw::develop_any(bytes, extension, true);
        let results = preview_cache::build_many(&root, &requests, threads, &develop);
        if let Some(limit) = limit_bytes { preview_cache::trim(&root, limit); }
        results
    }).await.map_err(|_| "The previews could not be made.".to_string())
}

/// The machine's CPU load and free memory for the task scheduler (resource_sample.rs). Cheap: called every few seconds.
/// Desktop, phones and tablets.
#[tauri::command]
fn resource_sample(state: tauri::State<'_, resource_sample::Sampler>) -> Result<resource_sample::Sample, String> {
    state.sample().ok_or_else(|| "The system figures could not be read.".to_string())
}

/// The size and modified time of many photos in one call (import_io.rs): the folder look-through made one call per photo.
#[cfg(desktop)]
#[tauri::command]
async fn photo_stats(app: tauri::AppHandle, paths: Vec<String>) -> Result<Vec<Option<import_io::PhotoStat>>, String> {
    if paths.len() > import_io::MAX_STAT_PATHS { return Err("Too many photos in one request.".into()); }
    let scope = app.fs_scope();
    tauri::async_runtime::spawn_blocking(move || import_io::stats(&paths, &|path| scope.is_allowed(path)))
        .await.map_err(|_| "The photos could not be looked at.".to_string())
}

/// A photo's SHA-256, read here once at the drive's speed (import_io.rs), instead of a MiB at a time across the bridge.
#[cfg(desktop)]
#[tauri::command]
async fn photo_fingerprint(app: tauri::AppHandle, path: String, size: Option<u64>) -> Result<import_io::Fingerprint, String> {
    let path = std::path::PathBuf::from(path);
    if !app.fs_scope().is_allowed(&path) { return Err("InFlight has not been given this file.".into()); }
    tauri::async_runtime::spawn_blocking(move || import_io::fingerprint(&path, size))
        .await.map_err(|_| "The original could not be read.".to_string())?
}

/// Store previews from a picture the page decoded itself (a HEIF photo): the body is a JPEG or PNG at most 2,560 px
/// across, never the original; header `x-preview-key` is the cache key, percent-encoded.
#[cfg(desktop)]
#[tauri::command]
async fn preview_cache_store(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<preview_cache::BuildResult, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No picture was sent.".into()) };
    let key = request.headers().get("x-preview-key").and_then(|value| value.to_str().ok()).and_then(preview_cache::percent_decode)
        .ok_or_else(|| "No cache key was given.".to_string())?;
    let bytes = bytes.to_vec();
    let root = preview_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || preview_cache::store_picture(&root, &key, &bytes))
        .await.map_err(|_| "The previews could not be made.".to_string())
}

/// One stored preview as JPEG bytes, or an error when there is none.
#[cfg(desktop)]
#[tauri::command]
async fn preview_cache_read(app: tauri::AppHandle, key: String, level: preview_cache::Level) -> Result<tauri::ipc::Response, String> {
    let root = preview_root(&app)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || preview_cache::read(&root, &key, level))
        .await.map_err(|_| "The preview could not be read.".to_string())?;
    bytes.map(tauri::ipc::Response::new).ok_or_else(|| "missing".to_string())
}

#[cfg(desktop)]
#[tauri::command]
async fn preview_cache_rotate(app: tauri::AppHandle, key: String, degrees: u32) -> Result<(), String> {
    let root = preview_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || preview_cache::rotate(&root, &key, degrees))
        .await.map_err(|_| "The preview could not be turned.".to_string())?
}

/// How much the preview folder holds; with `limit_bytes`, first remove the least recently used beyond it.
#[cfg(desktop)]
#[tauri::command]
async fn preview_cache_usage(app: tauri::AppHandle, limit_bytes: Option<u64>) -> Result<preview_cache::Usage, String> {
    let root = preview_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || match limit_bytes { Some(limit) => preview_cache::trim(&root, limit), None => preview_cache::usage(&root) })
        .await.map_err(|_| "The preview folder could not be read.".to_string())
}

/// Remove every stored preview. Originals, projects and edits are not touched.
#[cfg(desktop)]
#[tauri::command]
async fn preview_cache_clear(app: tauri::AppHandle) -> Result<preview_cache::Usage, String> {
    let root = preview_root(&app)?;
    tauri::async_runtime::spawn_blocking(move || preview_cache::clear(&root))
        .await.map_err(|_| "The preview folder could not be cleared.".to_string())
}

/// Develop a RAW file to its full-size 16-bit picture (width, height, then RGB16 samples; `kestrel_raw::rgb16_bytes`).
/// The page runs InFlight's shared edit maths on it for the 16-bit export, exactly as the web build does. Also in the phone
/// and tablet apps (V3's develop service, src/v3/engine/developService.ts): the same picture as the WebAssembly develop,
/// byte for byte, on every core.
#[tauri::command]
async fn develop_raw_rgb16(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let bytes = sent_file::bytes(request.body())?;
    let picture = tauri::async_runtime::spawn_blocking(move || kestrel_raw::develop_rgb16(&bytes).map(|image| kestrel_raw::rgb16_bytes(&image)))
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    Ok(tauri::ipc::Response::new(picture))
}

/// The Rust edit stage on a 16-bit picture, on every core (`edit_stage.rs`; framed body, staged picture back). Behind the
/// 'rust-stage' flag, off by default; the engine still uses the TypeScript stage.
#[cfg(desktop)]
#[tauri::command]
async fn edit_stage_rgb16(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No picture was sent.".into()) };
    let bytes = bytes.to_vec();
    let staged = tauri::async_runtime::spawn_blocking(move || edit_stage::run(&bytes))
        .await
        .map_err(|_| "The edit could not be made.".to_string())??;
    Ok(tauri::ipc::Response::new(staged))
}

/// `develop_raw_rgb16` for an original this app reads itself (a linked desktop original, inside the file-system scope the
/// person granted), so the RAW never crosses the bridge on its way in: an export's full develop sent the whole file (60
/// MB for a Z 8 photo) from the page first. The file must still be `size` bytes. The picture (the same bytes as
/// `develop_raw_rgb16` returns) is held here and read by the page in pieces with `developed_take` (developed.rs): one
/// 272 MB response took the Linux bridge about 10 s. Returns the ticket and the picture's length in bytes.
#[cfg(desktop)]
#[tauri::command]
async fn develop_raw_rgb16_at(app: tauri::AppHandle, path: String, size: u64) -> Result<(u64, u64), String> {
    let path = std::path::PathBuf::from(path);
    let scope = app.fs_scope();
    let picture = tauri::async_runtime::spawn_blocking(move || {
        // Only a path inside the scope the person granted (import_io::read_granted), read-only.
        let bytes = import_io::read_granted(&path, size, &|path| scope.is_allowed(path))?;
        kestrel_raw::develop_rgb16(&bytes).map(|image| kestrel_raw::rgb16_bytes(&image))
    })
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    let length = picture.len() as u64;
    Ok((app.state::<developed::Developed>().put(picture), length))
}

/// A piece of a picture `develop_raw_rgb16_at` holds: at most `length` bytes from `offset`, as they are.
#[cfg(desktop)]
#[tauri::command]
fn developed_take(state: tauri::State<'_, developed::Developed>, ticket: u64, offset: u64, length: u64) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(state.take(ticket, offset as usize, length as usize)?))
}

/// Let a held picture go unread (the page stopped reading it).
#[cfg(desktop)]
#[tauri::command]
fn developed_drop(state: tauri::State<'_, developed::Developed>, ticket: u64) { state.drop_ticket(ticket); }

/// The half-size 16-bit develop for edits (`kestrel_raw::develop_rgb16_half_sized`, the same develop the web build's
/// WebAssembly runs): each 2 x 2 sensor block becomes one pixel, a quarter of the full develop's pixels and work. The
/// first 8 bytes are the full develop's width and height (u32, little-endian, turned as the camera was held), then the
/// picture as `kestrel_raw::rgb16_bytes` lays it out. Sensors the half path doesn't cover come back at full size (read
/// the picture's own size). Exports and the 100% view keep `develop_raw_rgb16`. Desktop, phones and tablets: the file
/// arrives as raw bytes, or as base64 on Android (`sent_file.rs`).
#[tauri::command]
async fn develop_raw_rgb16_half(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let bytes = sent_file::bytes(request.body())?;
    let out = tauri::async_runtime::spawn_blocking(move || {
        kestrel_raw::develop_rgb16_half_sized(&bytes).map(|(image, (width, height))| sized_rgb16(width, height, &kestrel_raw::rgb16_bytes(&image)))
    })
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    Ok(tauri::ipc::Response::new(out))
}

/// The full develop's size (u32 LE each) ahead of an `rgb16_bytes` picture: the layout `develop_raw_rgb16_half` returns.
fn sized_rgb16(width: u32, height: u32, picture: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(8 + picture.len());
    out.extend_from_slice(&width.to_le_bytes());
    out.extend_from_slice(&height.to_le_bytes());
    out.extend_from_slice(picture);
    out
}

/// The recovery develop (`kestrel_raw::develop_rgb16_recovery`: highlights brought back, src/core/highlightRecovery.ts),
/// natively on every core: the same picture as the WebAssembly `kr_develop16_recovery`. Body: the RAW file, as
/// `develop_raw_rgb16` takes it (raw bytes, or base64 on Android). Headers: `x-kestrel-recovery-ev` (thousandths of an EV,
/// -3000 to -1, the WebAssembly develop's rounding) and `x-kestrel-half` ("1": the half-size editing copy, laid out as
/// `develop_raw_rgb16_half` returns it, the full develop's size first; otherwise the full-size picture as
/// `develop_raw_rgb16` returns it). The original is only read.
#[tauri::command]
async fn develop_raw_rgb16_recovery(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let header = |name: &str| request.headers().get(name).and_then(|value| value.to_str().ok()).map(str::to_owned);
    let ev = recovery_ev_from_header(header("x-kestrel-recovery-ev").as_deref())?;
    let half = header("x-kestrel-half").as_deref() == Some("1");
    let bytes = sent_file::bytes(request.body())?;
    let out = tauri::async_runtime::spawn_blocking(move || {
        kestrel_raw::develop_rgb16_recovery(&bytes, ev, half).map(|(image, (width, height))| {
            let picture = kestrel_raw::rgb16_bytes(&image);
            if half { sized_rgb16(width, height, &picture) } else { picture }
        })
    })
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    Ok(tauri::ipc::Response::new(out))
}

/// `develop_raw_rgb16_at` for the recovery develop at full size (an export of a linked desktop original with its
/// highlights brought back): the app reads the original itself and holds the picture for `developed_take`, in pieces.
/// `ev_milli` as `x-kestrel-recovery-ev`. Returns the ticket and the picture's length in bytes.
#[cfg(desktop)]
#[tauri::command]
async fn develop_raw_rgb16_recovery_at(app: tauri::AppHandle, path: String, size: u64, ev_milli: i32) -> Result<(u64, u64), String> {
    let ev = recovery_ev_from_header(Some(&ev_milli.to_string()))?;
    let path = std::path::PathBuf::from(path);
    let scope = app.fs_scope();
    let picture = tauri::async_runtime::spawn_blocking(move || {
        // Only a path inside the scope the person granted (import_io::read_granted), read-only.
        let bytes = import_io::read_granted(&path, size, &|path| scope.is_allowed(path))?;
        kestrel_raw::develop_rgb16_recovery(&bytes, ev, false).map(|(image, _)| kestrel_raw::rgb16_bytes(&image))
    })
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    let length = picture.len() as u64;
    Ok((app.state::<developed::Developed>().put(picture), length))
}

/// The recovery's exposure offset from its header: thousandths of an EV, below 0, at most 3 EV.
fn recovery_ev_from_header(value: Option<&str>) -> Result<f32, String> {
    let milli: i32 = value.and_then(|v| v.trim().parse().ok()).ok_or_else(|| "The highlight recovery amount is missing.".to_string())?;
    if !(-3000..0).contains(&milli) {
        return Err("The highlight recovery amount is out of range.".into());
    }
    Ok(milli as f32 / 1000.0)
}

/// Experimental: develop a RAW file straight to a 16-bit TIFF (see `raw_precision.rs`). Nikon HE/HE* goes through the
/// same sensor decode as the editor (`nikon_he.rs`). No colour profile yet; refuses rather than silently falling back to
/// 8-bit. Offered as an extra download, not the default editing path, until ICC handling is in place.
#[cfg(desktop)]
#[tauri::command]
async fn develop_raw_precision(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No file was sent.".into()) };
    let bytes = bytes.to_vec();
    let tiff = tauri::async_runtime::spawn_blocking(move || raw_precision::develop_raw_rgb16_tiff(&bytes))
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    Ok(tauri::ipc::Response::new(tiff))
}

/// POC: apply supported parametric tone edits in the native 16-bit path.
/// Unsupported edits must be rejected in the UI; native validation independently
/// rejects malformed or out-of-range recipes. Original RAW bytes are read-only.
#[cfg(desktop)]
#[tauri::command]
async fn develop_raw_precision_edited(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let recipe = request.headers().get("x-kestrel-master-edit")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "A validated 16-bit RAW edit recipe is required.".to_string())?;
    let edit = raw_precision::parse_master_edit(recipe)?;
    let framing_json = request.headers().get("x-kestrel-master-framing")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "A validated RAW master crop is required.".to_string())?;
    let framing = raw_precision::parse_master_framing(framing_json)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("No original RAW file was sent.".into());
    };
    let bytes = bytes.to_vec();
    let tiff = tauri::async_runtime::spawn_blocking(move ||
        raw_precision::develop_raw_rgb16_tiff_with_edit_and_framing(&bytes, edit, framing))
        .await
        .map_err(|_| "The 16-bit RAW renderer could not finish.".to_string())??;
    Ok(tauri::ipc::Response::new(tiff))
}

/// A lossless DNG copy of a Nikon High Efficiency RAW's sensor data, for editors and tools that cannot read HE/HE*.
/// Returned to the page, which asks where to save it; the original is only read.
#[cfg(desktop)]
#[tauri::command]
async fn raw_dng_copy(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No file was sent.".into()) };
    let bytes = bytes.to_vec();
    let dng = tauri::async_runtime::spawn_blocking(move || nikon_he::dng_copy(&bytes))
        .await
        .map_err(|_| "This RAW file could not be read.".to_string())??;
    Ok(tauri::ipc::Response::new(dng))
}

/// Which sensor decoder a RAW needs, from the first few megabytes the page sends: "nikon-he", "nikon-he-star", or
/// "other". Lets the page say plainly how a picture was made, and offer a DNG copy only where one helps.
#[cfg(desktop)]
#[tauri::command]
fn raw_sensor_mode(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("No file was sent.".into()) };
    let file_len = request.headers().get("x-file-length").and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<usize>().ok()).filter(|&len| len >= bytes.len()).unwrap_or(bytes.len());
    // ticoraw bounds-checks every structure and never panics on hostile input; the guard is belt and braces.
    // ticoraw bounds-checks every structure; the guard is belt and braces. "need-more": send more of the file.
    let verdict = std::panic::catch_unwind(|| nikon_he::prefix_verdict(bytes, file_len)).unwrap_or(nikon_he::PrefixVerdict::NotHighEfficiency);
    Ok(match verdict {
        nikon_he::PrefixVerdict::HighEfficiency(mode) => mode.label(),
        nikon_he::PrefixVerdict::NeedMore => "need-more",
        nikon_he::PrefixVerdict::NotHighEfficiency => "other",
    }.to_string())
}

/// iPhone: upright, except while a photo is full screen (see `ios_orientation.rs`). iPad and every other platform: nothing
/// to do here, so the page may call this anywhere and it only ever acts on an iPhone.
#[cfg(mobile)]
#[tauri::command]
fn set_landscape_allowed(window: tauri::WebviewWindow, allowed: bool) {
    #[cfg(target_os = "ios")]
    let _ = window.with_webview(move |webview| {
        // SAFETY: `with_webview` runs this on the main thread with the window's live view controller.
        unsafe {
            ios_orientation::apply(webview.view_controller().cast(), allowed);
            ios_orientation::fill_window(webview.inner().cast());
        }
    });
    #[cfg(not(target_os = "ios"))]
    let _ = (window, allowed);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // One InFlight at a time (desktop). Opening it again, from the Start menu, the Dock or "Open with", brings the window
    // that is already open to the front and gives it the photos it was asked to open. Two copies on the same project
    // store competed for its files and tasks (owner's test). Registered first, as the plugin requires.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        queue_opened_files(app, argv.into_iter().skip(1).map(std::path::PathBuf::from).collect());
    }));
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        // Lets the app talk to the person's own storage (S3-compatible, WebDAV) without a website's cross-origin limits.
        .plugin(tauri_plugin_http::init())
        // Remembers which folders the person allowed, so a chosen sync or backup folder still works after a restart.
        .plugin(tauri_plugin_persisted_scope::init());

    // Phones and tablets: the native 16-bit develop and the memory figure that sizes it (V3), beside the orientation call.
    #[cfg(mobile)]
    let builder = builder
        .manage(resource_sample::Sampler::new())
        .invoke_handler(tauri::generate_handler![set_landscape_allowed, develop_raw_rgb16, develop_raw_rgb16_half, develop_raw_rgb16_recovery, resource_sample]);

    // iOS: make the web view cover the whole window once the page has loaded and again when the window changes size
    // (turning the phone). Nothing in the page calls this any more (the old orientation provider went with the previous
    // interface), and without it the page measures itself two safe areas short and leaves a grey band under the footer.
    #[cfg(target_os = "ios")]
    let builder = builder
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = webview.with_webview(|platform| {
                    // SAFETY: `with_webview` runs this on the main thread with the live WKWebView.
                    unsafe { ios_orientation::fill_window(platform.inner().cast()) }
                });
            }
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Resized(size) = event {
                if !FILL_GUARD.changed(size.width, size.height) {
                    return;
                }
                if let Some(webview_window) = tauri::Manager::get_webview_window(window, window.label()) {
                    let _ = webview_window.with_webview(|platform| {
                        // SAFETY: as above.
                        unsafe { ios_orientation::fill_window(platform.inner().cast()) }
                    });
                }
            }
        });

    // Menus, restart and the updater exist on desktop only.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(OpenedFiles::default())
        .manage(developed::Developed::default())
        .manage(OauthListener::default())
        .manage(FtpInboxState::default())
        .manage(ShootRoomState::default())
        .manage(PtpUsbState::default())
        .manage(PtpIpState::default())
        .manage(drive_upload::Jobs::default())
        .manage(local_vision::VisionState::default())
        .manage(native_models::NativeModels::default())
        .manage(resource_sample::Sampler::new())
        .invoke_handler(tauri::generate_handler![develop_raw, develop_raw_rgb16, develop_raw_rgb16_at, developed_take, developed_drop, develop_raw_rgb16_half, develop_raw_rgb16_recovery, develop_raw_rgb16_recovery_at, edit_stage_rgb16, preview_cache_build, photo_stats, photo_fingerprint, resource_sample, preview_cache_store, preview_cache_read, preview_cache_rotate, preview_cache_usage, preview_cache_clear, develop_raw_precision, develop_raw_precision_edited, raw_dng_copy, raw_sensor_mode, take_opened_files, external_edit_send, external_edit_stamp, external_edit_bring_back, oauth_listen_start, oauth_listen_wait, oauth_listen_stop, ftp_inbox_start, ftp_inbox_status, ftp_inbox_stop, shoot_room_start, shoot_room_put, shoot_room_marks, shoot_room_take, shoot_room_stop, local_vision::local_vision_status, local_vision::local_vision_describe, local_vision::local_vision_metrics, local_vision::local_vision_measure, native_models::native_model_open, native_models::native_model_put, native_models::native_model_run, native_models::native_model_close, app_menu::menu_set_enabled, ptp_usb_list, ptp_usb_open, ptp_usb_write, ptp_usb_read, ptp_usb_event, ptp_usb_close, tether_save_frame, sftp::sftp_test, sftp::sftp_put, sftp::sftp_get, sftp::sftp_list, sftp::sftp_remove, secrets::secret_get, secrets::secret_set, secrets::secret_delete, ptp_ip_connect, ptp_ip_write, ptp_ip_read, ptp_ip_close, copy_original_verified, drive_upload::drive_upload, drive_upload::drive_upload_stop])
        .menu(|app| app_menu::build(app))
        .on_menu_event(|app, event| {
            let id = event.id().0.clone();
            // Help links open in the system browser; every other choice goes to the page (src/v2/ui/commands/menuMap.ts).
            if let Some(url) = app_menu::site_link_for(&id) {
                use tauri_plugin_opener::OpenerExt;
                let _ = app.opener().open_url(url, None::<&str>);
                return;
            }
            let _ = app.emit("menu", id);
        });

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building InFlight");
    // Windows and Linux pass the file to open as an argument when the app starts.
    #[cfg(desktop)]
    queue_opened_files(app.handle(), std::env::args_os().skip(1).map(std::path::PathBuf::from).collect());
    app.run(|_handle, _event| {
        // macOS delivers Open With and double-clicks as an event, both at launch and while the app is running.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            queue_opened_files(_handle, urls.into_iter().filter_map(|url| url.to_file_path().ok()).collect());
        }
    });
}

#[cfg(all(test, desktop))]
mod open_with_tests {
    use super::is_photo;

    #[test]
    fn only_existing_picture_files_are_accepted() {
        let dir = std::env::temp_dir().join(format!("kestrel-open-with-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let nef = dir.join("DSC_0001.NEF");
        let heic = dir.join("IMG_0001.HEIC");
        let hif = dir.join("R5_0001.hif");
        let text = dir.join("notes.txt");
        let script = dir.join("run.sh");
        for path in [&nef, &heic, &hif, &text, &script] { std::fs::write(path, b"x").unwrap(); }
        assert!(is_photo(&nef), "a RAW file, whatever its letter case");
        assert!(is_photo(&heic) && is_photo(&hif), "HEIF photos from phones and cameras");
        assert!(!is_photo(&text) && !is_photo(&script), "other file types are ignored");
        assert!(!is_photo(&dir.join("missing.jpg")), "a path that does not exist is ignored");
        assert!(!is_photo(&dir), "a folder is ignored");
        std::fs::remove_dir_all(&dir).ok();
    }
}

#[cfg(test)]
mod recovery_header_tests {
    use super::recovery_ev_from_header;

    #[test]
    fn the_recovery_amount_is_thousandths_below_zero_and_at_most_three_ev() {
        assert_eq!(recovery_ev_from_header(Some("-1875")), Ok(-1.875));
        assert_eq!(recovery_ev_from_header(Some(" -3000 ")), Ok(-3.0));
        for bad in [None, Some(""), Some("0"), Some("12"), Some("-3001"), Some("-1.5"), Some("x")] {
            assert!(recovery_ev_from_header(bad).is_err(), "{bad:?}");
        }
    }
}

//! Copy to a cloud drive from the desktop app (owner, 1 Dec 2026): the app itself reads a file on this device and uploads
//! it to Dropbox, Google Drive or OneDrive, so no photo bytes cross into the web view (large data over the bridge crashed
//! an older build). The web view sends only the path, where it goes, the SHA-256 it measured and a fresh access token; it
//! gets back the same result shape as src/providers/driveWriter.ts (`CopyResult` in src/core/copyDestination.ts), plus a
//! `drive-upload-progress` event per piece. The rules are the web writer's:
//!
//! - **Never an overwrite.** The name is looked up first and each service is asked to refuse a clash itself (Dropbox
//!   `mode: add` with a strict conflict, Graph `conflictBehavior: fail`, Drive by name in the folder). A clash comes back
//!   as `exists`, with the existing file's hash where the service gives it.
//! - **Verified before it counts.** The bytes are hashed as they are read; the service's own hash of what it stored must
//!   match (Dropbox content hash, Drive sha256Checksum, OneDrive sha256Hash), else the copy is read back and hashed here.
//! - **Only a file the caller already knows.** Before anything is sent, the whole file is hashed and must match the
//!   SHA-256 the caller gave, so this command cannot be used to send a file the page has not already measured. A file
//!   that changes while it is sent is reported as failed.
//! - **Never held whole.** One piece (about 8 MiB) at a time; Stop is honoured between pieces.
//!
//! File and folder names arrive already made safe by `copyPathParts` (TypeScript), so the web and the app name copies
//! the same way; here they are only checked again, and refused rather than changed.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri_plugin_http::reqwest;

#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Dropbox,
    Googledrive,
    Onedrive,
}

/// What the page asks for. `folders` and `name` come from `copyPathParts`; `root` is the destination's root (a Dropbox or
/// OneDrive path, or the id of a Drive folder; "" or "root" for the top).
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UploadRequest {
    pub path: String,
    pub kind: Kind,
    pub root: String,
    pub folders: Vec<String>,
    pub name: String,
    pub sha256: String,
    pub access_token: String,
    pub job_id: String,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct CopyHash {
    pub kind: &'static str,
    pub value: String,
}

/// The same JSON as `CopyResult` in src/core/copyDestination.ts.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum CopyResult {
    Verified { path: String, verified: bool, hash: CopyHash },
    Exists {
        refused: &'static str,
        path: String,
        existing: Option<CopyHash>,
        /// Whether the file already there has the very same bytes, when its hash says so (Dropbox or SHA-256); left out
        /// when unknown (no hash, or OneDrive's SHA-1 only).
        #[serde(skip_serializing_if = "Option::is_none")]
        same: Option<bool>,
    },
    Refused {
        refused: &'static str,
        path: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
}

fn verified(path: String, hash: CopyHash) -> CopyResult {
    CopyResult::Verified { path, verified: true, hash }
}
fn exists(path: &str, existing: Option<CopyHash>) -> CopyResult {
    CopyResult::Exists { refused: "exists", path: path.to_string(), existing, same: None }
}
fn refused(why: &'static str, path: &str, reason: Option<&str>) -> CopyResult {
    CopyResult::Refused { refused: why, path: path.to_string(), reason: reason.map(str::to_string) }
}
const CHANGED: &str = "The source changed while it was copied.";

/// Where each service lives, and the piece sizes. `live()` in the app; tests point these at a server on this computer.
pub struct Endpoints {
    pub dropbox_api: String,
    pub dropbox_content: String,
    pub graph_root: String,
    pub drive_files: String,
    pub drive_upload: String,
    /// An upload address Drive hands back must start with this.
    pub drive_session_prefix: String,
    pub chunk_dropbox: usize,
    pub chunk_onedrive: usize,
    pub chunk_googledrive: usize,
    /// Tests only: plain http on this computer, no proxy.
    pub local: bool,
}

impl Endpoints {
    pub fn live() -> Self {
        Endpoints {
            dropbox_api: "https://api.dropboxapi.com/2/".into(),
            dropbox_content: "https://content.dropboxapi.com/2/".into(),
            graph_root: "https://graph.microsoft.com/v1.0/me/drive/root".into(),
            drive_files: "https://www.googleapis.com/drive/v3/files".into(),
            drive_upload: "https://www.googleapis.com/upload/drive/v3/files".into(),
            drive_session_prefix: "https://www.googleapis.com/".into(),
            // The same sizes as UPLOAD_CHUNK in src/core/copyDestination.ts.
            chunk_dropbox: 8 * 1024 * 1024,
            chunk_onedrive: 26 * 320 * 1024,
            chunk_googledrive: 32 * 256 * 1024,
            local: false,
        }
    }
}

/// Uploads in progress, by job id, so Stop can reach them.
#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl Jobs {
    pub fn begin(&self, job: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut jobs) = self.0.lock() { jobs.insert(job.to_string(), flag.clone()); }
        flag
    }
    pub fn end(&self, job: &str) {
        if let Ok(mut jobs) = self.0.lock() { jobs.remove(job); }
    }
    pub fn stop(&self, job: &str) -> bool {
        match self.0.lock().ok().and_then(|jobs| jobs.get(job).cloned()) {
            Some(flag) => { flag.store(true, Ordering::SeqCst); true }
            None => false,
        }
    }
}

pub type Progress = Arc<dyn Fn(u64, u64) + Send + Sync>;

// ---- Names and paths ------------------------------------------------------------------------------------------------

/// Checks a name `copyPathParts` already made safe; anything it would have changed is refused here, never changed.
fn usable_name(kind: Kind, name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." || name.chars().count() > 255 || name.trim() != name { return false; }
    if name.chars().any(|c| c.is_control() || c == '/' || c == '\\') { return false; }
    if kind == Kind::Onedrive && (name.chars().any(|c| "\"*:<>?|".contains(c)) || name.ends_with('.')) { return false; }
    true
}

/// "/" + path, with repeated slashes joined and no slash at the end (normalisePath in src/core/cloudPhotoSource.ts).
pub fn normalise_path(path: &str) -> String {
    let mut out = String::from("/");
    for part in path.split('/').filter(|p| !p.is_empty()) {
        if out.len() > 1 { out.push('/'); }
        out.push_str(part);
    }
    out
}

/// JavaScript's encodeURIComponent.
pub fn encode_component(text: &str) -> String {
    let mut out = String::new();
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) { out.push(byte as char); } else { out.push_str(&format!("%{byte:02X}")); }
    }
    out
}

/// oneDriveItemUrl in src/core/cloudPhotoSource.ts.
fn onedrive_item_url(graph_root: &str, path: &str, suffix: &str) -> String {
    let clean = normalise_path(path);
    let tail = if suffix.is_empty() { String::new() } else { format!("/{suffix}") };
    if clean == "/" { return format!("{graph_root}{tail}"); }
    let escaped: Vec<String> = clean.split('/').filter(|p| !p.is_empty()).map(encode_component).collect();
    format!("{graph_root}:/{}:{tail}", escaped.join("/"))
}

/// The Dropbox-API-Arg header must be plain ASCII: anything else is escaped as JSON allows (as the web writer does).
pub fn ascii_json(value: &Value) -> String {
    let mut out = String::new();
    for c in value.to_string().chars() {
        if (c as u32) < 0x7f { out.push(c); } else {
            let mut units = [0u16; 2];
            for unit in c.encode_utf16(&mut units) { out.push_str(&format!("\\u{unit:04x}")); }
        }
    }
    out
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Dropbox's content hash: SHA-256 of each 4 MiB block, then SHA-256 of those digests joined.
pub struct DropboxHash { outer: Sha256, block: Sha256, in_block: usize }
const DROPBOX_BLOCK: usize = 4 * 1024 * 1024;

impl DropboxHash {
    pub fn new() -> Self { DropboxHash { outer: Sha256::new(), block: Sha256::new(), in_block: 0 } }
    pub fn update(&mut self, mut chunk: &[u8]) {
        while !chunk.is_empty() {
            let take = (DROPBOX_BLOCK - self.in_block).min(chunk.len());
            self.block.update(&chunk[..take]);
            self.in_block += take;
            chunk = &chunk[take..];
            if self.in_block == DROPBOX_BLOCK { self.close_block(); }
        }
    }
    fn close_block(&mut self) {
        let block = std::mem::replace(&mut self.block, Sha256::new()).finalize();
        self.outer.update(block);
        self.in_block = 0;
    }
    pub fn digest(mut self) -> String {
        if self.in_block > 0 { self.close_block(); }
        hex(&self.outer.finalize())
    }
}

// ---- Reading the source ---------------------------------------------------------------------------------------------

/// The whole file's SHA-256 and Dropbox content hash, read once a piece at a time, checking Stop between pieces.
fn hash_file(path: &str, stop: &AtomicBool, shown: &str) -> Result<(String, String, u64), CopyResult> {
    let mut file = File::open(path).map_err(|_| refused("failed", shown, Some("The file on this device could not be read.")))?;
    let mut sha = Sha256::new();
    let mut dropbox = DropboxHash::new();
    let mut buffer = vec![0u8; 4 * 1024 * 1024];
    let mut size = 0u64;
    loop {
        if stop.load(Ordering::SeqCst) { return Err(refused("stopped", shown, None)); }
        let read = file.read(&mut buffer).map_err(|_| refused("failed", shown, Some("The file on this device could not be read.")))?;
        if read == 0 { break; }
        sha.update(&buffer[..read]);
        dropbox.update(&buffer[..read]);
        size += read as u64;
    }
    Ok((hex(&sha.finalize()), dropbox.digest(), size))
}

struct Piece { bytes: Vec<u8>, start: u64, last: bool }

/// The file, a piece at a time, hashed again as it is sent; `finish` checks it still matches.
struct Pieces<'a> {
    file: File,
    size: u64,
    at: u64,
    chunk: usize,
    first: bool,
    sha: Sha256,
    dropbox: DropboxHash,
    job: &'a Job<'a>,
}

impl<'a> Pieces<'a> {
    fn open(job: &'a Job<'a>, chunk: usize) -> Result<Self, CopyResult> {
        let file = File::open(&job.request.path).map_err(|_| job.fail(Some(CHANGED)))?;
        Ok(Pieces { file, size: job.size, at: 0, chunk, first: true, sha: Sha256::new(), dropbox: DropboxHash::new(), job })
    }
    fn next(&mut self) -> Result<Option<Piece>, CopyResult> {
        if !self.first && self.at >= self.size { return Ok(None); }
        self.first = false;
        if self.job.stop.load(Ordering::SeqCst) { return Err(refused("stopped", &self.job.shown, None)); }
        let length = (self.size - self.at).min(self.chunk as u64) as usize;
        let mut bytes = vec![0u8; length];
        self.file.read_exact(&mut bytes).map_err(|_| self.job.fail(Some(CHANGED)))?;
        self.sha.update(&bytes);
        self.dropbox.update(&bytes);
        let start = self.at;
        self.at += length as u64;
        Ok(Some(Piece { bytes, start, last: self.at >= self.size }))
    }
    fn sent(&self) { (self.job.progress)(self.at, self.size); }
    /// The Dropbox content hash of what was sent, once the bytes are known to be the ones the caller measured.
    fn finish(self) -> Result<String, CopyResult> {
        if hex(&self.sha.finalize()) != self.job.sha256 { return Err(self.job.fail(Some(CHANGED))); }
        Ok(self.dropbox.digest())
    }
}

// ---- Talking to the services ----------------------------------------------------------------------------------------

struct Job<'a> {
    request: &'a UploadRequest,
    endpoints: &'a Endpoints,
    client: reqwest::Client,
    stop: Arc<AtomicBool>,
    progress: Progress,
    sha256: String,
    /// This file's Dropbox content hash, from the first read, so a file already there can be said to be the same one.
    dropbox_hash: String,
    size: u64,
    shown: String,
}

impl Job<'_> {
    fn fail(&self, reason: Option<&str>) -> CopyResult { refused("failed", &self.shown, reason) }

    /// Something is already there under that name: never replaced, and said to be the same file when its hash shows it.
    fn found(&self, path: &str, existing: Option<CopyHash>) -> CopyResult {
        let same = existing.as_ref().and_then(|hash| match hash.kind {
            "dropbox" => Some(hash.value.eq_ignore_ascii_case(&self.dropbox_hash)),
            "sha256" => Some(hash.value.eq_ignore_ascii_case(&self.sha256)),
            _ => None,
        });
        CopyResult::Exists { refused: "exists", path: path.to_string(), existing, same }
    }
    fn bearer(&self) -> String { format!("Bearer {}", self.request.access_token) }

    async fn send(&self, request: reqwest::RequestBuilder) -> Result<reqwest::Response, CopyResult> {
        request.send().await.map_err(|_| refused("offline", &self.shown, None))
    }

    /// A refusal for a status that is not a success (308 is Drive's "carry on").
    fn status(&self, status: u16) -> Option<CopyResult> {
        if (200..300).contains(&status) || status == 308 { return None; }
        let reason = format!("HTTP {status}");
        Some(match status {
            401 => refused("signIn", &self.shown, None),
            507 => refused("quota", &self.shown, None),
            429 | 500..=599 => refused("offline", &self.shown, Some(&reason)),
            _ => refused("failed", &self.shown, Some(&reason)),
        })
    }
    fn check(&self, response: &reqwest::Response) -> Result<(), CopyResult> {
        match self.status(response.status().as_u16()) { Some(stop) => Err(stop), None => Ok(()) }
    }

    /// An upload address a service handed back: https only (or this computer, in tests).
    fn trusted_upload_url(&self, url: &str, prefix: &str) -> bool {
        url.starts_with(prefix) && (url.starts_with("https://") || self.endpoints.local)
    }
}

async fn body_json(response: reqwest::Response) -> Value {
    match response.bytes().await { Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or(Value::Null), Err(_) => Value::Null }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

/// Upload one file. Never fails as an error: every ending is a `CopyResult`.
pub async fn upload(request: &UploadRequest, endpoints: &Endpoints, stop: Arc<AtomicBool>, progress: Progress) -> CopyResult {
    let folders = request.folders.join("/");
    let shown = match request.kind {
        Kind::Googledrive => normalise_path(&format!("Google Drive/{folders}/{}", request.name)),
        _ => normalise_path(&format!("{}/{folders}/{}", request.root, request.name)),
    };
    if !request.folders.iter().chain(std::iter::once(&request.name)).all(|part| usable_name(request.kind, part)) {
        return refused("failed", &shown, Some("The name is not usable there."));
    }
    let sha256 = request.sha256.to_lowercase();
    // Before anything is sent: the file must be the one the caller measured.
    let (measured, dropbox_hash, size) = match hash_file(&request.path, &stop, &shown) { Ok(found) => found, Err(result) => return result };
    if measured != sha256 { return refused("failed", &shown, Some(CHANGED)); }
    let mut builder = reqwest::Client::builder().connect_timeout(Duration::from_secs(30)).timeout(Duration::from_secs(300));
    if endpoints.local { builder = builder.no_proxy(); }
    let client = match builder.build() { Ok(client) => client, Err(_) => return refused("failed", &shown, Some("The app could not open a connection.")) };
    let job = Job { request, endpoints, client, stop, progress, sha256, dropbox_hash, size, shown };
    let outcome = match request.kind {
        Kind::Dropbox => to_dropbox(&job).await,
        Kind::Onedrive => to_onedrive(&job).await,
        Kind::Googledrive => to_google_drive(&job).await,
    };
    outcome.unwrap_or_else(|result| result)
}

// ---- Dropbox --------------------------------------------------------------------------------------------------------
async fn to_dropbox(job: &Job<'_>) -> Result<CopyResult, CopyResult> {
    let ep = job.endpoints;
    let path = job.shown.clone();
    let there = job.send(job.client.post(format!("{}files/get_metadata", ep.dropbox_api))
        .header("Authorization", job.bearer()).header("Content-Type", "application/json")
        .body(json!({ "path": path }).to_string())).await?;
    if there.status().is_success() {
        let meta = body_json(there).await;
        return Ok(job.found(&path, text(&meta, "content_hash").map(|value| CopyHash { kind: "dropbox", value })));
    }
    if there.status().as_u16() != 409 { return Err(job.status(there.status().as_u16()).unwrap_or_else(|| job.fail(None))); }
    let commit = json!({ "path": path, "mode": "add", "autorename": false, "strict_conflict": true });
    let mut pieces = Pieces::open(job, ep.chunk_dropbox)?;
    let mut session = String::new();
    let mut stored = Value::Null;
    while let Some(piece) = pieces.next()? {
        let (endpoint, arg) = if piece.start == 0 && piece.last {
            ("files/upload", commit.clone())
        } else if piece.start == 0 {
            ("files/upload_session/start", json!({ "close": false }))
        } else if !piece.last {
            ("files/upload_session/append_v2", json!({ "cursor": { "session_id": session, "offset": piece.start }, "close": false }))
        } else {
            ("files/upload_session/finish", json!({ "cursor": { "session_id": session, "offset": piece.start }, "commit": commit }))
        };
        let response = job.send(job.client.post(format!("{}{endpoint}", ep.dropbox_content))
            .header("Authorization", job.bearer()).header("Content-Type", "application/octet-stream")
            .header("Dropbox-API-Arg", ascii_json(&arg)).body(piece.bytes)).await?;
        if response.status().as_u16() == 409 {
            let summary = text(&body_json(response).await, "error_summary").unwrap_or_default();
            if summary.contains("conflict") { return Err(exists(&path, None)); }
            if summary.contains("insufficient_space") { return Err(refused("quota", &path, None)); }
            return Err(job.fail(Some(&summary)));
        }
        job.check(&response)?;
        if piece.start == 0 && !piece.last {
            session = text(&body_json(response).await, "session_id").ok_or_else(|| job.fail(Some("No upload session.")))?;
        } else if piece.last {
            stored = body_json(response).await;
        }
        pieces.sent();
    }
    let expected = pieces.finish()?;
    if text(&stored, "content_hash").map(|h| h.to_lowercase()) != Some(expected.clone()) {
        return Ok(job.fail(Some("Dropbox stored something different.")));
    }
    Ok(verified(text(&stored, "path_display").unwrap_or(path), CopyHash { kind: "dropbox", value: expected }))
}

// ---- OneDrive -------------------------------------------------------------------------------------------------------
async fn to_onedrive(job: &Job<'_>) -> Result<CopyResult, CopyResult> {
    let ep = job.endpoints;
    let path = job.shown.clone();
    let there = job.send(job.client.get(format!("{}?$select=id,file", onedrive_item_url(&ep.graph_root, &path, ""))).header("Authorization", job.bearer())).await?;
    if there.status().is_success() {
        let item = body_json(there).await;
        let hashes = &item["file"]["hashes"];
        let existing = text(hashes, "sha256Hash").map(|v| CopyHash { kind: "sha256", value: v.to_lowercase() })
            .or_else(|| text(hashes, "sha1Hash").map(|v| CopyHash { kind: "sha1", value: v.to_lowercase() }));
        return Ok(job.found(&path, existing));
    }
    if there.status().as_u16() != 404 { return Err(job.status(there.status().as_u16()).unwrap_or_else(|| job.fail(None))); }
    let created = job.send(job.client.post(onedrive_item_url(&ep.graph_root, &path, "createUploadSession"))
        .header("Authorization", job.bearer()).header("Content-Type", "application/json")
        .body(json!({ "item": { "@microsoft.graph.conflictBehavior": "fail" } }).to_string())).await?;
    if created.status().as_u16() == 409 { return Ok(exists(&path, None)); }
    job.check(&created)?;
    let upload_url = text(&body_json(created).await, "uploadUrl").unwrap_or_default();
    if !job.trusted_upload_url(&upload_url, if ep.local { "http://127.0.0.1" } else { "https://" }) { return Err(job.fail(Some("No upload address."))); }
    let mut pieces = Pieces::open(job, ep.chunk_onedrive)?;
    let mut item = Value::Null;
    // The upload address carries its own authorisation: the access token is not sent to it.
    while let Some(piece) = pieces.next()? {
        let range = content_range(piece.start, piece.bytes.len(), job.size);
        let response = job.send(job.client.put(&upload_url).header("Content-Range", range).body(piece.bytes)).await?;
        if response.status().as_u16() == 409 { return Err(exists(&path, None)); }
        job.check(&response)?;
        if piece.last { item = body_json(response).await; }
        pieces.sent();
    }
    pieces.finish()?;
    match text(&item["file"]["hashes"], "sha256Hash").map(|h| h.to_lowercase()) {
        Some(stored) if stored != job.sha256 => return Ok(job.fail(Some("OneDrive stored something different."))),
        Some(_) => {}
        None => {
            // Personal OneDrive gives no SHA-256: read the copy back here and hash it.
            let mut back = job.send(job.client.get(onedrive_item_url(&ep.graph_root, &path, "content")).header("Authorization", job.bearer())).await?;
            if !back.status().is_success() { return Ok(job.fail(Some("The copy could not be checked."))); }
            let mut sha = Sha256::new();
            while let Some(chunk) = back.chunk().await.map_err(|_| refused("offline", &path, None))? { sha.update(&chunk); }
            if hex(&sha.finalize()) != job.sha256 { return Ok(job.fail(Some("The copy could not be checked."))); }
        }
    }
    Ok(verified(path, CopyHash { kind: "sha256", value: job.sha256.clone() }))
}

fn content_range(start: u64, length: usize, total: u64) -> String {
    if length == 0 { format!("bytes */{total}") } else { format!("bytes {start}-{}/{total}", start + length as u64 - 1) }
}

// ---- Google Drive ---------------------------------------------------------------------------------------------------
const FOLDER: &str = "application/vnd.google-apps.folder";

fn drive_quote(value: &str) -> String {
    value.replace('\\', "\\\\").replace('\'', "\\'")
}

async fn drive_find(job: &Job<'_>, name: &str, parent: &str, folder: bool) -> Result<Option<Value>, CopyResult> {
    let mut query = format!("name = '{}' and '{}' in parents and trashed = false", drive_quote(name), drive_quote(parent));
    if folder { query.push_str(&format!(" and mimeType = '{FOLDER}'")); }
    let url = format!("{}?q={}&fields=files(id,sha256Checksum,mimeType)&supportsAllDrives=true", job.endpoints.drive_files, encode_component(&query));
    let response = job.send(job.client.get(url).header("Authorization", job.bearer())).await?;
    job.check(&response)?;
    Ok(body_json(response).await.get("files").and_then(Value::as_array).and_then(|files| files.first().cloned()))
}

async fn to_google_drive(job: &Job<'_>) -> Result<CopyResult, CopyResult> {
    let ep = job.endpoints;
    let mut parent = if job.request.root.is_empty() { "root".to_string() } else { job.request.root.clone() };
    for folder in &job.request.folders {
        if let Some(found) = drive_find(job, folder, &parent, true).await? {
            parent = text(&found, "id").ok_or_else(|| job.fail(None))?;
            continue;
        }
        let made = job.send(job.client.post(format!("{}?fields=id&supportsAllDrives=true", ep.drive_files))
            .header("Authorization", job.bearer()).header("Content-Type", "application/json")
            .body(json!({ "name": folder, "mimeType": FOLDER, "parents": [parent] }).to_string())).await?;
        job.check(&made)?;
        parent = text(&body_json(made).await, "id").ok_or_else(|| job.fail(None))?;
    }
    if let Some(found) = drive_find(job, &job.request.name, &parent, false).await? {
        return Ok(job.found(&job.shown, text(&found, "sha256Checksum").map(|v| CopyHash { kind: "sha256", value: v.to_lowercase() })));
    }
    let start = job.send(job.client.post(format!("{}?uploadType=resumable&fields=id,size,sha256Checksum&supportsAllDrives=true", ep.drive_upload))
        .header("Authorization", job.bearer()).header("Content-Type", "application/json; charset=UTF-8")
        .header("X-Upload-Content-Length", job.size.to_string())
        .body(json!({ "name": job.request.name, "parents": [parent] }).to_string())).await?;
    job.check(&start)?;
    let session = start.headers().get("Location").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    if !job.trusted_upload_url(&session, &ep.drive_session_prefix) { return Err(job.fail(Some("No upload address."))); }
    let mut pieces = Pieces::open(job, ep.chunk_googledrive)?;
    let mut stored = Value::Null;
    while let Some(piece) = pieces.next()? {
        let range = content_range(piece.start, piece.bytes.len(), job.size);
        let response = job.send(job.client.put(&session).header("Authorization", job.bearer()).header("Content-Range", range).body(piece.bytes)).await?;
        job.check(&response)?;
        if piece.last { stored = body_json(response).await; }
        pieces.sent();
    }
    pieces.finish()?;
    let sum = text(&stored, "sha256Checksum").map(|h| h.to_lowercase());
    if sum.as_deref() != Some(job.sha256.as_str()) { return Ok(job.fail(Some("Google Drive stored something different."))); }
    Ok(verified(job.shown.clone(), CopyHash { kind: "sha256", value: job.sha256.clone() }))
}

// ---- Commands -------------------------------------------------------------------------------------------------------

/// Upload one file from this device to a cloud drive (Copy to). Progress goes out as `drive-upload-progress`
/// `{ jobId, sent, total }`; `drive_upload_stop` stops it between pieces.
#[tauri::command]
pub async fn drive_upload(app: tauri::AppHandle, jobs: tauri::State<'_, Jobs>, request: UploadRequest) -> Result<CopyResult, String> {
    use tauri::Emitter;
    use tauri_plugin_fs::FsExt;

    // The hash verifies the bytes, not permission to read them. Keep native uploads inside
    // the same file-dialog scope used by the desktop original reader.
    let path = std::path::Path::new(&request.path);
    if !path.is_absolute() || !app.fs_scope().is_allowed(path) {
        return Err("InFlight has not been given this file.".into());
    }

    let stop = jobs.begin(&request.job_id);
    let job_id = request.job_id.clone();
    let progress: Progress = Arc::new(move |sent: u64, total: u64| {
        let _ = app.emit("drive-upload-progress", json!({ "jobId": job_id, "sent": sent, "total": total }));
    });
    let result = upload(&request, &Endpoints::live(), stop, progress).await;
    jobs.end(&request.job_id);
    Ok(result)
}

#[tauri::command]
pub fn drive_upload_stop(jobs: tauri::State<'_, Jobs>, job_id: String) -> bool {
    jobs.stop(&job_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::AtomicU64;

    /// One request the fake service saw.
    #[derive(Debug, Clone)]
    struct Seen { method: String, target: String, headers: HashMap<String, String>, body: Vec<u8> }
    struct Answer { status: u16, headers: Vec<(String, String)>, body: Vec<u8> }
    fn answer(status: u16, body: Value) -> Answer { Answer { status, headers: vec![], body: body.to_string().into_bytes() } }

    type Handler = Arc<dyn Fn(&Seen, &str) -> Answer + Send + Sync>;

    /// A tiny HTTP/1.1 server on this computer: one request per connection, answered by `handler`.
    fn serve(handler: Handler) -> (String, Arc<Mutex<Vec<Seen>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let (log, me) = (seen.clone(), base.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() { handle(stream, &handler, &log, &me); }
        });
        (base, seen)
    }

    fn handle(stream: TcpStream, handler: &Handler, log: &Arc<Mutex<Vec<Seen>>>, base: &str) {
        let mut reader = BufReader::new(stream.try_clone().unwrap());
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 { return; }
        let mut parts = line.split_whitespace();
        let (method, target) = (parts.next().unwrap_or("").to_string(), parts.next().unwrap_or("").to_string());
        let mut headers = HashMap::new();
        loop {
            let mut header = String::new();
            reader.read_line(&mut header).unwrap();
            let header = header.trim_end();
            if header.is_empty() { break; }
            if let Some((k, v)) = header.split_once(':') { headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string()); }
        }
        let length: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut body = vec![0u8; length];
        reader.read_exact(&mut body).unwrap();
        let seen = Seen { method, target, headers, body };
        log.lock().unwrap().push(seen.clone());
        let reply = handler(&seen, base);
        let mut out = stream;
        let mut head = format!("HTTP/1.1 {} X\r\nContent-Length: {}\r\nConnection: close\r\nContent-Type: application/json\r\n", reply.status, reply.body.len());
        for (k, v) in &reply.headers { head.push_str(&format!("{k}: {v}\r\n")); }
        head.push_str("\r\n");
        let _ = out.write_all(head.as_bytes());
        let _ = out.write_all(&reply.body);
    }

    fn endpoints(base: &str) -> Endpoints {
        Endpoints {
            dropbox_api: format!("{base}/api/2/"),
            dropbox_content: format!("{base}/content/2/"),
            graph_root: format!("{base}/graph/root"),
            drive_files: format!("{base}/drive/v3/files"),
            drive_upload: format!("{base}/upload/drive/v3/files"),
            drive_session_prefix: format!("{base}/"),
            chunk_dropbox: 10,
            chunk_onedrive: 10,
            chunk_googledrive: 10,
            local: true,
        }
    }

    fn sha(bytes: &[u8]) -> String { hex(&Sha256::digest(bytes)) }

    /// A file of `size` bytes in a fresh folder under the system temp folder.
    fn source(name: &str, size: usize) -> (String, Vec<u8>) {
        let dir = std::env::temp_dir().join(format!("kestrel-drive-upload-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bytes: Vec<u8> = (0..size).map(|i| (i * 13 + 1) as u8).collect();
        let path = dir.join("photo.nef");
        std::fs::write(&path, &bytes).unwrap();
        (path.display().to_string(), bytes)
    }

    fn request(kind: Kind, path: &str, root: &str, sha256: &str) -> UploadRequest {
        UploadRequest {
            path: path.into(), kind, root: root.into(), folders: vec!["Shoots".into(), "Skomer".into()], name: "photo.nef".into(),
            sha256: sha256.into(), access_token: "test-token".into(), job_id: "job-1".into(),
        }
    }

    fn run(request: &UploadRequest, ep: &Endpoints) -> (CopyResult, Vec<(u64, u64)>) {
        let progress = Arc::new(Mutex::new(Vec::new()));
        let log = progress.clone();
        let result = tauri::async_runtime::block_on(upload(request, ep, Arc::new(AtomicBool::new(false)), Arc::new(move |s: u64, t: u64| log.lock().unwrap().push((s, t)))));
        let seen = progress.lock().unwrap().clone();
        (result, seen)
    }

    fn arg(seen: &Seen) -> Value { serde_json::from_str(seen.headers.get("dropbox-api-arg").map(String::as_str).unwrap_or("null")).unwrap() }

    #[test]
    fn results_are_the_same_json_as_the_web_writer() {
        let ok = serde_json::to_value(verified("/a.nef".into(), CopyHash { kind: "sha256", value: "ab".into() })).unwrap();
        assert_eq!(ok, json!({ "path": "/a.nef", "verified": true, "hash": { "kind": "sha256", "value": "ab" } }));
        assert_eq!(serde_json::to_value(exists("/a.nef", None)).unwrap(), json!({ "refused": "exists", "path": "/a.nef", "existing": null }));
        let same = CopyResult::Exists { refused: "exists", path: "/a".into(), existing: None, same: Some(true) };
        assert_eq!(serde_json::to_value(same).unwrap()["same"], json!(true));
        assert_eq!(serde_json::to_value(refused("stopped", "/a.nef", None)).unwrap(), json!({ "refused": "stopped", "path": "/a.nef" }));
        assert_eq!(serde_json::to_value(refused("failed", "/a", Some("x"))).unwrap(), json!({ "refused": "failed", "path": "/a", "reason": "x" }));
    }

    #[test]
    fn paths_and_escapes_match_the_web_writer() {
        assert_eq!(normalise_path("//Shoots//a/"), "/Shoots/a");
        assert_eq!(normalise_path(""), "/");
        assert_eq!(encode_component("Skomer puffin (1).nef"), "Skomer%20puffin%20(1).nef");
        assert_eq!(encode_component("café"), "caf%C3%A9");
        assert_eq!(onedrive_item_url("R", "/Shoots/a b.nef", "content"), "R:/Shoots/a%20b.nef:/content");
        assert_eq!(onedrive_item_url("R", "/", "createUploadSession"), "R/createUploadSession");
        assert_eq!(ascii_json(&json!({ "path": "/café 📷" })), "{\"path\":\"/caf\\u00e9 \\ud83d\\udcf7\"}");
        assert_eq!(drive_quote("it's a\\b"), "it\\'s a\\\\b");
        assert!(usable_name(Kind::Dropbox, "a:b.nef") && !usable_name(Kind::Onedrive, "a:b.nef"));
        assert!(!usable_name(Kind::Dropbox, "..") && !usable_name(Kind::Dropbox, "a/b") && !usable_name(Kind::Dropbox, ""));
    }

    #[test]
    fn dropbox_content_hash_matches_dropboxs_published_example_shape() {
        // An empty file hashes to SHA-256 of nothing joined; one block is SHA-256 of that block's digest.
        assert_eq!(DropboxHash::new().digest(), sha(b""));
        let mut one = DropboxHash::new();
        one.update(b"abc");
        assert_eq!(one.digest(), sha(&Sha256::digest(b"abc")));
    }

    /// Dropbox, in memory: get_metadata, upload, upload sessions; refuses a clash as Dropbox does.
    fn fake_dropbox(files: Arc<Mutex<HashMap<String, Vec<u8>>>>) -> Handler {
        let sessions: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
        Arc::new(move |seen: &Seen, _: &str| {
            assert_eq!(seen.headers.get("authorization").map(String::as_str), Some("Bearer test-token"));
            let mut files = files.lock().unwrap();
            let content_hash = |bytes: &[u8]| { let mut h = DropboxHash::new(); h.update(bytes); h.digest() };
            let commit = |files: &mut HashMap<String, Vec<u8>>, path: &str, bytes: Vec<u8>| {
                if files.contains_key(path) { return answer(409, json!({ "error_summary": "path/conflict/file/" })); }
                let reply = json!({ "path_display": path, "content_hash": content_hash(&bytes) });
                files.insert(path.to_string(), bytes);
                answer(200, reply)
            };
            match seen.target.as_str() {
                "/api/2/files/get_metadata" => {
                    let path = serde_json::from_slice::<Value>(&seen.body).unwrap()["path"].as_str().unwrap().to_string();
                    match files.get(&path) { Some(bytes) => answer(200, json!({ "content_hash": content_hash(bytes) })), None => answer(409, json!({ "error_summary": "path/not_found/" })) }
                }
                "/content/2/files/upload" => { let a = arg(seen); commit(&mut *files, a["path"].as_str().unwrap(), seen.body.clone()) }
                "/content/2/files/upload_session/start" => { sessions.lock().unwrap().insert("s1".into(), seen.body.clone()); answer(200, json!({ "session_id": "s1" })) }
                "/content/2/files/upload_session/append_v2" => {
                    let a = arg(seen);
                    let mut sessions = sessions.lock().unwrap();
                    let data = sessions.get_mut(a["cursor"]["session_id"].as_str().unwrap()).unwrap();
                    assert_eq!(a["cursor"]["offset"].as_u64().unwrap() as usize, data.len());
                    data.extend_from_slice(&seen.body);
                    answer(200, json!(null))
                }
                "/content/2/files/upload_session/finish" => {
                    let a = arg(seen);
                    let mut data = sessions.lock().unwrap().remove(a["cursor"]["session_id"].as_str().unwrap()).unwrap();
                    data.extend_from_slice(&seen.body);
                    assert_eq!(a["commit"]["mode"], "add");
                    assert_eq!(a["commit"]["strict_conflict"], true);
                    commit(&mut *files, a["commit"]["path"].as_str().unwrap(), data)
                }
                other => panic!("unexpected {other}"),
            }
        })
    }

    #[test]
    fn dropbox_new_file_in_pieces_is_verified_and_a_second_copy_is_refused_with_its_hash() {
        let files: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
        let (base, seen) = serve(fake_dropbox(files.clone()));
        let ep = endpoints(&base);
        let (path, bytes) = source("dropbox", 25);
        let req = request(Kind::Dropbox, &path, "/Backups", &sha(&bytes));
        let (result, progress) = run(&req, &ep);
        let mut hash = DropboxHash::new();
        hash.update(&bytes);
        assert_eq!(result, verified("/Backups/Shoots/Skomer/photo.nef".into(), CopyHash { kind: "dropbox", value: hash.digest() }));
        assert_eq!(files.lock().unwrap().get("/Backups/Shoots/Skomer/photo.nef"), Some(&bytes));
        assert_eq!(progress, vec![(10, 25), (20, 25), (25, 25)]);
        let targets: Vec<String> = seen.lock().unwrap().iter().map(|s| s.target.clone()).collect();
        assert_eq!(targets, ["/api/2/files/get_metadata", "/content/2/files/upload_session/start", "/content/2/files/upload_session/append_v2", "/content/2/files/upload_session/finish"]);
        // Again: already there, never replaced.
        match run(&req, &ep).0 { CopyResult::Exists { existing: Some(h), same, .. } => { assert_eq!(h.kind, "dropbox"); assert_eq!(same, Some(true)); } other => panic!("{other:?}") }
        // A different file under that name: still never replaced, and said not to be the same.
        files.lock().unwrap().insert("/Backups/Shoots/Skomer/photo.nef".into(), vec![9; 3]);
        match run(&req, &ep).0 { CopyResult::Exists { same, .. } => assert_eq!(same, Some(false)), other => panic!("{other:?}") }
        assert_eq!(files.lock().unwrap().get("/Backups/Shoots/Skomer/photo.nef"), Some(&vec![9; 3]));
    }

    #[test]
    fn dropbox_a_small_file_goes_in_one_upload_and_a_race_comes_back_as_exists() {
        let files: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
        let (base, _) = serve(fake_dropbox(files.clone()));
        let (path, bytes) = source("dropbox-small", 7);
        let (result, _) = run(&request(Kind::Dropbox, &path, "", &sha(&bytes)), &endpoints(&base));
        assert!(matches!(result, CopyResult::Verified { ref path, .. } if path == "/Shoots/Skomer/photo.nef"), "{result:?}");
        // A file that appears between the look-up and the upload is refused by Dropbox, and said as exists.
        let racing: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
        let inner = fake_dropbox(racing.clone());
        let (base, _) = serve(Arc::new(move |seen: &Seen, b: &str| {
            if seen.target.ends_with("/files/upload") { racing.lock().unwrap().insert("/Shoots/Skomer/photo.nef".into(), vec![1]); }
            inner(seen, b)
        }));
        assert_eq!(run(&request(Kind::Dropbox, &path, "", &sha(&bytes)), &endpoints(&base)).0, exists("/Shoots/Skomer/photo.nef", None));
    }

    #[test]
    fn nothing_is_sent_for_a_file_that_is_not_the_one_measured_or_a_name_that_is_not_usable() {
        let (base, seen) = serve(Arc::new(|_: &Seen, _: &str| answer(500, json!(null))));
        let (path, _) = source("mismatch", 12);
        let (result, _) = run(&request(Kind::Dropbox, &path, "", &"0".repeat(64)), &endpoints(&base));
        assert_eq!(result, refused("failed", "/Shoots/Skomer/photo.nef", Some(CHANGED)));
        let mut bad = request(Kind::Onedrive, &path, "", &"0".repeat(64));
        bad.name = "a:b.nef".into();
        assert!(matches!(run(&bad, &endpoints(&base)).0, CopyResult::Refused { refused: "failed", .. }));
        let mut missing = request(Kind::Dropbox, "Z:/no/such/file.nef", "", &"0".repeat(64));
        missing.folders.clear();
        assert!(matches!(run(&missing, &endpoints(&base)).0, CopyResult::Refused { refused: "failed", .. }));
        assert!(seen.lock().unwrap().is_empty());
    }

    #[test]
    fn a_stop_ends_it_between_pieces_and_says_stopped() {
        let files: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
        let (base, _) = serve(fake_dropbox(files.clone()));
        let (path, bytes) = source("stop", 35);
        let jobs = Jobs::default();
        let stop = jobs.begin("job-1");
        let sent = Arc::new(AtomicU64::new(0));
        let (count, jobs) = (sent.clone(), Arc::new(jobs));
        let stopper = jobs.clone();
        let progress: Progress = Arc::new(move |s: u64, _t: u64| { count.store(s, Ordering::SeqCst); if s >= 20 { stopper.stop("job-1"); } });
        let result = tauri::async_runtime::block_on(upload(&request(Kind::Dropbox, &path, "", &sha(&bytes)), &endpoints(&base), stop, progress));
        assert_eq!(result, refused("stopped", "/Shoots/Skomer/photo.nef", None));
        assert_eq!(sent.load(Ordering::SeqCst), 20);
        assert!(files.lock().unwrap().is_empty());
        assert!(!jobs.stop("unknown"));
    }

    #[test]
    fn sign_in_quota_and_offline_are_said_as_the_web_writer_says_them() {
        let (path, bytes) = source("status", 5);
        for (status, want) in [(401, "signIn"), (507, "quota"), (503, "offline"), (400, "failed")] {
            let (base, _) = serve(Arc::new(move |_: &Seen, _: &str| answer(status, json!(null))));
            match run(&request(Kind::Onedrive, &path, "", &sha(&bytes)), &endpoints(&base)).0 {
                CopyResult::Refused { refused, .. } => assert_eq!(refused, want),
                other => panic!("{other:?}"),
            }
        }
        // Nothing listening: offline.
        let closed = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", closed.local_addr().unwrap().port());
        drop(closed);
        assert!(matches!(run(&request(Kind::Googledrive, &path, "", &sha(&bytes)), &endpoints(&base)).0, CopyResult::Refused { refused: "offline", .. }));
    }

    /// OneDrive, in memory. `sha256` says whether the service reports SHA-256 (business) or not (personal).
    fn fake_onedrive(files: Arc<Mutex<HashMap<String, Vec<u8>>>>, sha256: bool) -> Handler {
        let pending: Arc<Mutex<Option<(String, Vec<u8>)>>> = Arc::default();
        Arc::new(move |seen: &Seen, base: &str| {
            let mut files = files.lock().unwrap();
            let target = seen.target.clone();
            if target.starts_with("/upload/session") {
                assert!(seen.headers.get("authorization").is_none(), "the token must not go to the upload address");
                let mut pending = pending.lock().unwrap();
                let (path, data) = pending.as_mut().unwrap();
                let range = seen.headers.get("content-range").unwrap().clone();
                assert!(range.starts_with(&format!("bytes {}-", data.len())), "{range}");
                data.extend_from_slice(&seen.body);
                let total: usize = range.rsplit('/').next().unwrap().parse().unwrap();
                if data.len() < total { return answer(202, json!({ "nextExpectedRanges": [format!("{}-", data.len())] })); }
                let hashes = if sha256 { json!({ "sha256Hash": sha(data).to_uppercase() }) } else { json!({ "sha1Hash": "00" }) };
                files.insert(path.clone(), data.clone());
                return answer(201, json!({ "id": "1", "file": { "hashes": hashes } }));
            }
            assert_eq!(seen.headers.get("authorization").map(String::as_str), Some("Bearer test-token"));
            let item = target.strip_prefix("/graph/root:").unwrap();
            let (escaped, suffix) = item.split_once(':').unwrap();
            let path = escaped.replace("%20", " ");
            match (seen.method.as_str(), suffix) {
                ("GET", "?$select=id,file") => match files.get(&path) {
                    Some(bytes) => answer(200, json!({ "id": "1", "file": { "hashes": { "sha256Hash": sha(bytes) } } })),
                    None => answer(404, json!(null)),
                },
                ("POST", "/createUploadSession") => {
                    assert_eq!(serde_json::from_slice::<Value>(&seen.body).unwrap()["item"]["@microsoft.graph.conflictBehavior"], "fail");
                    *pending.lock().unwrap() = Some((path, Vec::new()));
                    answer(200, json!({ "uploadUrl": format!("{base}/upload/session") }))
                }
                ("GET", "/content") => Answer { status: 200, headers: vec![], body: files.get(&path).cloned().unwrap_or_default() },
                other => panic!("unexpected {other:?}"),
            }
        })
    }

    #[test]
    fn onedrive_uploads_in_ranges_without_the_token_and_checks_its_hash_or_reads_back() {
        for reports_sha256 in [true, false] {
            let files: Arc<Mutex<HashMap<String, Vec<u8>>>> = Arc::default();
            let (base, seen) = serve(fake_onedrive(files.clone(), reports_sha256));
            let (path, bytes) = source(&format!("onedrive-{reports_sha256}"), 23);
            let req = request(Kind::Onedrive, &path, "/Pictures", &sha(&bytes));
            let (result, progress) = run(&req, &endpoints(&base));
            assert_eq!(result, verified("/Pictures/Shoots/Skomer/photo.nef".into(), CopyHash { kind: "sha256", value: sha(&bytes) }));
            assert_eq!(progress.last(), Some(&(23, 23)));
            let read_back = seen.lock().unwrap().iter().any(|s| s.target.ends_with(":/content"));
            assert_eq!(read_back, !reports_sha256, "reads back only when OneDrive gives no SHA-256");
            match run(&req, &endpoints(&base)).0 { CopyResult::Exists { existing: Some(h), same, .. } => { assert_eq!(h.value, sha(&bytes)); assert_eq!(same, Some(true)); } other => panic!("{other:?}") }
        }
    }

    /// Google Drive, in memory: folders and files by name under a parent, resumable uploads.
    fn fake_drive(made: Arc<Mutex<Vec<(String, String, String)>>>, stored: Arc<Mutex<Vec<u8>>>) -> Handler {
        Arc::new(move |seen: &Seen, base: &str| {
            assert_eq!(seen.headers.get("authorization").map(String::as_str), Some("Bearer test-token"));
            let mut made = made.lock().unwrap();
            let target = seen.target.clone();
            if seen.method == "GET" && target.starts_with("/drive/v3/files?q=") {
                let query = target.split("q=").nth(1).unwrap().split('&').next().unwrap().replace("%20", " ").replace("%3D", "=").replace("%27", "'");
                let name = query.split('\'').nth(1).unwrap().to_string();
                let parent = query.split('\'').nth(3).unwrap().to_string();
                let found: Vec<Value> = made.iter().filter(|(n, p, _)| *n == name && *p == parent).map(|(_, _, id)| json!({ "id": id, "sha256Checksum": sha(&stored.lock().unwrap()) })).collect();
                return answer(200, json!({ "files": found }));
            }
            if seen.method == "POST" && target.starts_with("/drive/v3/files?") {
                let meta: Value = serde_json::from_slice(&seen.body).unwrap();
                let id = format!("folder{}", made.len());
                made.push((meta["name"].as_str().unwrap().into(), meta["parents"][0].as_str().unwrap().into(), id.clone()));
                return answer(200, json!({ "id": id }));
            }
            if seen.method == "POST" && target.starts_with("/upload/drive/v3/files?uploadType=resumable") {
                let meta: Value = serde_json::from_slice(&seen.body).unwrap();
                made.push((meta["name"].as_str().unwrap().into(), meta["parents"][0].as_str().unwrap().into(), "file".into()));
                return Answer { status: 200, headers: vec![("Location".into(), format!("{base}/resumable/1"))], body: b"{}".to_vec() };
            }
            if seen.method == "PUT" && target == "/resumable/1" {
                let range = seen.headers.get("content-range").unwrap().clone();
                let mut data = stored.lock().unwrap();
                data.extend_from_slice(&seen.body);
                let total: usize = range.rsplit('/').next().unwrap().parse().unwrap();
                if data.len() < total { return Answer { status: 308, headers: vec![("Range".into(), format!("bytes=0-{}", data.len() - 1))], body: vec![] }; }
                return answer(200, json!({ "id": "file", "sha256Checksum": sha(&data) }));
            }
            panic!("unexpected {} {target}", seen.method)
        })
    }

    #[test]
    fn google_drive_makes_the_folders_once_uploads_resumably_and_refuses_a_second_copy() {
        let made: Arc<Mutex<Vec<(String, String, String)>>> = Arc::default();
        let stored: Arc<Mutex<Vec<u8>>> = Arc::default();
        let (base, _) = serve(fake_drive(made.clone(), stored.clone()));
        let (path, bytes) = source("drive", 21);
        let req = request(Kind::Googledrive, &path, "root", &sha(&bytes));
        let (result, progress) = run(&req, &endpoints(&base));
        assert_eq!(result, verified("/Google Drive/Shoots/Skomer/photo.nef".into(), CopyHash { kind: "sha256", value: sha(&bytes) }));
        assert_eq!(*stored.lock().unwrap(), bytes);
        assert_eq!(progress, vec![(10, 21), (20, 21), (21, 21)]);
        assert_eq!(made.lock().unwrap().iter().map(|(n, p, _)| format!("{p}/{n}")).collect::<Vec<_>>(), ["root/Shoots", "folder0/Skomer", "folder1/photo.nef"]);
        assert!(matches!(run(&req, &endpoints(&base)).0, CopyResult::Exists { existing: Some(_), same: Some(true), .. }));
        assert_eq!(made.lock().unwrap().len(), 3, "folders are found again, not made twice");
    }

    #[test]
    fn an_upload_address_from_elsewhere_is_not_used() {
        let (base, seen) = serve(Arc::new(|seen: &Seen, _: &str| {
            if seen.target.starts_with("/upload/drive") { return Answer { status: 200, headers: vec![("Location".into(), "https://elsewhere.example/up".into())], body: b"{}".to_vec() }; }
            answer(200, json!({ "files": [], "id": "f" }))
        }));
        let (path, bytes) = source("elsewhere", 4);
        let mut req = request(Kind::Googledrive, &path, "root", &sha(&bytes));
        req.folders.clear();
        assert_eq!(run(&req, &endpoints(&base)).0, refused("failed", "/Google Drive/photo.nef", Some("No upload address.")));
        assert!(seen.lock().unwrap().iter().all(|s| s.method != "PUT"));
    }
}

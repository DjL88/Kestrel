//! Kestrel's RAW pipeline for the web app, run inside a Web Worker. The same `kestrel_raw` code as the desktop app, so a
//! photo develops the same way in the browser: sensor decode (rawler, and ticoraw for Nikon High Efficiency), Kestrel's
//! own develop, orientation and a full-resolution JPEG. The original bytes are only read.
//!
//! Built for `wasm32-wasip1`, not `wasm32-unknown-unknown`: rawler reads the clock for its timing logs, which panics
//! without WASI. The worker supplies the few WASI functions the standard library needs (`src/providers/wasiShim.ts`).
//! A plain C interface, no bindings generator: the page copies bytes in, calls one function, and copies the result out.

use std::sync::Mutex;

/// The last result (a JPEG, or a UTF-8 error message), kept until the page has copied it out.
static RESULT: Mutex<Vec<u8>> = Mutex::new(Vec::new());
/// The full develop's width and height for the last `kr_develop16_half` (0, 0 when it failed or none has run).
static FULL_SIZE: Mutex<(u32, u32)> = Mutex::new((0, 0));

fn keep(bytes: Vec<u8>) {
    if let Ok(mut slot) = RESULT.lock() {
        *slot = bytes;
    }
}

fn keep_full_size(size: (u32, u32)) {
    if let Ok(mut slot) = FULL_SIZE.lock() {
        *slot = size;
    }
}

/// Room for `len` bytes the page will fill. Freed with `kr_free`.
#[no_mangle]
pub extern "C" fn kr_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1));
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// Release memory from `kr_alloc`.
///
/// # Safety
/// `pointer` and `len` must be exactly what `kr_alloc` returned and was given.
#[no_mangle]
pub unsafe extern "C" fn kr_free(pointer: *mut u8, len: usize) {
    if !pointer.is_null() {
        drop(Vec::from_raw_parts(pointer, 0, len.max(1)));
    }
}

/// Develop the RAW file at `pointer..pointer+len` to a full-size JPEG. Returns 0 with the JPEG as the result, or 1 with a
/// plain-English message as the result.
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_develop(pointer: *const u8, len: usize) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    match kestrel_raw::develop_jpeg(bytes) {
        Ok(jpeg) => { keep(jpeg); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// Develop the RAW file to its full-size 16-bit picture (`kestrel_raw::rgb16_bytes` layout) for the 16-bit export.
/// Returns 0 with the picture as the result, or 1 with a plain-English message as the result.
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_develop16(pointer: *const u8, len: usize) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    keep(Vec::new()); // let the last result go before the big one is made
    match kestrel_raw::develop_rgb16(bytes) {
        Ok(picture) => { let out = kestrel_raw::rgb16_bytes(&picture); drop(picture); keep(out); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// Develop the RAW file to its 16-bit picture at half the sensor's width and height (`kestrel_raw::develop_rgb16_half`,
/// same layout as `kr_develop16`), for editing copies: several times faster than `kr_develop16`, with less memory.
/// Sensors the half-size path doesn't cover come back at full size; the size is in the result. Returns 0 with the
/// picture as the result, or 1 with a plain-English message as the result. The full develop's width and height (what
/// `kr_develop16` would give, turned as the camera was held) are kept for `kr_full_width` and `kr_full_height`, so the
/// result keeps `kr_develop16`'s layout exactly.
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_develop16_half(pointer: *const u8, len: usize) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    keep(Vec::new());
    keep_full_size((0, 0));
    match kestrel_raw::develop_rgb16_half_sized(bytes) {
        Ok((picture, full)) => { let out = kestrel_raw::rgb16_bytes(&picture); drop(picture); keep(out); keep_full_size(full); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// The half-size recovery develop from a kept default half develop (`picture`, the rgb16 layout
/// `kr_develop16_half_settled` gave) and its frame settings (`settings`, `kr_settings_*` after that call): only the darker
/// develop runs (`kestrel_raw::develop_rgb16_recovery_from`,
/// the same picture as `kr_develop16_recovery` at half size). Returns 0 with the picture as the result (and the full
/// size for `kr_full_width`/`kr_full_height`), or 1 with a plain-English message.
///
/// # Safety
/// Each pointer must point to its length of initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_develop16_recovery_from(pointer: *const u8, len: usize, ev_milli: i32, picture: *const u8, picture_len: usize, settings: *const u8, settings_len: usize) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    let layout = std::slice::from_raw_parts(picture, picture_len);
    let settings = std::slice::from_raw_parts(settings, settings_len);
    keep(Vec::new());
    keep_full_size((0, 0));
    let default = kestrel_raw::rgb16_from_bytes(layout);
    let result = match default {
        Some(default) => kestrel_raw::develop_rgb16_recovery_from(bytes, ev_milli as f32 / 1000.0, default, settings),
        None => kestrel_raw::develop_rgb16_recovery(bytes, ev_milli as f32 / 1000.0, true),
    };
    match result {
        Ok((picture, full)) => { let out = kestrel_raw::rgb16_bytes(&picture); drop(picture); keep(out); keep_full_size(full); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// The frame settings the last `kr_develop16_half_settled` measured (`kestrel_raw::FrameSettings::to_bytes`), empty when it
/// had none (a sensor the region develop doesn't cover) or failed.
static SETTINGS: Mutex<Vec<u8>> = Mutex::new(Vec::new());
/// The detail view's open photo (`kr_region_open`): the decoded file, kept between regions.
static REGION: Mutex<Option<kestrel_raw::RegionDevelop>> = Mutex::new(None);
/// Where the last `kr_region` picture sits on the upright full-size picture: x, y.
static REGION_AT: Mutex<(u32, u32)> = Mutex::new((0, 0));

/// `kr_develop16_half`, also keeping the frame settings the detail view's region develop needs (`kr_settings_*`).
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_develop16_half_settled(pointer: *const u8, len: usize) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    keep(Vec::new());
    keep_full_size((0, 0));
    if let Ok(mut slot) = SETTINGS.lock() { slot.clear(); }
    match kestrel_raw::develop_rgb16_half_settled(bytes) {
        Ok((picture, full, settings)) => {
            let out = kestrel_raw::rgb16_bytes(&picture);
            drop(picture);
            keep(out);
            keep_full_size(full);
            if let (Some(settings), Ok(mut slot)) = (settings, SETTINGS.lock()) { *slot = settings.to_bytes(); }
            0
        }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// Where the last frame settings start (`kr_develop16_half_settled`).
#[no_mangle]
pub extern "C" fn kr_settings_pointer() -> *const u8 {
    SETTINGS.lock().map(|slot| slot.as_ptr()).unwrap_or(std::ptr::null())
}

/// How long the last frame settings are (0: none).
#[no_mangle]
pub extern "C" fn kr_settings_len() -> usize {
    SETTINGS.lock().map(|slot| slot.len()).unwrap_or(0)
}

/// Open a photo for the detail view: decode the file at `pointer..pointer+len` once, with the frame settings at
/// `settings..settings+settings_len` (from `kr_develop16_half_settled`, or this call's own result last time). Returns 0
/// with the settings to keep (now with the frame's noise) as the result, or 1 with a plain-English message (then
/// develop the whole picture instead). Replaces any photo opened before.
///
/// # Safety
/// `pointer` and `settings` must point to `len` and `settings_len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_region_open(pointer: *const u8, len: usize, settings: *const u8, settings_len: usize) -> u32 {
    if let Ok(mut slot) = REGION.lock() { *slot = None; }
    keep(Vec::new());
    let bytes = std::slice::from_raw_parts(pointer, len);
    let Some(settings) = kestrel_raw::FrameSettings::from_bytes(std::slice::from_raw_parts(settings, settings_len)) else {
        keep(b"The detail view's settings for this photo could not be read.".to_vec());
        return 1;
    };
    match kestrel_raw::RegionDevelop::open(bytes, settings) {
        Ok(session) => {
            keep(session.settings().to_bytes());
            if let Ok(mut slot) = REGION.lock() { *slot = Some(session); }
            0
        }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// Develop the region (x, y, w, h) of the open photo's upright full-size picture (`kr_region_open`). Returns 0 with the
/// picture as the result (`kr_develop16`'s layout; it covers `kr_region_x`, `kr_region_y` and its own size, clipped to
/// the picture), or 1 with a plain-English message.
#[no_mangle]
pub extern "C" fn kr_region(x: u32, y: u32, w: u32, h: u32) -> u32 {
    keep(Vec::new());
    let Ok(slot) = REGION.lock() else { keep(b"The detail view is busy.".to_vec()); return 1 };
    let Some(session) = slot.as_ref() else { keep(b"No photo is open for the detail view.".to_vec()); return 1 };
    match session.region((x, y, w, h)) {
        Ok((picture, got)) => {
            let out = kestrel_raw::rgb16_bytes(&picture);
            drop(picture);
            if let Ok(mut at) = REGION_AT.lock() { *at = (got.0, got.1); }
            keep(out);
            0
        }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// Where the last `kr_region` picture's left edge sits on the full-size picture.
#[no_mangle]
pub extern "C" fn kr_region_x() -> u32 { REGION_AT.lock().map(|at| at.0).unwrap_or(0) }

/// Where the last `kr_region` picture's top edge sits on the full-size picture.
#[no_mangle]
pub extern "C" fn kr_region_y() -> u32 { REGION_AT.lock().map(|at| at.1).unwrap_or(0) }

/// The open photo's upright full-size width (`kr_region_open`); 0 when none is open.
#[no_mangle]
pub extern "C" fn kr_region_width() -> u32 { REGION.lock().ok().and_then(|s| s.as_ref().map(|r| r.size().0)).unwrap_or(0) }

/// The open photo's upright full-size height; 0 when none is open.
#[no_mangle]
pub extern "C" fn kr_region_height() -> u32 { REGION.lock().ok().and_then(|s| s.as_ref().map(|r| r.size().1)).unwrap_or(0) }

/// Let the open photo go (its decoded sensor data is the largest thing the detail view keeps).
#[no_mangle]
pub extern "C" fn kr_region_close() {
    if let Ok(mut slot) = REGION.lock() { *slot = None; }
}

/// The recovery develop (`kestrel_raw::develop_rgb16_recovery`): the default develop with the band it rounds to pure
/// white refilled from a develop `ev_milli` / 1000 EV darker. `half` 1 for the half-size develop (its full size is kept
/// for `kr_full_width` / `kr_full_height`, as `kr_develop16_half`), 0 for full size. Returns 0 with the picture
/// (`kr_develop16` layout) as the result, or 1 with a plain-English message as the result.
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_develop16_recovery(pointer: *const u8, len: usize, ev_milli: i32, half: u32) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    keep(Vec::new());
    keep_full_size((0, 0));
    match kestrel_raw::develop_rgb16_recovery(bytes, ev_milli as f32 / 1000.0, half == 1) {
        Ok((picture, full)) => { let out = kestrel_raw::rgb16_bytes(&picture); drop(picture); keep(out); keep_full_size(full); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// How far a recovery develop would lower this RAW's exposure, in thousandths of an EV (0 to -3000; 0 = nothing
/// recorded above white), or `i32::MIN` when the file could not be read.
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_recovery_offset(pointer: *const u8, len: usize) -> i32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    match kestrel_raw::recovery_offset_of(bytes) {
        Ok(ev) => (ev * 1000.0).round() as i32,
        Err(_) => i32::MIN,
    }
}

/// The full develop's width for the last `kr_develop16_half`; 0 when it failed or none has run.
#[no_mangle]
pub extern "C" fn kr_full_width() -> u32 {
    FULL_SIZE.lock().map(|slot| slot.0).unwrap_or(0)
}

/// The full develop's height for the last `kr_develop16_half`; 0 when it failed or none has run.
#[no_mangle]
pub extern "C" fn kr_full_height() -> u32 {
    FULL_SIZE.lock().map(|slot| slot.1).unwrap_or(0)
}

/// 0 for an ordinary RAW, 1 for Nikon High Efficiency, 2 for High Efficiency*, 3 for "send more of the file", from a
/// file's first bytes and full length.
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_sensor_mode(pointer: *const u8, len: usize, file_len: usize) -> u32 {
    let prefix = std::slice::from_raw_parts(pointer, len);
    use kestrel_raw::nikon_he::{PrefixVerdict, SensorDecoder};
    match kestrel_raw::nikon_he::prefix_verdict(prefix, file_len.max(len)) {
        PrefixVerdict::HighEfficiency(SensorDecoder::NikonHe) => 1,
        PrefixVerdict::HighEfficiency(SensorDecoder::NikonHeStar) => 2,
        PrefixVerdict::NeedMore => 3,
        _ => 0,
    }
}

/// Where the last result starts. Valid until the next call that makes a result.
#[no_mangle]
pub extern "C" fn kr_result_pointer() -> *const u8 {
    RESULT.lock().map(|slot| slot.as_ptr()).unwrap_or(std::ptr::null())
}

/// How long the last result is.
#[no_mangle]
pub extern "C" fn kr_result_len() -> usize {
    RESULT.lock().map(|slot| slot.len()).unwrap_or(0)
}

/// The develop this binary runs (`kestrel_raw::scene_develop::LOOK_VERSION`). The web app's caches are keyed by
/// `DEVELOP_VERSION` (src/core/backgroundDevelop.ts); a unit test (src/providers/wasiShim.test.ts) checks the committed
/// binary reports the version the crate source and the app expect, so a stale binary can't store old pictures under a
/// new version's keys.
#[no_mangle]
pub extern "C" fn kr_look_version() -> u32 {
    kestrel_raw::scene_develop::LOOK_VERSION
}

/// Encode a 16-bit picture (`kestrel_raw::rgb16_bytes` layout) as InFlight's JPEG at `quality` 1..100: the same bytes
/// on every platform (`kestrel_raw::jpeg_encode`, natively `inflight-jpeg`, and src/core/jpegEncode.ts). Returns 0 with
/// the JPEG as the result, or 1 with a plain-English message as the result.
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_encode_jpeg16(pointer: *const u8, len: usize, quality: u32) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    keep(Vec::new());
    match kestrel_raw::jpeg_encode::encode_rgb16_bytes(bytes, quality) {
        Ok(jpeg) => { keep(jpeg); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// The camera's as-shot white of the RAW file at `pointer..pointer+len` (`kestrel_raw::as_shot_white_of`, read from the
/// metadata without developing), for Edit's Kelvin control. Returns 0 with eight bytes as the result (kelvin then Duv,
/// little-endian f32), or 1 with an empty result when the file gives none (the app keeps relative Temperature).
///
/// # Safety
/// `pointer` must point to `len` initialised bytes from `kr_alloc`.
#[no_mangle]
pub unsafe extern "C" fn kr_as_shot_white(pointer: *const u8, len: usize) -> u32 {
    let bytes = std::slice::from_raw_parts(pointer, len);
    match kestrel_raw::as_shot_white_of(bytes) {
        Some((kelvin, duv)) => {
            let mut out = Vec::with_capacity(8);
            out.extend_from_slice(&kelvin.to_le_bytes());
            out.extend_from_slice(&duv.to_le_bytes());
            keep(out);
            0
        }
        None => { keep(Vec::new()); 1 }
    }
}

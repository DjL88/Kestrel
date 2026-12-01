//! The bytes of a file the page sends to a native command.
//!
//! On desktop and iOS the page sends raw bytes (`InvokeBody::Raw`). Android's web view cannot read a request body, so
//! Tauri sends every Android call through `postMessage` as JSON: a `Uint8Array` arrives as an array of numbers (about a
//! machine word per byte here, over a gigabyte for a large NEF) and never as raw bytes (Tauri's own `InvokeBody` docs).
//! On Android the page therefore sends `{ "base64": "..." }` (src/providers/rawDevelop.ts `nativeFileArgument`), which
//! arrives as one string. Anything else is refused with a plain message, never read as something it is not.

use base64::Engine as _;
use tauri::ipc::InvokeBody;

/// The file the page sent: raw bytes, or `{ "base64": "..." }` (Android). Refuses anything else.
pub fn bytes(body: &InvokeBody) -> Result<Vec<u8>, String> {
    match body {
        InvokeBody::Raw(bytes) if !bytes.is_empty() => Ok(bytes.clone()),
        InvokeBody::Json(value) => {
            let Some(text) = value.get("base64").and_then(|text| text.as_str()) else { return Err(NOT_SENT.into()) };
            let bytes = base64::engine::general_purpose::STANDARD.decode(text).map_err(|_| NOT_SENT.to_string())?;
            if bytes.is_empty() { Err(NOT_SENT.into()) } else { Ok(bytes) }
        }
        _ => Err(NOT_SENT.into()),
    }
}

const NOT_SENT: &str = "No file was sent.";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_bytes_pass_through() {
        assert_eq!(bytes(&InvokeBody::Raw(vec![1, 2, 3])).unwrap(), vec![1, 2, 3]);
    }

    #[test]
    fn android_base64_is_decoded() {
        let body = InvokeBody::Json(serde_json::json!({ "base64": "TklLT04AAQL/" }));
        assert_eq!(bytes(&body).unwrap(), b"NIKON\x00\x01\x02\xff".to_vec());
    }

    #[test]
    fn a_number_array_or_bad_text_is_refused() {
        for value in [serde_json::json!([1, 2, 3]), serde_json::json!({ "base64": "not base64!" }), serde_json::json!({ "base64": "" }), serde_json::json!({})] {
            assert_eq!(bytes(&InvokeBody::Json(value)).unwrap_err(), NOT_SENT);
        }
        assert_eq!(bytes(&InvokeBody::Raw(Vec::new())).unwrap_err(), NOT_SENT);
    }
}

//! The Rust edit stage (crates/kestrel-edit) for the page: lens, fringes, healing, own denoise, colour and luminance
//! noise on a 16-bit picture, on every core. Off by default (flag 'rust-stage', src/providers/editStage.ts); the engine
//! does not call it yet. The same samples as `editStageRgb16` within 1 in 65535, and the same as the web build.
//!
//! The request body is one frame: the length of a JSON header (u32 little-endian), the header
//! `{"recipe": StageRecipe, "rect": {x, y, w, h} | null}`, then the picture (`kestrel_raw::rgb16_bytes` layout).
//! The reply is the staged picture, or only `rect` of it, in the same layout.
use serde::Deserialize;

#[derive(Deserialize)]
struct Header {
    recipe: kestrel_edit::StageRecipe,
    #[serde(default)]
    rect: Option<kestrel_edit::Rect>,
}

/// Runs one framed request (see the module comment). Errors are plain sentences for the page.
pub fn run(body: &[u8]) -> Result<Vec<u8>, String> {
    if body.len() < 4 {
        return Err("Nothing was sent to edit.".into());
    }
    let header_len = u32::from_le_bytes([body[0], body[1], body[2], body[3]]) as usize;
    let header_end = 4usize.checked_add(header_len).filter(|end| *end <= body.len()).ok_or("The edit request was cut short.")?;
    let header: Header = serde_json::from_slice(&body[4..header_end]).map_err(|e| format!("The edit could not be read: {e}"))?;
    let image = kestrel_edit::Rgb16::from_bytes(&body[header_end..])?;
    match header.rect {
        Some(rect) => kestrel_edit::edit_stage_region(&image, &header.recipe, rect).map(|(view, _)| view.to_bytes()),
        None => {
            let mut image = image;
            kestrel_edit::edit_stage(&mut image, &header.recipe)?;
            Ok(image.to_bytes())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(header: &str, image: &kestrel_edit::Rgb16) -> Vec<u8> {
        let mut out = (header.len() as u32).to_le_bytes().to_vec();
        out.extend_from_slice(header.as_bytes());
        out.extend_from_slice(&image.to_bytes());
        out
    }

    fn picture() -> kestrel_edit::Rgb16 {
        let (width, height) = (64, 48);
        let data = (0..width * height * 3).map(|i| ((i * 977) % 60000 + 2000) as u16).collect();
        kestrel_edit::Rgb16 { width, height, data }
    }

    #[test]
    fn stages_a_whole_picture_and_a_view() {
        let image = picture();
        let header = r#"{"recipe":{"own":0,"chroma":0.5,"chromaRadius":2,"luma":0.3,"lens":{"vignetting":0.5}}}"#;
        let whole = kestrel_edit::Rgb16::from_bytes(&run(&frame(header, &image)).unwrap()).unwrap();
        assert_eq!((whole.width, whole.height), (64, 48));
        assert_ne!(whole.data, image.data);
        let header = r#"{"recipe":{"own":0,"chroma":0.5,"chromaRadius":2,"luma":0.3,"lens":{"vignetting":0.5}},"rect":{"x":10,"y":5,"w":20,"h":12}}"#;
        let view = kestrel_edit::Rgb16::from_bytes(&run(&frame(header, &image)).unwrap()).unwrap();
        assert_eq!((view.width, view.height), (20, 12));
        for y in 0..12 {
            assert_eq!(view.data[y * 60..(y + 1) * 60], whole.data[((5 + y) * 64 + 10) * 3..((5 + y) * 64 + 30) * 3]);
        }
    }

    #[test]
    fn refuses_a_broken_request_in_words() {
        assert!(run(&[1, 0]).is_err());
        assert!(run(&[200, 0, 0, 0, b'{']).is_err());
        assert!(run(&frame("{}", &picture())).unwrap_err().contains("could not be read"));
    }
}

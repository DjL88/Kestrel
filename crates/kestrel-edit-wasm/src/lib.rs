//! Kestrel's edit stage (crates/kestrel-edit) for the web app: the same Rust as the desktop app, on one thread.
//! Built for `wasm32-wasip1` like the RAW decoder, so the page reuses its small WASI shim (`src/providers/wasiShim.ts`).
//! A plain C interface: the page copies the picture (`kestrel_raw::rgb16_bytes` layout) and the recipe JSON in, calls one
//! function, and copies the result out.

use std::sync::Mutex;

/// The last result (a picture, or a UTF-8 error message), kept until the page has copied it out.
static RESULT: Mutex<Vec<u8>> = Mutex::new(Vec::new());

fn keep(bytes: Vec<u8>) {
    if let Ok(mut slot) = RESULT.lock() {
        *slot = bytes;
    }
}

/// Room for `len` bytes the page will fill. Freed with `ke_free`.
#[no_mangle]
pub extern "C" fn ke_alloc(len: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(len.max(1));
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// Release memory from `ke_alloc`.
///
/// # Safety
/// `pointer` and `len` must be exactly what `ke_alloc` returned and was given.
#[no_mangle]
pub unsafe extern "C" fn ke_free(pointer: *mut u8, len: usize) {
    if !pointer.is_null() {
        drop(Vec::from_raw_parts(pointer, 0, len.max(1)));
    }
}

unsafe fn inputs<'a>(picture: *const u8, picture_len: usize, recipe: *const u8, recipe_len: usize) -> Result<(kestrel_edit::Rgb16, kestrel_edit::StageRecipe), String> {
    let image = kestrel_edit::Rgb16::from_bytes(std::slice::from_raw_parts(picture, picture_len))?;
    let text = std::str::from_utf8(std::slice::from_raw_parts(recipe, recipe_len)).map_err(|_| "The edit could not be read.".to_string())?;
    Ok((image, kestrel_edit::parse_recipe(text)?))
}

/// The whole stage. Returns 0 with the staged picture as the result, or 1 with a plain-English message.
///
/// # Safety
/// Both pointers must point to the given number of initialised bytes from `ke_alloc`.
#[no_mangle]
pub unsafe extern "C" fn ke_stage(picture: *const u8, picture_len: usize, recipe: *const u8, recipe_len: usize) -> u32 {
    keep(Vec::new());
    match inputs(picture, picture_len, recipe, recipe_len).and_then(|(mut image, recipe)| kestrel_edit::edit_stage(&mut image, &recipe).map(|_| image)) {
        Ok(image) => { keep(image.to_bytes()); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// The stage for a view (`x`, `y`, `w`, `h` in the picture's pixels) only: the same samples as the whole stage there.
/// Returns 0 with the view's picture as the result, or 1 with a plain-English message.
///
/// # Safety
/// Both pointers must point to the given number of initialised bytes from `ke_alloc`.
#[no_mangle]
pub unsafe extern "C" fn ke_stage_region(picture: *const u8, picture_len: usize, recipe: *const u8, recipe_len: usize, x: u32, y: u32, w: u32, h: u32) -> u32 {
    keep(Vec::new());
    let rect = kestrel_edit::Rect { x: x as usize, y: y as usize, w: w as usize, h: h as usize };
    match inputs(picture, picture_len, recipe, recipe_len).and_then(|(image, recipe)| kestrel_edit::edit_stage_region(&image, &recipe, rect)) {
        Ok((view, _)) => { keep(view.to_bytes()); 0 }
        Err(message) => { keep(message.into_bytes()); 1 }
    }
}

/// Where the last result starts.
#[no_mangle]
pub extern "C" fn ke_result_pointer() -> *const u8 {
    RESULT.lock().map(|slot| slot.as_ptr()).unwrap_or(std::ptr::null())
}

/// How long the last result is.
#[no_mangle]
pub extern "C" fn ke_result_len() -> usize {
    RESULT.lock().map(|slot| slot.len()).unwrap_or(0)
}

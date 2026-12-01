//! Kestrel's edit stage in Rust: everything `editStageRgb16` (`src/core/master16.ts`) does to a 16-bit picture before
//! tone, in its order: lens correction, colour fringes, healing, the own camera-aware denoise, colour noise and luminance
//! noise. The same samples as the TypeScript within 1 in 65535 (the parity tests and `scripts/edit-stage-parity.ts`
//! measure it), on every core natively and on one thread in WebAssembly.
//!
//! The picture is display-encoded 16-bit sRGB, R G B per pixel, row by row (`kestrel_raw::rgb16_bytes` layout in bytes).
//! Nothing here reads or writes files; the caller hands in the picture and gets the staged picture back.

pub mod fringe;
pub mod heal;
mod js;
pub mod lens;
pub mod noise;
pub mod own;
pub mod own_image;
mod par;
pub mod recipe;
pub mod srgb;

pub use own_image::OwnReport;
pub use recipe::StageRecipe;

/// A 16-bit RGB picture.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rgb16 {
    pub width: usize,
    pub height: usize,
    /// R, G, B per pixel, row by row.
    pub data: Vec<u16>,
}

impl Rgb16 {
    /// Reads the decoder's layout: width and height (u32 little-endian), then the samples (u16 little-endian).
    pub fn from_bytes(bytes: &[u8]) -> Result<Rgb16, String> {
        if bytes.len() < 8 {
            return Err("The picture is too short.".into());
        }
        let width = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
        let height = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
        let count = width.checked_mul(height).and_then(|n| n.checked_mul(3)).ok_or("The picture is too large.")?;
        if bytes.len() != 8 + count * 2 {
            return Err("The picture's size does not match its samples.".into());
        }
        let data = bytes[8..].chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
        Ok(Rgb16 { width, height, data })
    }

    /// The same layout back.
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + self.data.len() * 2);
        out.extend_from_slice(&(self.width as u32).to_le_bytes());
        out.extend_from_slice(&(self.height as u32).to_le_bytes());
        for v in &self.data {
            out.extend_from_slice(&v.to_le_bytes());
        }
        out
    }
}

/// A rectangle of the picture, in its pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
pub struct Rect { pub x: usize, pub y: usize, pub w: usize, pub h: usize }

/// Before the own denoise: lens, fringes, healing (`stageBeforeOwnDenoise`).
fn stage_before(image: &mut Rgb16, recipe: &StageRecipe) {
    let (w, h) = (image.width, image.height);
    lens::apply_lens_correction(&mut image.data, w, h, recipe.lens.as_ref(), recipe.lens_centre.as_ref());
    fringe::apply_fringe(&mut image.data, w, h, recipe.lateral_ca.as_ref(), recipe.defringe.as_ref(), recipe.lens_centre.as_ref());
    heal::apply_heal(&mut image.data, w, h, recipe.heal.as_deref(), w.max(h) as f64);
}

/// After the own denoise: colour noise, then luminance noise with tonal zones (`stageAfterOwnDenoise`).
fn stage_after(data: &mut [u16], width: usize, height: usize, recipe: &StageRecipe) -> Result<(), String> {
    if recipe.chroma > 0.0 {
        noise::denoise_chroma(data, width, height, recipe.chroma.min(1.0), if recipe.chroma_radius == 2 { 2 } else { 1 })?;
    }
    let zones = recipe::Zones::strengths(recipe.zones.as_ref());
    if recipe.luma > 0.0 || zones.iter().any(|v| *v > 0.0) {
        noise::denoise_luminance(data, width, height, recipe.luma.clamp(0.0, 1.0), &zones)?;
    }
    Ok(())
}

fn check(image: &Rgb16) -> Result<(), String> {
    if image.width == 0 || image.height == 0 || image.data.len() != image.width * image.height * 3 {
        return Err("The picture's size does not match its samples.".into());
    }
    Ok(())
}

/// `editStageRgb16(image, edit, lens)` in place. Returns what the own denoise did (its reading and any note).
pub fn edit_stage(image: &mut Rgb16, recipe: &StageRecipe) -> Result<OwnReport, String> {
    check(image)?;
    stage_before(image, recipe);
    let mut report = OwnReport::default();
    if recipe.own > 0.0 {
        let (out, r) = own_image::own_denoise_rgb16(&image.data, image.width, image.height, recipe.own)?;
        image.data = out;
        report = r;
    }
    stage_after(&mut image.data, image.width, image.height, recipe)?;
    Ok(report)
}

/// Pixels each way the noise filters after the own denoise reach: colour (up to 2) then luminance (up to 2).
const AFTER_HALO: usize = 4;

/// The staged picture inside `rect` only, for a 100% view: the same samples as `edit_stage` on the whole picture, cropped
/// to `rect`. Lens, fringes and healing still run on the whole picture (they move pixels); the own denoise reads the noise
/// once for the whole picture and then denoises only the 512 px tiles under `rect` and a small halo, which is the slow part.
pub fn edit_stage_region(image: &Rgb16, recipe: &StageRecipe, rect: Rect) -> Result<(Rgb16, OwnReport), String> {
    check(image)?;
    let (width, height) = (image.width, image.height);
    if rect.w == 0 || rect.h == 0 || rect.x + rect.w > width || rect.y + rect.h > height {
        return Err("The view is outside the picture.".into());
    }
    let mut staged = image.clone();
    stage_before(&mut staged, recipe);
    // The area the noise filters need around the view, clamped to the picture.
    let ex0 = rect.x.saturating_sub(AFTER_HALO);
    let ey0 = rect.y.saturating_sub(AFTER_HALO);
    let ex1 = width.min(rect.x + rect.w + AFTER_HALO);
    let ey1 = height.min(rect.y + rect.h + AFTER_HALO);
    let mut report = OwnReport::default();
    let mut denoised = staged.data.clone();
    if recipe.own > 0.0 {
        match own_image::setup(&staged.data, width, height, recipe.own)? {
            Ok(setup) => {
                own_image::run_tiles(&staged.data, &mut denoised, width, height, &setup, recipe.own, Some((ex0, ey0, ex1 - ex0, ey1 - ey0)));
                report = own_image::report_for(&setup, recipe.own);
            }
            Err(r) => report = r,
        }
    }
    drop(staged);
    let (cw, ch) = (ex1 - ex0, ey1 - ey0);
    let mut crop = vec![0u16; cw * ch * 3];
    for y in 0..ch {
        let from = ((ey0 + y) * width + ex0) * 3;
        crop[y * cw * 3..(y + 1) * cw * 3].copy_from_slice(&denoised[from..from + cw * 3]);
    }
    drop(denoised);
    stage_after(&mut crop, cw, ch, recipe)?;
    let (ox, oy) = (rect.x - ex0, rect.y - ey0);
    let mut out = vec![0u16; rect.w * rect.h * 3];
    for y in 0..rect.h {
        let from = ((oy + y) * cw + ox) * 3;
        out[y * rect.w * 3..(y + 1) * rect.w * 3].copy_from_slice(&crop[from..from + rect.w * 3]);
    }
    Ok((Rgb16 { width: rect.w, height: rect.h, data: out }, report))
}

/// Parses a recipe sent as JSON (`src/providers/editStage.ts`, `stageRecipe`).
pub fn parse_recipe(json: &str) -> Result<StageRecipe, String> {
    serde_json::from_str(json).map_err(|e| format!("The edit could not be read: {e}"))
}

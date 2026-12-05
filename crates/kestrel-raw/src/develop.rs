//! Full RAW development to a picture the editor can use: decode the sensor data (rawler, or `nikon_he` for Nikon High
//! Efficiency), develop it with Kestrel's own `scene_develop`, turn it the way the camera was held and encode a
//! high-quality JPEG at the file's full resolution. Pure: no files, no clock, no platform calls, so the desktop app and the
//! WebAssembly build run exactly the same code. The original is only read.

use image::codecs::jpeg::JpegEncoder;
use image::{ImageBuffer, Pixel, Rgb};
use rayon::prelude::*;
use rawler::imgop::develop::RawDevelop;

/// Turn the picture the way the camera was held, from the file's EXIF orientation (1 to 8). The sensor data is always stored
/// sideways-on, so without this a portrait photograph comes out lying on its side.
///
/// The same pixels as `image::imageops`' rotate and flip, exactly, but in 64 x 64 tiles over all cores: a quarter turn of a
/// 45-megapixel frame reads its source column by column, which took the plain version about 2.4 s.
pub fn apply_orientation<P: Pixel + 'static>(image: ImageBuffer<P, Vec<P::Subpixel>>, exif_orientation: u16) -> ImageBuffer<P, Vec<P::Subpixel>>
where P::Subpixel: Send + Sync {
    if !(2..=8).contains(&exif_orientation) { return image; }
    let (w, h) = (image.width() as usize, image.height() as usize);
    let c = P::CHANNEL_COUNT as usize;
    let quarter = exif_orientation >= 5;
    let (ow, oh) = if quarter { (h, w) } else { (w, h) };
    // Where output pixel (x, y) comes from in the source.
    let source = move |x: usize, y: usize| -> (usize, usize) {
        match exif_orientation {
            2 => (w - 1 - x, y),
            3 => (w - 1 - x, h - 1 - y),
            4 => (x, h - 1 - y),
            5 => (y, x),
            6 => (y, h - 1 - x),
            7 => (w - 1 - y, h - 1 - x),
            _ => (w - 1 - y, x), // 8
        }
    };
    let src = image.as_raw();
    let mut out: Vec<P::Subpixel> = src.clone();
    const TILE: usize = 64;
    out.par_chunks_mut(TILE * ow * c).enumerate().for_each(|(band, rows)| {
        let top = band * TILE;
        let band_rows = rows.len() / (ow * c);
        for left in (0..ow).step_by(TILE) {
            for dy in 0..band_rows {
                let y = top + dy;
                for x in left..(left + TILE).min(ow) {
                    let (sx, sy) = source(x, y);
                    let from = (sy * w + sx) * c;
                    let to = (dy * ow + x) * c;
                    rows[to..to + c].copy_from_slice(&src[from..from + c]);
                }
            }
        }
    });
    ImageBuffer::from_raw(ow as u32, oh as u32, out).expect("same number of samples")
}

/// `FrameSettings` bytes for "the camera JPEG's turn is not known".
const NO_TURN: u8 = 0xFF;

/// The EXIF orientation (1 to 8) the develop is turned by. The file's own when it says how the camera was held (2 to 8).
/// When it says nothing (0) or "normal" (1), and the camera's own JPEG is clearly a turned copy of the develop
/// (`preview_turn`, from `camera_look::fit_turned`), the develop is turned to match the JPEG: some cameras store an
/// upright-portrait photo's JPEG already turned and leave the flag at "normal", so the grid (which shows that JPEG) and
/// the editor would otherwise disagree. The RAW side of the app's older preview match (`src/core/orientMatch.ts`).
pub fn upright_orientation(file: u16, preview_turn: Option<u8>) -> u16 {
    if (2..=8).contains(&file) { return file; }
    match preview_turn {
        // The JPEG is our picture turned a quarter anticlockwise: EXIF 8 turns it that way. Clockwise: EXIF 6.
        Some(1) => 8,
        Some(2) => 3,
        Some(3) => 6,
        _ => file.max(1),
    }
}

/// A plain-English reason for a decoder error, so the person sees what is going on rather than a library message.
/// Shared by every adapter (desktop develop, the 16-bit master, WebAssembly) so each gives the same plain wording.
pub fn explain(error: &str) -> String {
    if error.contains("HighEfficen") || error.contains("HighEfficien") {
        "This build of Kestrel can’t develop Nikon High Efficiency (HE/HE*) RAW files from their sensor data.".to_string()
    } else {
        format!("This RAW file could not be read: {error}")
    }
}

/// The developed picture at 16 bits per channel (display-encoded sRGB), turned the way the camera was held: exactly what
/// `develop_jpeg` encodes, before it is reduced to 8 bits. The editor's 16-bit export starts from this.
pub fn develop_rgb16(bytes: &[u8]) -> Result<ImageBuffer<Rgb<u16>, Vec<u16>>, String> {
    develop_rgb16_sized(bytes, false).map(|(picture, _)| picture)
}

/// The same 16-bit picture at half the sensor's width and height (about 4,100 px across on a 45-megapixel Nikon Z 8),
/// for editing copies the app shrinks to a few thousand pixels anyway. Each 2 x 2 Bayer block is taken as one pixel
/// instead of demosaicing (`scene_develop::develop_display_rgb16_half`), then the same As shot develop runs at this
/// size: the camera's look, lens geometry, colour and luminance noise reduction read from this picture's own (binned,
/// so lower) noise, and capture sharpening for this size. About five times faster than the full develop with a
/// fraction of its memory, and it looks like the full develop shrunk by half (tests:
/// `the_half_as_shot_develop_looks_like_the_full_one_shrunk*`). Sensors the half-size path doesn't cover (X-Trans,
/// four-colour, monochrome) come back at full size, so callers read the size from the picture. Detail views and exports
/// keep the full develop. `develop_rgb16_half_sized` also says the full develop's size.
pub fn develop_rgb16_half(bytes: &[u8]) -> Result<ImageBuffer<Rgb<u16>, Vec<u16>>, String> {
    develop_rgb16_sized(bytes, true).map(|(picture, _)| picture)
}

/// `develop_rgb16_half` with the width and height `develop_rgb16` would give for the same file (turned the way the
/// camera was held), so the app can say the original's real size without developing it at full size. Where the half-size
/// path doesn't apply, the picture is already full size and so is the size given.
pub fn develop_rgb16_half_sized(bytes: &[u8]) -> Result<(ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32)), String> {
    develop_rgb16_sized(bytes, true)
}

/// The develop, turned upright, and the full develop's size (turned too).
fn develop_rgb16_sized(bytes: &[u8], half: bool) -> Result<(ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32)), String> {
    let (mut raw, _decoder) = crate::stage_timing::time("decode", || crate::nikon_he::decode_sensor(bytes))?;
    let lens = crate::stage_timing::time("sensor corrections", || correct_sensor(bytes, &mut raw));
    // Start from the camera's own look (its embedded JPEG), as the editor's picture does.
    let (rgb16, orientation) = match develop_as_shot_settled(bytes, &raw, &lens, half)? {
        Some((display, settings)) => (display, settings.orientation(&raw)),
        None => (RawDevelop::default()
            .develop_intermediate(&raw)
            .map_err(|error| format!("This RAW file could not be developed: {error}"))?
            .to_dynamic_image()
            .ok_or_else(|| "This RAW file produced no picture.".to_string())?
            .to_rgb16(), raw.orientation.to_u16()),
    };
    // The full develop is the picture's frame on the sensor (`scene_develop::picture_frame`, the same crop the strip and
    // half-size paths use). The half-size path gives exactly half of it, rounded down; anything else is the full size.
    let (_, _, (frame_w, frame_h)) = crate::scene_develop::picture_frame(&raw);
    let (w, h) = rgb16.dimensions();
    let full = if half && (w as usize, h as usize) == (frame_w / 2, frame_h / 2) && (w as usize) < frame_w { (frame_w as u32, frame_h as u32) } else { (w, h) };
    let full = if (5..=8).contains(&orientation) { (full.1, full.0) } else { full };
    drop(raw);
    Ok((crate::stage_timing::time("orientation", || apply_orientation(rgb16, orientation)), full))
}

/// The half-size recovery develop from the default half develop already made (`default`, upright, as
/// `develop_rgb16_half_settled` gave it) and the frame settings from the same call (`settings`, `FrameSettings::to_bytes`):
/// its camera look is the one the darker pass needs, so only the darker develop runs: one develop, not two. The same
/// picture as `develop_rgb16_recovery(bytes, ev, true)`, bit for bit (test:
/// `recovery_from_the_kept_default_is_the_recovery_develop`). Anything that does not fit (no camera look on the
/// camera-look develop, another size) is developed in full by `develop_rgb16_recovery`.
pub fn develop_rgb16_recovery_from(bytes: &[u8], ev: f32, mut default: ImageBuffer<Rgb<u16>, Vec<u16>>, settings: &[u8])
    -> Result<(ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32)), String> {
    let settled = FrameSettings::from_bytes(settings).filter(|s| s.for_camera_look);
    let look = settled.as_ref().and_then(|settings| settings.camera_look.as_ref());
    let Some(look) = look.filter(|_| ev < 0.0 && ev.is_finite()) else {
        return develop_rgb16_recovery(bytes, ev, true);
    };
    let ev = ev.max(-crate::scene_develop::RECOVERY_MAX_EV);
    let (mut raw, _decoder) = crate::nikon_he::decode_sensor(bytes)?;
    let orientation = settled.as_ref().map_or_else(|| raw.orientation.to_u16(), |settings| settings.orientation(&raw));
    let (_, _, (frame_w, frame_h)) = crate::scene_develop::picture_frame(&raw);
    let half_size = ((frame_w / 2) as u32, (frame_h / 2) as u32);
    let turned = (5..=8).contains(&orientation);
    let upright_half = if turned { (half_size.1, half_size.0) } else { half_size };
    if default.dimensions() != upright_half || half_size.0 == 0 || half_size.1 == 0 {
        return develop_rgb16_recovery(bytes, ev, true);
    }
    let full = if turned { (frame_h as u32, frame_w as u32) } else { (frame_w as u32, frame_h as u32) };
    if !crate::highlight_fill::needs_recovery(&default) {
        return Ok((default, full));
    }
    let lens = correct_sensor(bytes, &mut raw);
    let base = crate::scene_develop::Look::for_camera_look();
    let darker = crate::scene_develop::Look { baseline_ev: base.baseline_ev + ev, ..base };
    let Some(mut dark) = develop_corrected(&raw, &lens, &darker, true)? else { return develop_rgb16_recovery(bytes, ev, true) };
    if dark.dimensions() != half_size {
        return develop_rgb16_recovery(bytes, ev, true);
    }
    look.apply(&mut dark);
    drop(raw);
    // Every step of the fill is per pixel or reads the whole picture's histogram, so filling the upright pictures gives
    // the same result as filling before turning them.
    let dark = apply_orientation(dark, orientation);
    if dark.dimensions() != default.dimensions() {
        return develop_rgb16_recovery(bytes, ev, true);
    }
    crate::highlight_fill::fill_highlights(&mut default, &dark);
    Ok((default, full))
}

/// The recovery develop: the default As shot develop with the band it rounds to pure white refilled from a second
/// develop of the same RAW at a lower baseline exposure (`ev`, 0 to -3 EV, from `scene_develop::recovery_offset`), so
/// highlights the sensor recorded keep their texture (`highlight_fill`). Below that band the result is exactly the
/// default develop. The darker develop carries the camera's look fitted on the default half-size develop. `ev` of 0 is
/// exactly `develop_rgb16_sized`. Same layout and size rules as `develop_rgb16_sized`.
pub fn develop_rgb16_recovery(bytes: &[u8], ev: f32, half: bool) -> Result<(ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32)), String> {
    if !(ev < 0.0) || !ev.is_finite() {
        return develop_rgb16_sized(bytes, half);
    }
    let ev = ev.max(-crate::scene_develop::RECOVERY_MAX_EV);
    let (mut raw, _decoder) = crate::nikon_he::decode_sensor(bytes)?;
    let lens = correct_sensor(bytes, &mut raw);
    let (_, _, frame_size) = crate::scene_develop::picture_frame(&raw);
    let default = match develop_as_shot_settled(bytes, &raw, &lens, half)? {
        // The fill cannot change this picture. Use the corrected As shot pixels,
        // not sensor maxima or the embedded preview, so borderline output stays identical.
        Some((display, settings)) if !crate::highlight_fill::needs_recovery(&display) => {
            let orientation = settings.orientation(&raw);
            drop(raw);
            return Ok(upright_recovery_result(display, orientation, frame_size, half));
        }
        default => default,
    };

    let base = crate::scene_develop::Look::for_camera_look();
    let darker = crate::scene_develop::Look { baseline_ev: base.baseline_ev + ev, ..base };
    // At half size reuse the settled look; at full size fit on the half-size picture as before.
    // Work that is still required for clipped photos may run in parallel on native.
    let own = crate::scene_develop::Look { baseline_ev: crate::scene_develop::Look::default().baseline_ev + ev, ..Default::default() };
    let fit_half = || if half { None } else {
        crate::camera_look::embedded_preview(bytes).and_then(|preview| {
            let fitted_on = develop_corrected(&raw, &lens, &base, true).ok().flatten()?;
            crate::camera_look::fit(&fitted_on, &preview)
        })
    };
    let (darker_dev, fitted) = rayon::join(|| develop_corrected(&raw, &lens, &darker, half), fit_half);
    let look = match (&default, half) {
        (Some((_, settled)), true) if settled.for_camera_look => settled.camera_look.clone(),
        (_, true) => None,
        (_, false) => fitted,
    };
    let darker_dev = if look.is_some() { darker_dev? } else { develop_corrected(&raw, &lens, &own, half)? };
    let Some(mut rgb16) = darker_dev else {
        return develop_rgb16_sized(bytes, half);
    };
    if let Some(look) = &look {
        look.apply(&mut rgb16);
    }
    // The default develop, with only its near-white band refilled from the darker one (highlight_fill.rs): midtones
    // and colours stay exactly the default's.
    let (rgb16, orientation) = match default {
        Some((mut default, settings)) => { crate::highlight_fill::fill_highlights(&mut default, &rgb16); (default, settings.orientation(&raw)) }
        None => (rgb16, raw.orientation.to_u16()),
    };
    drop(raw);
    Ok(upright_recovery_result(rgb16, orientation, frame_size, half))
}

fn upright_recovery_result(
    rgb16: ImageBuffer<Rgb<u16>, Vec<u16>>, orientation: u16, (frame_w, frame_h): (usize, usize), half: bool,
) -> (ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32)) {
    let (w, h) = rgb16.dimensions();
    let full = if half && (w as usize, h as usize) == (frame_w / 2, frame_h / 2) && (w as usize) < frame_w { (frame_w as u32, frame_h as u32) } else { (w, h) };
    let full = if (5..=8).contains(&orientation) { (full.1, full.0) } else { full };
    (apply_orientation(rgb16, orientation), full)
}

/// How far a recovery develop would lower this RAW's exposure (EV, 0 to -3; 0 = nothing recorded above white).
pub fn recovery_offset_of(bytes: &[u8]) -> Result<f32, String> {
    let (raw, _decoder) = crate::nikon_he::decode_sensor(bytes)?;
    Ok(crate::scene_develop::recovery_offset(&raw, &crate::scene_develop::Look::for_camera_look()))
}

/// A 16-bit picture as bytes for the page: width and height (u32, little-endian), then R, G, B samples (u16,
/// little-endian), row by row.
pub fn rgb16_bytes(image: &ImageBuffer<Rgb<u16>, Vec<u16>>) -> Vec<u8> {
    let samples = image.as_raw();
    let mut out = Vec::with_capacity(8 + samples.len() * 2);
    out.extend_from_slice(&image.width().to_le_bytes());
    out.extend_from_slice(&image.height().to_le_bytes());
    for sample in samples {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

/// A picture in the `rgb16_bytes` layout back as an image, or None when the bytes are not that layout.
pub fn rgb16_from_bytes(layout: &[u8]) -> Option<ImageBuffer<Rgb<u16>, Vec<u16>>> {
    let header = layout.get(..8)?;
    let (w, h) = (u32::from_le_bytes(header[0..4].try_into().ok()?), u32::from_le_bytes(header[4..8].try_into().ok()?));
    let samples = &layout[8..];
    if samples.len() != (w as usize).checked_mul(h as usize)?.checked_mul(6)? { return None; }
    ImageBuffer::from_raw(w, h, samples.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect())
}

pub fn develop_jpeg(bytes: &[u8]) -> Result<Vec<u8>, String> {
    develop_jpeg_sized(bytes, false)
}

/// The same develop at half the sensor's width and height (see `scene_develop::develop_display_rgb16_half`): for the
/// screen-size copy the app keeps after import, about five times faster than the full size it would throw away.
pub fn develop_jpeg_screen(bytes: &[u8]) -> Result<Vec<u8>, String> {
    develop_jpeg_sized(bytes, true)
}

fn develop_jpeg_sized(bytes: &[u8], half: bool) -> Result<Vec<u8>, String> {
    // Nikon High Efficiency NEFs are decoded from their sensor data by `nikon_he`; everything else by rawler.
    let (mut raw, _decoder) = crate::nikon_he::decode_sensor(bytes)?;
    let lens = correct_sensor(bytes, &mut raw);
    // Kestrel's own develop (highlight reconstruction, no clipping, filmic shoulder), shared with the 16-bit master.
    // Sensors it doesn't handle yet (monochrome, four-colour) keep rawler's default develop.
    // Every RAW starts out looking like the camera's own JPEG (see `camera_look`).
    let display = develop_as_shot_settled(bytes, &raw, &lens, half)?;
    let mut look = None;
    let mut orientation = raw.orientation.to_u16();
    let rgb8 = match display {
        Some((display, settings)) => {
            orientation = settings.orientation(&raw);
            look = settings.camera_look;
            crate::scene_develop::to_rgb8_dithered(&display)
        }
        None => RawDevelop::default()
            .develop_intermediate(&raw)
            .map_err(|error| format!("This RAW file could not be developed: {error}"))?
            .to_dynamic_image()
            .ok_or_else(|| "This RAW file produced no picture.".to_string())
            .map(|picture| crate::scene_develop::to_rgb8_dithered(&picture.to_rgb16()))?,
    };
    let rgb = apply_orientation(rgb8, orientation);
    let mut out = Vec::with_capacity((rgb.width() * rgb.height()) as usize / 4);
    JpegEncoder::new_with_quality(&mut out, 95)
        .encode_image(&rgb)
        .map_err(|error| format!("The developed picture could not be saved: {error}"))?;
    let out = if lens.is_empty() { out } else { with_comment(out, &lens.summary()) };
    let out = match look {
        Some(look) => with_comment(out, &look.comment()),
        None => out,
    };
    Ok(match crate::scene_develop::as_shot_white(&raw) {
        Some((kelvin, duv)) => with_as_shot_comment(out, kelvin, duv),
        None => out,
    })
}

/// Read the lens corrections the file carries (`lens_correction`) and apply the brightness ones (shading, vignetting)
/// to the sensor data. Every develop that starts from a RAW calls this, so the screen and the export match.
pub fn correct_sensor(bytes: &[u8], raw: &mut rawler::RawImage) -> crate::lens_correction::LensCorrection {
    let (_, _, (w, h)) = crate::scene_develop::picture_frame(raw);
    let mut lens = crate::lens_correction::from_file_for(bytes, Some((w as f64, h as f64)));
    // Only when the file has nothing of its own: the lensfun database, if it knows this exact lens and camera.
    if lens.is_empty() {
        lens.lensfun = crate::lensfun::lookup(bytes, &raw.camera.make, &raw.camera.model, (w as f64, h as f64));
    }
    crate::lens_correction::apply_to_sensor(&lens, raw);
    lens
}

/// Kestrel's develop of a decoded RAW with the file's lens geometry corrected, before the camera's look and before
/// orientation: what every adapter (editor picture, 16-bit master, WebAssembly) starts from. `lens` comes from
/// `correct_sensor`. `half`: the half-size screen develop. None for sensors Kestrel's develop doesn't handle yet.
///
/// The geometry (distortion and lateral colour) is resampled before colour noise reduction and capture sharpening, not
/// after: resampling a sharpened picture softened its finest detail again (on the owner's robin, the finest-detail
/// ratio to the camera's JPEG went from 0.58 to 0.43 through the old bilinear resample afterwards).
pub fn develop_corrected(raw: &rawler::RawImage, lens: &crate::lens_correction::LensCorrection, look: &crate::scene_develop::Look, half: bool)
    -> Result<Option<ImageBuffer<Rgb<u16>, Vec<u16>>>, String> {
    crate::scene_develop::develop_display_rgb16_with(raw, look, half, |display, half_used| crate::stage_timing::time("lens geometry", || correct_geometry(lens, raw, display, half_used)))
}

/// Kestrel's develop with the camera's own look (its embedded JPEG, `camera_look`) on top: what every RAW starts out as.
/// Where the file has a camera JPEG, the develop keeps the highlight headroom the look's curves need
/// (`Look::for_camera_look`); where it has none, or the look is not used (not the same picture), it is Kestrel's own
/// look. If the look can't be matched to that develop (a frame so bright that most of it sits in the shoulder can fail
/// the "same picture" check), Kestrel's own develop is tried with it too, as before. None for sensors this develop
/// doesn't handle (callers fall back). Also returns the look used.
pub fn develop_as_shot(bytes: &[u8], raw: &rawler::RawImage, lens: &crate::lens_correction::LensCorrection, half: bool)
    -> Result<Option<(ImageBuffer<Rgb<u16>, Vec<u16>>, Option<crate::camera_look::CameraLook>)>, String> {
    Ok(develop_as_shot_settled(bytes, raw, lens, half)?.map(|(display, settled)| (display, settled.camera_look)))
}

/// What the As shot develop settled for the whole frame: which of Kestrel's looks it developed with, and the camera's
/// look fitted on top (if any). A region develop (`develop_rgb16_region`) is given these, measured once on the half-size
/// develop, so the detail view's colours are the editor picture's.
#[derive(Clone, Debug)]
pub struct FrameSettings {
    /// Developed with `Look::for_camera_look` (true) or `Look::default` (false).
    pub for_camera_look: bool,
    pub camera_look: Option<crate::camera_look::CameraLook>,
    /// The full-size picture's noise as refine reads it (`scene_develop::RefineNoise`); None: each region reads its own.
    pub noise: Option<crate::scene_develop::RefineNoise>,
    /// How the camera's own JPEG is turned against the develop before orientation, when the look fit could tell
    /// clearly (`camera_look::fit_turned`: 0 to 3 quarter turns); None when it could not or there is no JPEG.
    pub preview_turn: Option<u8>,
    /// The camera look was fitted on the full-size develop (true), not the half-size one (false). The half-size fit
    /// differs from the whole frame's, mostly the shading and corner gain (see `region_matches_the_full_develop`), so
    /// `RegionDevelop::open` refits once on the full frame when this is false and keeps the result in the settings.
    pub look_from_full: bool,
}

impl FrameSettings {
    /// The orientation the develop is turned by (`upright_orientation`): the file's own, or the camera JPEG's turn when
    /// the file says nothing or "normal".
    pub fn orientation(&self, raw: &rawler::RawImage) -> u16 {
        upright_orientation(raw.orientation.to_u16(), self.preview_turn)
    }

    fn look(&self) -> crate::scene_develop::Look {
        if self.for_camera_look { crate::scene_develop::Look::for_camera_look() } else { crate::scene_develop::Look::default() }
    }

    /// As bytes for the page to keep with the photo and hand back (`from_bytes`).
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = b"KFS4".to_vec();
        out.push(self.for_camera_look as u8);
        out.push(self.preview_turn.filter(|t| *t <= 3).unwrap_or(NO_TURN));
        out.push(self.look_from_full as u8);
        let noise = self.noise.as_ref().map(|n| n.to_bytes()).unwrap_or_default();
        out.extend_from_slice(&(noise.len() as u32).to_le_bytes());
        out.extend(noise);
        if let Some(look) = &self.camera_look { out.push(1); out.extend(look.to_bytes()); } else { out.push(0); }
        out
    }

    pub fn from_bytes(bytes: &[u8]) -> Option<FrameSettings> {
        // KFS2 (before the camera JPEG's turn was kept): the file's own orientation, as those develops were turned.
        // KFS3 (before the look's fit was recorded): fitted on the half-size develop.
        let (base, rest, preview_turn, look_from_full) = if let Some(body) = bytes.strip_prefix(b"KFS4") {
            let (&base, rest) = body.split_first()?;
            let (&turn, rest) = rest.split_first()?;
            let (&full, rest) = rest.split_first()?;
            (base, rest, match turn { 0..=3 => Some(turn), NO_TURN => None, _ => return None }, match full { 0 => false, 1 => true, _ => return None })
        } else if let Some(body) = bytes.strip_prefix(b"KFS3") {
            let (&base, rest) = body.split_first()?;
            let (&turn, rest) = rest.split_first()?;
            (base, rest, match turn { 0..=3 => Some(turn), NO_TURN => None, _ => return None }, false)
        } else {
            let (&base, rest) = bytes.strip_prefix(b"KFS2")?.split_first()?;
            (base, rest, None, false)
        };
        if rest.len() < 4 { return None; }
        let n = u32::from_le_bytes([rest[0], rest[1], rest[2], rest[3]]) as usize;
        let rest = &rest[4..];
        if rest.len() < n { return None; }
        let noise = if n == 0 { None } else { Some(crate::scene_develop::RefineNoise::from_bytes(&rest[..n])?) };
        let rest = &rest[n..];
        let (&has, rest) = rest.split_first()?;
        let camera_look = match has { 0 if rest.is_empty() => None, 1 => Some(crate::camera_look::CameraLook::from_bytes(rest)?), _ => return None };
        Some(FrameSettings { for_camera_look: base == 1, camera_look, noise, preview_turn, look_from_full })
    }
}

/// `develop_as_shot`, also saying what it settled for the whole frame.
fn develop_as_shot_settled(bytes: &[u8], raw: &rawler::RawImage, lens: &crate::lens_correction::LensCorrection, half: bool)
    -> Result<Option<(ImageBuffer<Rgb<u16>, Vec<u16>>, FrameSettings)>, String> {
    let preview = crate::stage_timing::time("embedded preview", || crate::camera_look::embedded_preview(bytes));
    if let Some(preview) = &preview {
        let Some(mut display) = develop_corrected(raw, lens, &crate::scene_develop::Look::for_camera_look(), half)? else { return Ok(None) };
        if let Some((look, preview_turn)) = crate::stage_timing::time("camera-look fit", || crate::camera_look::fit_turned(&display, preview)) {
            crate::stage_timing::time("camera-look apply", || look.apply(&mut display));
            return Ok(Some((display, FrameSettings { for_camera_look: true, camera_look: Some(look), noise: None, preview_turn, look_from_full: !half })));
        }
    }
    let Some(mut display) = develop_corrected(raw, lens, &crate::scene_develop::Look::default(), half)? else { return Ok(None) };
    let (look, preview_turn) = match preview.and_then(|preview| crate::camera_look::fit_turned(&display, &preview)) {
        Some((look, turn)) => (Some(look), turn),
        None => (None, None),
    };
    if let Some(look) = &look {
        look.apply(&mut display);
    }
    Ok(Some((display, FrameSettings { for_camera_look: false, camera_look: look, noise: None, preview_turn, look_from_full: !half })))
}

/// Patches of the full-size picture the frame's noise is read on: a grid of this many across and down, this size each.
const NOISE_PATCHES: (usize, usize) = (4, 3);
const NOISE_PATCH: usize = 640;

/// The full-size picture's noise as refine reads it (`scene_develop::RefineNoise`), read on a grid of full-size patches
/// spread over the frame (about a tenth of a 45 MP frame) instead of the whole develop. Every region of the photo is then
/// refined with the same noise, so they agree with each other wherever they meet.
fn frame_noise(raw: &rawler::RawImage, lens: &crate::lens_correction::LensCorrection, look: &crate::scene_develop::Look) -> Option<crate::scene_develop::RefineNoise> {
    let ((ox, oy), (aw, ah), frame) = crate::scene_develop::picture_frame(raw);
    let (nx, ny) = NOISE_PATCHES;
    let size = NOISE_PATCH.min(frame.0 / nx).min(frame.1 / ny) & !1;
    let reach = geometry_reach(lens, frame, (ox, oy), (aw, ah));
    if size < 64 {
        // A small frame: read the noise on all of it, as the full develop does.
        let mut whole = crate::scene_develop::develop_region_unrefined(raw, look, (0, 0, frame.0, frame.1)).ok()??;
        corrected_region(lens, &mut whole, (0, 0), frame, (ox, oy), (aw, ah));
        return Some(crate::scene_develop::refine_noise_of(&whole, raw, look));
    }
    let mut mosaic = ImageBuffer::<Rgb<u16>, Vec<u16>>::new((size * nx) as u32, (size * ny) as u32);
    for j in 0..ny { for i in 0..nx {
        // Patch centres evenly spread, kept off the very edge.
        let cx = frame.0 * (2 * i + 1) / (2 * nx);
        let cy = frame.1 * (2 * j + 1) / (2 * ny);
        let patch = ((cx - size / 2) & !1, (cy - size / 2) & !1, size, size);
        let developed = widened(patch, reach, 2, frame);
        let mut picture = crate::scene_develop::develop_region_unrefined(raw, look, developed).ok()??;
        corrected_region(lens, &mut picture, (developed.0, developed.1), frame, (ox, oy), (aw, ah));
        let piece = cut(&picture, (patch.0 - developed.0, patch.1 - developed.1, size, size));
        image::imageops::replace(&mut mosaic, &piece, (i * size) as i64, (j * size) as i64);
    } }
    let mut noise = crate::scene_develop::refine_noise_of(&mosaic, raw, look);
    // Capture sharpening reads its noise on fixed tiles, each on its own: develop exactly those, and its noise is the
    // whole picture's to the last digit.
    let tiles: Option<Vec<_>> = crate::scene_develop::capture_noise_tiles(frame.0, frame.1).into_iter().map(|tile| {
        let developed = widened(tile, reach + 8, 2, frame);
        let mut picture = crate::scene_develop::develop_region_unrefined(raw, look, developed).ok()??;
        corrected_region(lens, &mut picture, (developed.0, developed.1), frame, (ox, oy), (aw, ah));
        Some((tile, cut(&picture, (tile.0 - developed.0, tile.1 - developed.1, tile.2, tile.3))))
    }).collect();
    noise.capture = crate::scene_develop::capture_noise_from_tiles(raw, look, frame, &tiles?);
    Some(noise)
}

/// The lens geometry on a region at `at` of a `frame`-sized picture (as `correct_geometry` on the whole one).
fn corrected_region(lens: &crate::lens_correction::LensCorrection, picture: &mut ImageBuffer<Rgb<u16>, Vec<u16>>, at: (usize, usize), frame: (usize, usize), origin: (usize, usize), active: (usize, usize)) {
    if let Some(p) = &lens.profile { crate::lens_correction::apply_profile_region(p, picture, at, frame); }
    if let Some(lf) = &lens.lensfun { crate::lens_correction::apply_lensfun_region(lf, picture, at, frame); }
    if let Some(w) = &lens.warp { crate::lens_correction::apply_warp_region(w, picture, at, frame, (origin.0 as f64, origin.1 as f64), 1.0, (active.0 as f64, active.1 as f64)); }
}

/// How far the lens geometry moves any pixel of a `frame`-sized picture, plus room for its resampling.
fn geometry_reach(lens: &crate::lens_correction::LensCorrection, frame: (usize, usize), origin: (usize, usize), active: (usize, usize)) -> usize {
    8 + lens.profile.as_ref().map_or(0, |p| crate::lens_correction::profile_reach(p, frame))
        + lens.lensfun.as_ref().map_or(0, |lf| crate::lens_correction::lensfun_reach(lf, frame))
        + lens.warp.as_ref().map_or(0, |w| crate::lens_correction::warp_reach(w, frame, (origin.0 as f64, origin.1 as f64), 1.0, (active.0 as f64, active.1 as f64)))
}

/// The half-size develop (`develop_rgb16_half_sized`) and the frame settings it measured, for `develop_rgb16_region`.
/// The settings are None for sensors Kestrel's develop doesn't handle (no region develop for those).
pub fn develop_rgb16_half_settled(bytes: &[u8]) -> Result<(ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32), Option<FrameSettings>), String> {
    let (mut raw, _decoder) = crate::nikon_he::decode_sensor(bytes)?;
    let lens = correct_sensor(bytes, &mut raw);
    let (rgb16, settings) = match develop_as_shot_settled(bytes, &raw, &lens, true)? {
        Some((display, settings)) => (display, Some(settings)),
        None => return develop_rgb16_sized(bytes, true).map(|(picture, full)| (picture, full, None)),
    };
    let orientation = settings.as_ref().map_or_else(|| raw.orientation.to_u16(), |s| s.orientation(&raw));
    let (_, _, (frame_w, frame_h)) = crate::scene_develop::picture_frame(&raw);
    let (w, h) = rgb16.dimensions();
    let full = if (w as usize, h as usize) == (frame_w / 2, frame_h / 2) && (w as usize) < frame_w { (frame_w as u32, frame_h as u32) } else { (w, h) };
    let full = if (5..=8).contains(&orientation) { (full.1, full.0) } else { full };
    drop(raw);
    Ok((apply_orientation(rgb16, orientation), full, settings))
}

/// A rectangle `(x, y, w, h)` of the upright picture as the same rectangle of the picture before orientation (`w` x `h`
/// before orientation), and back. EXIF orientations 1 to 8, as `apply_orientation` turns the picture.
fn rect_before_orientation(rect: (usize, usize, usize, usize), orientation: u16, w: usize, h: usize) -> (usize, usize, usize, usize) {
    let (x, y, rw, rh) = rect;
    match orientation {
        2 => (w - x - rw, y, rw, rh),
        3 => (w - x - rw, h - y - rh, rw, rh),
        4 => (x, h - y - rh, rw, rh),
        5 => (y, x, rh, rw),
        6 => (y, h - x - rw, rh, rw),
        7 => (w - y - rh, h - x - rw, rh, rw),
        8 => (w - y - rh, x, rh, rw),
        _ => rect,
    }
}

fn rect_after_orientation(rect: (usize, usize, usize, usize), orientation: u16, w: usize, h: usize) -> (usize, usize, usize, usize) {
    let (x, y, rw, rh) = rect;
    match orientation {
        2 => (w - x - rw, y, rw, rh),
        3 => (w - x - rw, h - y - rh, rw, rh),
        4 => (x, h - y - rh, rw, rh),
        5 => (y, x, rh, rw),
        6 => (h - y - rh, x, rh, rw),
        7 => (h - y - rh, w - x - rw, rh, rw),
        8 => (y, w - x - rw, rh, rw),
        _ => rect,
    }
}

/// A region widened by `by` on every side and kept inside a `frame`; with `align`, its top-left is moved down to a
/// multiple of it (so half-resolution and down-sampled planes line up with the whole frame's).
fn widened(r: (usize, usize, usize, usize), by: usize, align: usize, frame: (usize, usize)) -> (usize, usize, usize, usize) {
    let x0 = r.0.saturating_sub(by) / align * align;
    let y0 = r.1.saturating_sub(by) / align * align;
    let x1 = (r.0 + r.2 + by).min(frame.0);
    let y1 = (r.1 + r.3 + by).min(frame.1);
    (x0, y0, x1 - x0, y1 - y0)
}

/// A part of `image` (its own coordinates).
fn cut(image: &ImageBuffer<Rgb<u16>, Vec<u16>>, r: (usize, usize, usize, usize)) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
    image::imageops::crop_imm(image, r.0 as u32, r.1 as u32, r.2 as u32, r.3 as u32).to_image()
}

/// Margin for capture sharpening and colour noise reduction (its widest guided filter reaches 16 px, then sharpening's
/// own bands): pixels this far inside a refined region match the whole frame's but for the noise read (`refine_full_size`).
const REFINE_MARGIN: usize = 64;
/// Region origins are moved down to a multiple of this, so the local contrast's down-sampled blur (blocks of up to 16 px
/// on a 45 MP frame) and the colour noise reduction's half-resolution planes line up with the whole frame's.
const REGION_ALIGN: usize = 64;

/// One region of the full-size As shot develop, for the detail view (see `RegionDevelop`), from the file's bytes.
pub fn develop_rgb16_region(bytes: &[u8], rect: (u32, u32, u32, u32), settings: &FrameSettings)
    -> Result<(ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32, u32, u32)), String> {
    RegionDevelop::open(bytes, settings.clone())?.region(rect)
}

/// The detail view's develop of one photo: the file decoded once, then any number of regions of its full-size As shot
/// develop, each developing only that region and the room its steps need around it (a viewport of a 45 MP frame takes a
/// fraction of the full develop, and panning develops only what comes into view).
///
/// `settings` come from `develop_rgb16_half_settled`; opening reads the frame's noise on patches (`frame_noise`) when
/// they have none yet, and `settings()` gives them back with it to keep. A region is the same pixels as `develop_rgb16`
/// cut to it but for two things, both measured in `region_matches_the_full_develop`: the camera's look is the one fitted
/// on the half-size develop (so zooming in keeps the editor picture's colours), and the noise refine reads is read on
/// patches of the frame (every region of the photo gets the same).
pub struct RegionDevelop {
    raw: rawler::RawImage,
    lens: crate::lens_correction::LensCorrection,
    settings: FrameSettings,
}

impl RegionDevelop {
    /// Decode the file and settle what every region needs. Errors where the region develop doesn't apply (the caller
    /// develops the whole picture).
    pub fn open(bytes: &[u8], mut settings: FrameSettings) -> Result<RegionDevelop, String> {
        let (mut raw, _decoder) = crate::nikon_he::decode_sensor(bytes)?;
        let lens = correct_sensor(bytes, &mut raw);
        if !settings.look_from_full {
            // The look fitted on the whole frame, once (the half-size fit is off by up to a few levels, mostly in
            // the corners). Kept only where it settles the same way as the half-size develop (same base look and
            // turn), so the region stays in step with the editor picture's orientation and tones; else the half
            // fit stays.
            if let Some((_, whole)) = develop_as_shot_settled(bytes, &raw, &lens, false)? {
                if whole.for_camera_look == settings.for_camera_look && whole.preview_turn == settings.preview_turn && whole.camera_look.is_some() == settings.camera_look.is_some() {
                    settings.camera_look = whole.camera_look;
                }
            }
            settings.look_from_full = true;
        }
        if settings.noise.is_none() {
            settings.noise = Some(frame_noise(&raw, &lens, &settings.look()).ok_or("This sensor's detail view develops the whole picture.")?);
        }
        Ok(RegionDevelop { raw, lens, settings })
    }

    /// The settings with the frame's noise, to keep with the photo and hand back next time.
    pub fn settings(&self) -> &FrameSettings { &self.settings }

    /// The upright full-size picture's width and height.
    pub fn size(&self) -> (u32, u32) {
        let (_, _, (fw, fh)) = crate::scene_develop::picture_frame(&self.raw);
        let o = self.settings.orientation(&self.raw);
        if (5..=8).contains(&o) { (fh as u32, fw as u32) } else { (fw as u32, fh as u32) }
    }

    /// `rect` (x, y, w, h) of the upright full-size picture: the picture and the rectangle it covers (clipped to it).
    pub fn region(&self, rect: (u32, u32, u32, u32)) -> Result<(ImageBuffer<Rgb<u16>, Vec<u16>>, (u32, u32, u32, u32)), String> {
        let raw = &self.raw;
        let lens = &self.lens;
        let settings = &self.settings;
        let orientation = settings.orientation(raw);
        let ((ox, oy), (aw, ah), frame) = crate::scene_develop::picture_frame(raw);
        let (fw, fh) = frame;
        let (uw, uh) = if (5..=8).contains(&orientation) { (fh, fw) } else { (fw, fh) };
        let (x, y) = ((rect.0 as usize).min(uw), (rect.1 as usize).min(uh));
        let upright = (x, y, (rect.2 as usize).min(uw - x), (rect.3 as usize).min(uh - y));
        if upright.2 == 0 || upright.3 == 0 { return Err("The detail region is outside the picture.".into()); }
        let wanted = rect_before_orientation(upright, orientation, fw, fh);
        let look = settings.look();
        // What each step needs around the region: the local contrast's widest blur, then refine, then the lens geometry.
        let long = fw.max(fh);
        let local_margin = if settings.camera_look.is_some() { (long as f32 / 256.0 * 3.0).ceil() as usize + 32 } else { 0 };
        let looked = widened(wanted, local_margin, REGION_ALIGN, frame);
        let refined = widened(looked, REFINE_MARGIN, REGION_ALIGN, frame);
        let developed = widened(refined, geometry_reach(lens, frame, (ox, oy), (aw, ah)), 2, frame);
        let Some(mut picture) = crate::scene_develop::develop_region_unrefined(raw, &look, developed)? else {
            return Err("This sensor's detail view develops the whole picture.".into());
        };
        corrected_region(lens, &mut picture, (developed.0, developed.1), frame, (ox, oy), (aw, ah));
        let inside = |outer: (usize, usize, usize, usize), inner: (usize, usize, usize, usize)| (inner.0 - outer.0, inner.1 - outer.1, inner.2, inner.3);
        let mut picture = cut(&picture, inside(developed, refined));
        crate::scene_develop::refine_full_size(&mut picture, raw, &look, settings.noise.as_ref());
        let mut picture = cut(&picture, inside(refined, looked));
        if let Some(camera_look) = &settings.camera_look { camera_look.apply_region(&mut picture, (looked.0, looked.1), frame); }
        let picture = cut(&picture, inside(looked, wanted));
        let got = rect_after_orientation(wanted, orientation, fw, fh);
        Ok((apply_orientation(picture, orientation), (got.0 as u32, got.1 as u32, got.2 as u32, got.3 as u32)))
    }
}

/// Apply the file's distortion correction to the developed picture (before orientation). `half`: the half-size develop.
pub fn correct_geometry(lens: &crate::lens_correction::LensCorrection, raw: &rawler::RawImage, display: &mut ImageBuffer<Rgb<u16>, Vec<u16>>, half: bool) {
    if let Some(profile) = &lens.profile {
        crate::stage_timing::time(" ·profile", || crate::lens_correction::apply_profile(profile, display));
    }
    if let Some(lf) = &lens.lensfun {
        crate::stage_timing::time(" ·lensfun", || crate::lens_correction::apply_lensfun(lf, display));
    }
    let Some(warp) = &lens.warp else { return };
    let ((x, y), (w, h), _) = crate::scene_develop::picture_frame(raw);
    crate::stage_timing::time(" ·warp", || crate::lens_correction::apply_warp(warp, display, (x as f64, y as f64), if half { 2.0 } else { 1.0 }, (w as f64, h as f64)));
}

/// The text the app looks for (`src/core/asShotWhite.ts`). Kept short and versioned so it can change safely.
pub const AS_SHOT_PREFIX: &str = "InFlight-AsShotWhite/1 ";

/// Put the camera's as-shot white (an estimate, see `scene_develop::as_shot_white`) in a JPEG comment right after the
/// start-of-image marker, so the desktop app and the WebAssembly build hand it to the editor with no new interface.
/// Comments never change the pixels.
pub fn with_as_shot_comment(jpeg: Vec<u8>, kelvin: f32, duv: f32) -> Vec<u8> {
    with_comment(jpeg, &format!("{AS_SHOT_PREFIX}K={:.0} Duv={:.4}", kelvin, duv))
}

/// The camera's as-shot white (kelvin, Duv) of a RAW file, for the editor's Kelvin control, without developing it:
/// rawler reads the white-balance coefficients and colour matrix from the metadata only (no sensor data is decoded).
/// Nikon High Efficiency NEFs, which rawler cannot open, go through the sensor decode instead (slower, same answer as
/// the develop). The same estimate as `scene_develop::as_shot_white`, so it matches the comment `develop_jpeg` writes;
/// None when the file gives none (see there), which keeps the relative Temperature control.
pub fn as_shot_white_of(bytes: &[u8]) -> Option<(f32, f32)> {
    use rawler::decoders::RawDecodeParams;
    use rawler::rawsource::RawSource;
    let source = RawSource::new_from_slice(bytes);
    let params = RawDecodeParams { image_index: 0 };
    let quick = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rawler::get_decoder(&source).ok()?.raw_image(&source, &params, true).ok()
    }))
    .ok()
    .flatten();
    if let Some(raw) = quick {
        return crate::scene_develop::as_shot_white(&raw);
    }
    if crate::nikon_he::high_efficiency_mode(bytes).is_some() {
        let (raw, _) = crate::nikon_he::decode_sensor(bytes).ok()?;
        return crate::scene_develop::as_shot_white(&raw);
    }
    None
}

/// A JPEG comment right after the start-of-image marker. Comments never change the pixels.
pub fn with_comment(jpeg: Vec<u8>, text: &str) -> Vec<u8> {
    if jpeg.len() < 2 || jpeg[0] != 0xFF || jpeg[1] != 0xD8 || text.len() > 65000 {
        return jpeg;
    }
    let length = (text.len() + 2) as u16;
    let mut out = Vec::with_capacity(jpeg.len() + text.len() + 4);
    out.extend_from_slice(&jpeg[..2]);
    out.extend_from_slice(&[0xFF, 0xFE]);
    out.extend_from_slice(&length.to_be_bytes());
    out.extend_from_slice(text.as_bytes());
    out.extend_from_slice(&jpeg[2..]);
    out
}

#[cfg(test)]
mod tests {
    use super::develop_jpeg as develop;

    #[test]
    fn a_white_far_from_any_real_light_gets_no_temperature() {
        // The synthetic Z 8 DNG's white-balance coefficients are made up: its white lies about 0.09 Duv off the
        // Planckian locus, where a colour temperature means nothing. It must develop with no as-shot comment.
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/synthetic-z8.dng");
        let jpeg = develop(&std::fs::read(path).unwrap()).unwrap();
        assert!(!String::from_utf8_lossy(&jpeg[..200]).contains("InFlight-AsShotWhite"));
        assert!(image::load_from_memory(&jpeg).is_ok());
    }

    #[test]
    fn as_shot_comment_is_added_after_start_of_image_and_leaves_the_picture_alone() {
        let picture = image::RgbImage::from_pixel(8, 8, image::Rgb([120, 90, 60]));
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 95).encode_image(&picture).unwrap();
        let tagged = super::with_as_shot_comment(jpeg.clone(), 5480.4, 0.00213);
        assert_eq!(&tagged[..4], &[0xFF, 0xD8, 0xFF, 0xFE]);
        let text = "InFlight-AsShotWhite/1 K=5480 Duv=0.0021";
        assert_eq!(u16::from_be_bytes([tagged[4], tagged[5]]) as usize, text.len() + 2);
        assert_eq!(&tagged[6..6 + text.len()], text.as_bytes());
        let a = image::load_from_memory(&jpeg).unwrap().to_rgb8();
        let b = image::load_from_memory(&tagged).unwrap().to_rgb8();
        assert_eq!(a.as_raw(), b.as_raw());
        assert_eq!(super::with_as_shot_comment(vec![1, 2, 3], 5000.0, 0.0), vec![1, 2, 3], "not a JPEG: untouched");
    }

    #[test]
    fn the_as_shot_white_read_from_metadata_matches_the_develops_own() {
        // Not a RAW: nothing, never a made-up number.
        assert_eq!(super::as_shot_white_of(&[0u8; 4096]), None);
        assert_eq!(super::as_shot_white_of(&[]), None);
        // The synthetic Z 8 DNG's white is far off the Planckian locus: no temperature from either route.
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/synthetic-z8.dng");
        let bytes = std::fs::read(path).unwrap();
        let (raw, _) = crate::nikon_he::decode_sensor(&bytes).unwrap();
        assert_eq!(super::as_shot_white_of(&bytes), crate::scene_develop::as_shot_white(&raw));
        // Real files (raw-samples/ or KESTREL_RAW_SAMPLES): the quick read gives exactly the full decode's estimate.
        let folder = std::env::var_os("KESTREL_RAW_SAMPLES").map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../raw-samples"));
        let Ok(entries) = std::fs::read_dir(&folder) else { eprintln!("skipped real files: no RAW samples"); return };
        let mut checked = 0;
        for path in entries.filter_map(|e| e.ok()).map(|e| e.path()) {
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let Ok((raw, _)) = crate::nikon_he::decode_sensor(&bytes) else { continue };
            assert_eq!(super::as_shot_white_of(&bytes), crate::scene_develop::as_shot_white(&raw), "{}", path.display());
            checked += 1;
        }
        eprintln!("{checked} real files: the quick as-shot white matches the full decode");
    }

    /// Real camera files are not kept in the repository. Point KESTREL_RAW_SAMPLES at a folder holding some to run these.
    fn samples() -> Option<std::path::PathBuf> {
        std::env::var_os("KESTREL_RAW_SAMPLES").map(Into::into).filter(|path: &std::path::PathBuf| path.is_dir())
    }

    #[test]
    fn real_files_develop_at_full_size_with_real_picture_content() {
        let Some(dir) = samples() else { eprintln!("skipped: KESTREL_RAW_SAMPLES not set"); return };
        let expected = [("nikon-d7200.nef", 6000, 4000), ("canon-5d2-sraw.cr2", 3861, 2574), ("sony-a7rv.arw", 6240, 4160),
            // This Nikon D3 portrait shot says "normal" orientation in its own flags, but its camera JPEG is upright, so the
            // develop turns to match the JPEG (`upright_orientation`) and comes out portrait.
            ("portrait-d3.nef", 2832, 4256)];
        for (name, width, height) in expected {
            let path = dir.join(name);
            if !path.exists() { eprintln!("skipped {name}: not found"); continue; }
            let jpeg = develop(&std::fs::read(&path).unwrap()).unwrap_or_else(|error| panic!("{name}: {error}"));
            let image = image::load_from_memory_with_format(&jpeg, image::ImageFormat::Jpeg).unwrap().to_rgb8();
            assert_eq!((image.width(), image.height()), (width, height), "{name} size");
            let mean = image.pixels().step_by(997).map(|p| (p[0] as u32 + p[1] as u32 + p[2] as u32) / 3).sum::<u32>() as f64 / (image.pixels().len() as f64 / 997.0);
            assert!(mean > 10.0 && mean < 245.0, "{name}: picture is blank or blown out (mean {mean})");
            let spread = image.pixels().step_by(997).map(|p| p[1] as i32).max().unwrap() - image.pixels().step_by(997).map(|p| p[1] as i32).min().unwrap();
            assert!(spread > 60, "{name}: picture has no contrast (spread {spread})");
        }
    }

    #[test]
    fn the_16_bit_develop_is_the_jpeg_before_it_lost_precision() {
        // Synthetic 96 x 64 Bayer DNG, orientation 6: no camera data.
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/synthetic-z8.dng");
        let bytes = std::fs::read(path).unwrap();
        let rgb16 = super::develop_rgb16(&bytes).unwrap();
        assert_eq!((rgb16.width(), rgb16.height()), (64, 96), "turned the way the camera was held");
        let jpeg = image::load_from_memory_with_format(&develop(&bytes).unwrap(), image::ImageFormat::Jpeg).unwrap().to_rgb8();
        assert_eq!((jpeg.width(), jpeg.height()), (64, 96));
        let mean_gap = rgb16.pixels().zip(jpeg.pixels())
            .map(|(a, b)| (0..3).map(|c| (a[c] as f64 / 257.0 - b[c] as f64).abs()).sum::<f64>() / 3.0)
            .sum::<f64>() / (64.0 * 96.0);
        assert!(mean_gap < 3.0, "same picture, only finer: mean gap {mean_gap} levels");
        let bytes16 = super::rgb16_bytes(&rgb16);
        assert_eq!(bytes16.len(), 8 + 64 * 96 * 6);
        assert_eq!(&bytes16[..8], &[64, 0, 0, 0, 96, 0, 0, 0]);
        assert_eq!(u16::from_le_bytes([bytes16[8], bytes16[9]]), rgb16.as_raw()[0]);
    }

    #[test]
    fn the_files_own_orientation_wins_and_the_camera_jpeg_only_fills_a_missing_one() {
        // The file says how the camera was held: always that, whatever the JPEG looks like.
        for file in 2u16..=8 { for turn in [None, Some(0), Some(1), Some(2), Some(3)] { assert_eq!(super::upright_orientation(file, turn), file); } }
        // "Normal" or nothing: the camera JPEG's clear turn, else unturned.
        for file in [0u16, 1] {
            assert_eq!(super::upright_orientation(file, None), 1);
            assert_eq!(super::upright_orientation(file, Some(0)), 1);
            assert_eq!(super::upright_orientation(file, Some(1)), 8, "JPEG is the develop turned a quarter anticlockwise");
            assert_eq!(super::upright_orientation(file, Some(2)), 3);
            assert_eq!(super::upright_orientation(file, Some(3)), 6, "JPEG is the develop turned a quarter clockwise");
        }
        assert_eq!(super::upright_orientation(9, Some(3)), 6, "an invalid flag counts as none");
    }

    /// The synthetic flagless portrait (`examples/make_flagless_portrait.rs`): Orientation says "normal", the sensor
    /// data is landscape and the camera's JPEG is upright portrait. Every develop the app uses must come out portrait,
    /// the same way up as the JPEG, so the grid, Edit, the detail view and the export agree.
    #[test]
    fn a_flagless_portrait_develops_the_way_up_its_camera_jpeg_shows() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/synthetic-portrait-flagless.dng");
        let bytes = std::fs::read(path).unwrap();
        let (raw, _) = crate::nikon_he::decode_sensor(&bytes).unwrap();
        assert_eq!(raw.orientation.to_u16(), 1, "the file's own flag says normal");
        let preview = crate::camera_look::embedded_preview(&bytes).expect("the fixture carries a camera JPEG");
        assert_eq!(preview.dimensions(), (320, 480), "the camera JPEG is upright portrait");

        let full = super::develop_rgb16(&bytes).unwrap();
        assert_eq!(full.dimensions(), (320, 480), "the full develop is portrait");
        let (half, size) = super::develop_rgb16_half_sized(&bytes).unwrap();
        assert_eq!(size, (320, 480), "the half develop says the full develop's (portrait) size");
        assert_eq!(half.dimensions(), (160, 240));
        let jpeg = image::load_from_memory(&develop(&bytes).unwrap()).unwrap().to_rgb8();
        assert_eq!(jpeg.dimensions(), (320, 480), "the JPEG develop (desktop preview) is portrait");
        let screen = image::load_from_memory(&super::develop_jpeg_screen(&bytes).unwrap()).unwrap().to_rgb8();
        assert_eq!(screen.dimensions(), (160, 240), "the screen develop is portrait");
        let (recovered, _) = super::develop_rgb16_recovery(&bytes, -1.0, false).unwrap();
        assert_eq!(recovered.dimensions(), (320, 480), "the recovery develop is portrait");

        // The right way up, not upside down: the dark bird is high on the left, the green ground along the bottom.
        let luma = |x: u32, y: u32| { let p = full.get_pixel(x, y).0; (p[0] as f32 * 0.3 + p[1] as f32 * 0.59 + p[2] as f32 * 0.11) / 257.0 };
        let (bird, sky_right) = (luma(96, 106), luma(224, 106));
        assert!(bird < sky_right * 0.5, "the bird is high on the left (bird {bird:.0}, sky {sky_right:.0})");
        let ground = full.get_pixel(160, 460).0;
        assert!(ground[1] > ground[2], "green ground along the bottom: {ground:?}");

        // The detail view's region develop and its settings carry the same turn.
        let (_, _, settings) = super::develop_rgb16_half_settled(&bytes).unwrap();
        let settings = settings.expect("a Bayer sensor has settings");
        assert_eq!(settings.preview_turn, Some(3), "the JPEG is the develop turned a quarter clockwise");
        let kept = super::FrameSettings::from_bytes(&settings.to_bytes()).expect("settings round trip");
        assert_eq!(kept.preview_turn, Some(3));
        let region = super::RegionDevelop::open(&bytes, kept).unwrap();
        assert_eq!(region.size(), (320, 480), "the detail view's upright size");
        let (piece, got) = region.region((0, 0, 160, 240)).unwrap();
        assert_eq!(got, (0, 0, 160, 240));
        assert_eq!(piece.dimensions(), (160, 240));
    }

    #[test]
    fn settings_saved_before_the_turn_was_kept_still_read() {
        let settings = super::FrameSettings { for_camera_look: true, camera_look: None, noise: None, preview_turn: Some(1), look_from_full: true };
        let bytes = settings.to_bytes();
        assert_eq!(&bytes[..4], b"KFS4");
        assert!(super::FrameSettings::from_bytes(&bytes).unwrap().look_from_full, "the fit's source is kept");
        // KFS3 (before the fit's source was recorded): read as fitted on the half-size develop.
        let mut v3 = b"KFS3".to_vec();
        v3.extend_from_slice(&bytes[4..6]);
        v3.extend_from_slice(&bytes[7..]);
        assert!(!super::FrameSettings::from_bytes(&v3).expect("KFS3 still reads").look_from_full);
        assert_eq!(super::FrameSettings::from_bytes(&bytes).unwrap().preview_turn, Some(1));
        // The same settings as an older build wrote them (no turn byte): read, with the file's own orientation.
        let mut old = b"KFS2".to_vec();
        old.extend_from_slice(&bytes[4..5]);
        old.extend_from_slice(&bytes[7..]);
        let read = super::FrameSettings::from_bytes(&old).expect("KFS2 still reads");
        assert!(read.for_camera_look);
        assert_eq!(read.preview_turn, None);
        let none = super::FrameSettings { preview_turn: None, ..settings };
        assert_eq!(super::FrameSettings::from_bytes(&none.to_bytes()).unwrap().preview_turn, None);
        let mut bad = bytes.clone();
        bad[5] = 7;
        assert!(super::FrameSettings::from_bytes(&bad).is_none(), "an unknown turn is refused, not guessed");
    }

    #[test]
    fn the_half_develop_says_the_full_develops_size() {
        // Synthetic 96 x 64 Bayer DNG, orientation 6: the full develop is 64 x 96 (turned); the half one half of that.
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/synthetic-z8.dng");
        let bytes = std::fs::read(path).unwrap();
        let full = super::develop_rgb16(&bytes).unwrap();
        let (half, size) = super::develop_rgb16_half_sized(&bytes).unwrap();
        assert_eq!(size, full.dimensions(), "the full develop's size, turned as the camera was held");
        assert_eq!(half.dimensions(), (full.width() / 2, full.height() / 2));
        assert!(super::develop_rgb16_half_sized(&[0u8; 4096]).is_err());
    }

    /// Real files (the CC0 samples in raw-samples/, or KESTREL_RAW_SAMPLES): the size the half develop gives is exactly
    /// the full develop's, for sensors the half path covers and for those it doesn't (full size both ways).
    #[test]
    fn the_half_develop_says_the_full_develops_size_on_real_files() {
        let folder = std::env::var_os("KESTREL_RAW_SAMPLES").map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../raw-samples"));
        let Ok(entries) = std::fs::read_dir(&folder) else { eprintln!("skipped: no RAW samples"); return };
        let mut checked = 0;
        for path in entries.filter_map(|e| e.ok()).map(|e| e.path()) {
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let (Ok(full), Ok((_, size))) = (super::develop_rgb16(&bytes), super::develop_rgb16_half_sized(&bytes)) else { continue };
            assert_eq!(size, full.dimensions(), "{}", path.display());
            checked += 1;
        }
        eprintln!("{checked} real files: the half develop's full size matches the full develop");
    }

    /// Real files: the half-size recovery made from the kept default develop and its frame settings (one develop) is
    /// the recovery develop (two), bit for bit. A file without a usable camera look still gets the full recovery develop.
    #[test]
    fn recovery_from_the_kept_default_is_the_recovery_develop() {
        let folder = std::env::var_os("KESTREL_RAW_SAMPLES").map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../raw-samples"));
        let Ok(entries) = std::fs::read_dir(&folder) else { eprintln!("skipped: no RAW samples"); return };
        let mut checked = 0;
        for path in entries.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.is_file()) {
            let Ok(bytes) = std::fs::read(&path) else { continue };
            let Ok((default, _, settings)) = super::develop_rgb16_half_settled(&bytes) else { continue };
            let ev = crate::recovery_offset_of(&bytes).unwrap().min(-0.5);
            let (expected, expected_size) = super::develop_rgb16_recovery(&bytes, ev, true).unwrap();
            let kept = settings.map(|s| s.to_bytes()).unwrap_or_default();
            let (got, got_size) = super::develop_rgb16_recovery_from(&bytes, ev, default, &kept).unwrap();
            assert_eq!(got_size, expected_size, "{}", path.display());
            assert!(got.as_raw() == expected.as_raw(), "{}: the recovery from the kept default differs", path.display());
            checked += 1;
        }
        eprintln!("{checked} real files: recovery from the kept default = recovery develop");
    }

    #[test]
    fn recovery_of_an_unclipped_raw_keeps_both_16_bit_sizes_exact() {
        let bytes = include_bytes!("../../../tests/fixtures/synthetic-z8.dng");
        for half in [true, false] {
            let (default, full) = super::develop_rgb16_sized(bytes, half).unwrap();
            assert!(!crate::highlight_fill::needs_recovery(&default));
            let (recovered, reported_size) = super::develop_rgb16_recovery(bytes, -1.0, half).unwrap();
            assert_eq!(reported_size, full);
            assert!(recovered.as_raw() == default.as_raw(), "half={half}");
        }
    }

    #[test]
    fn every_exif_orientation_turns_the_picture_the_right_way() {
        // A 3 x 2 picture: top row 1 2 3, bottom row 4 5 6 (red channel carries the number).
        let picture = || image::RgbImage::from_fn(3, 2, |x, y| image::Rgb([(y * 3 + x + 1) as u8, 0, 0]));
        let layout = |image: &image::RgbImage| -> Vec<Vec<u8>> { (0..image.height()).map(|y| (0..image.width()).map(|x| image.get_pixel(x, y)[0]).collect()).collect() };
        let expect = [
            (1, vec![vec![1, 2, 3], vec![4, 5, 6]]),
            (2, vec![vec![3, 2, 1], vec![6, 5, 4]]),
            (3, vec![vec![6, 5, 4], vec![3, 2, 1]]),
            (4, vec![vec![4, 5, 6], vec![1, 2, 3]]),
            (5, vec![vec![1, 4], vec![2, 5], vec![3, 6]]),
            (6, vec![vec![4, 1], vec![5, 2], vec![6, 3]]),
            (7, vec![vec![6, 3], vec![5, 2], vec![4, 1]]),
            (8, vec![vec![3, 6], vec![2, 5], vec![1, 4]]),
        ];
        for (orientation, wanted) in expect {
            assert_eq!(layout(&super::apply_orientation(picture(), orientation)), wanted, "orientation {orientation}");
        }
        assert_eq!(layout(&super::apply_orientation(picture(), 0)), layout(&picture()), "unknown leaves it alone");
    }

    #[test]
    fn the_tiled_turn_gives_exactly_the_image_crates_pixels() {
        use image::{imageops, ImageBuffer, Rgb};
        // Odd sizes that are not multiples of the tile, in 8 and 16 bits.
        for (w, h) in [(1, 1), (7, 3), (130, 67), (200, 129)] {
            let eight = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x * 7 + y) as u8, (y * 13) as u8, (x ^ y) as u8]));
            let sixteen = ImageBuffer::<Rgb<u16>, Vec<u16>>::from_fn(w, h, |x, y| Rgb([(x * 977 + y) as u16, (y * 131) as u16, (x * y) as u16]));
            let reference8 = |o: u16| match o { 2 => imageops::flip_horizontal(&eight), 3 => imageops::rotate180(&eight), 4 => imageops::flip_vertical(&eight),
                5 => imageops::flip_horizontal(&imageops::rotate90(&eight)), 6 => imageops::rotate90(&eight),
                7 => imageops::flip_horizontal(&imageops::rotate270(&eight)), _ => imageops::rotate270(&eight) };
            let reference16 = |o: u16| match o { 2 => imageops::flip_horizontal(&sixteen), 3 => imageops::rotate180(&sixteen), 4 => imageops::flip_vertical(&sixteen),
                5 => imageops::flip_horizontal(&imageops::rotate90(&sixteen)), 6 => imageops::rotate90(&sixteen),
                7 => imageops::flip_horizontal(&imageops::rotate270(&sixteen)), _ => imageops::rotate270(&sixteen) };
            for o in 2..=8u16 {
                assert_eq!(super::apply_orientation(eight.clone(), o), reference8(o), "8-bit {w}x{h} orientation {o}");
                assert_eq!(super::apply_orientation(sixteen.clone(), o), reference16(o), "16-bit {w}x{h} orientation {o}");
            }
        }
    }

    #[test]
    fn nikon_high_efficiency_is_explained_in_plain_words() {
        let message = super::explain("Failed to decode image, possibly corrupt image: NEF compression Some(HighEfficencyStar) is not supported");
        assert!(message.contains("High Efficiency") && !message.contains("Some("), "{message}");
        assert!(message.contains("can’t develop"), "{message}");
        assert!(!message.contains("a Mac can") && !message.contains("varies by computer"), "{message}");
        // Decoder versions may use the corrected English spelling instead of rawler’s historical typo.
        for variant in ["HighEfficiency", "HighEfficiencyStar", "HighEfficency", "HighEfficencyStar"] {
            let explained = super::explain(&format!("NEF compression Some({variant}) is not supported"));
            assert!(explained.contains("High Efficiency") && !explained.contains("Some("), "{variant}: {explained}");
        }
        assert!(super::explain("something else").contains("could not be read"));
    }

    #[test]
    fn junk_is_refused_with_a_plain_message() {
        let error = develop(&[0u8; 4096]).unwrap_err();
        assert!(error.contains("RAW file"), "{error}");
        assert!(develop(&[]).is_err());
    }
}

#[cfg(test)]
mod region_tests {
    use super::*;

    #[test]
    fn a_rectangle_of_the_upright_picture_is_the_same_rectangle_before_orientation() {
        let (w, h) = (7usize, 5usize);
        let before = ImageBuffer::from_fn(w as u32, h as u32, |x, y| Rgb([(y * 7 + x) as u16, 0, 0]));
        for orientation in 1u16..=8 {
            let upright = apply_orientation(before.clone(), orientation);
            let (uw, uh) = (upright.width() as usize, upright.height() as usize);
            for rect in [(0, 0, 2, 3), (1, 2, 3, 2), (uw - 2, uh - 1, 2, 1)] {
                let b = rect_before_orientation(rect, orientation, w, h);
                assert_eq!(rect_after_orientation(b, orientation, w, h), rect, "round trip, orientation {orientation}");
                let turned = apply_orientation(cut(&before, b), orientation);
                assert_eq!(turned, cut(&upright, rect), "orientation {orientation}, rect {rect:?}");
            }
        }
    }

    fn differences(a: &ImageBuffer<Rgb<u16>, Vec<u16>>, b: &ImageBuffer<Rgb<u16>, Vec<u16>>) -> (f32, f32, f32) {
        let mut d: Vec<f32> = a.as_raw().iter().zip(b.as_raw()).map(|(x, y)| (*x as f32 - *y as f32).abs() / 257.0).collect();
        let mean = d.iter().sum::<f32>() / d.len() as f32;
        d.sort_by(|x, y| x.partial_cmp(y).unwrap());
        (mean, d[d.len() * 999 / 1000], *d.last().unwrap())
    }

    /// Real CC0 frames (`node scripts/fetch-raw-samples.mjs --raw-gate`, or KESTREL_RAW_SAMPLES): a region develop against
    /// the same rectangle of the full develop. Skipped when no samples are here.
    ///
    /// Given the whole frame's own settings (the look fitted on the full develop, the noise read on the whole picture),
    /// a region is the full develop's pixels exactly. With the settings the app uses (from the half-size develop: its
    /// look, and noise read on patches), the differences are printed and held within bounds measured on these frames.
    #[test]
    fn region_matches_the_full_develop() {
        let folder = std::env::var_os("KESTREL_RAW_SAMPLES").map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../raw-samples"));
        let Ok(entries) = std::fs::read_dir(&folder) else { return };
        let mut files: Vec<_> = entries.filter_map(|e| e.ok()).map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("nef"))).collect();
        files.sort();
        for path in files {
            let bytes = std::fs::read(&path).unwrap();
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            let full = develop_rgb16(&bytes).unwrap();
            let (_, full_size, half_settings) = develop_rgb16_half_settled(&bytes).unwrap();
            assert_eq!(full_size, full.dimensions(), "the half develop says the full size");
            let half_settings = FrameSettings::from_bytes(&half_settings.expect("a Bayer sensor has settings").to_bytes()).expect("settings round trip");
            // The whole frame's own settings, as the full develop settles and reads them.
            let (mut raw, _d) = crate::nikon_he::decode_sensor(&bytes).unwrap();
            let lens = correct_sensor(&bytes, &mut raw);
            let (_, mut own) = develop_as_shot_settled(&bytes, &raw, &lens, false).unwrap().unwrap();
            let (mut whole, _) = crate::scene_develop::develop_unrefined(&raw, &own.look(), false, false).unwrap().unwrap();
            correct_geometry(&lens, &raw, &mut whole, false);
            own.noise = Some(crate::scene_develop::refine_noise_of(&whole, &raw, &own.look()));
            drop(whole);
            let (w, h) = full.dimensions();
            for rect in [(w / 2 - 700, h / 2 - 450, 1400, 900), (0, 0, 900, 600), (w - 1000, h - 700, 1000, 700), (1001, 777, 333, 257)] {
                let reference = image::imageops::crop_imm(&full, rect.0, rect.1, rect.2, rect.3).to_image();
                let (exact, got) = develop_rgb16_region(&bytes, rect, &own).unwrap();
                assert_eq!(got, rect);
                let (mean, _, max) = differences(&exact, &reference);
                // Exact but for a rare last-bit rounding (1 in 65,535: parallel sums in a different order).
                assert!(max <= 1.0 / 257.0 + 1e-6 && mean < 1e-4, "{name} {rect:?}: with the frame's own settings a region is the full develop (mean {mean}, max {max} levels)");
                let started = std::time::Instant::now();
                let (region, _) = develop_rgb16_region(&bytes, rect, &half_settings).unwrap();
                let took = started.elapsed();
                let (mean, p999, max) = differences(&region, &reference);
                eprintln!("[region] {name} {rect:?}: exact with own settings; with the app's: mean {mean:.3} p99.9 {p999:.2} max {max:.1} (8-bit levels), {took:?}");
                // The look is refitted on the whole frame when a region develop opens (`FrameSettings::look_from_full`),
                // so what is left is the noise read on patches. Measured on the CC0 Z 8 and Z5 II frames: means 0 to 0.55
                // levels in 255 (before: 0.5 to 1.9 on the Z 8, from the shading fitted on the half-size develop), the
                // 99.9th percentile 0.01 to 5 (before: up to 6.2).
                assert!(mean < 0.8, "{name} {rect:?}: mean difference {mean:.3} levels");
                assert!(p999 < 6.0, "{name} {rect:?}: 99.9th percentile {p999:.2} levels");
            }
        }
    }
}

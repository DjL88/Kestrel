//! The "As shot look": every RAW starts out looking like the camera's own JPEG.
//!
//! Almost every RAW file carries the JPEG the camera made from it (the picture shown on the camera's screen). It holds
//! the camera's picture style: its tone curve, contrast, white balance rendering and saturation. If the photo looked
//! good on the camera, it should look the same in InFlight from the first frame, and every edit starts from there.
//!
//! Kestrel's own develop (`scene_develop`) still does the work only a RAW develop can do: full resolution, highlight
//! rebuilding, the shoulder, colour noise and capture sharpening. This module then measures, on a small grid, how the
//! camera's JPEG differs from that develop and learns a correction that is applied to every pixel:
//!
//! 1. a smooth radial shading gain (1 + k1 r^2 + k2 r^4, in linear light), for the difference between Kestrel's and
//!    the camera's vignetting correction, then
//! 2. one smooth, rising tone curve per channel (contrast, black point, tone and white balance rendering), then
//! 3. a 3 x 3 colour mix that keeps neutrals neutral (saturation and the camera's hue shifts).
//!
//! The three are fitted jointly and robustly (Huber weights), so a local difference in one area doesn't bend them for
//! the whole picture. It is honest about what it is: a fit, not the camera's own processing. Local effects the camera
//! adds (Active D-Lighting, HDR tone mapping on phones) are only matched on average. Where the camera's JPEG is clipped
//! to white or black, that sample only says "at least this bright", so it is left out of the curve's bins; where the
//! camera starts clipping, the curve rises to just under white in a soft shoulder and keeps rising, so the highlight
//! detail the RAW holds is compressed, never thrown away.
//!
//! Two separate questions decide whether the look is used. "Is this the same picture?" is strict: the edges in the two
//! pictures must line up (a different photo, crop or the wrong way round fails it). "Did the fit help?" only asks that
//! it brought the two closer and ended within a sensible bound. When the file has no usable JPEG, or it is not the same
//! picture, nothing is applied and Kestrel's own look is kept.
//!
//! Pure: no files, no clock, no platform calls.

use image::{ImageBuffer, Rgb, RgbImage};
use rawler::decoders::RawDecodeParams;
use rawler::rawsource::RawSource;
use rayon::prelude::*;

/// The text the app can look for in the developed JPEG (`with_comment`). Versioned so it can change safely.
pub const AS_SHOT_LOOK_PREFIX: &str = "InFlight-AsShotLook/1 ";

/// Grid cells along the long edge used to compare the two pictures.
const GRID_LONG: usize = 128;
/// Sample points per grid cell along each axis.
const CELL_SAMPLES: usize = 6;
/// Quantile levels per channel for the tone curves (between 5% and 95%; the ends are sampled more finely).
const QUANTILES: usize = 24;
/// Bins per channel for the binned curves the tints come from (`fit_curve_binned`).
const BINS: usize = 40;
/// Share of the identity line mixed into each curve, so it always rises (no detail is crushed or clipped).
const MIN_SLOPE_MIX: f32 = 0.04;
/// The JPEG is accepted only if, after the fit, the two pictures agree to within this many 8-bit levels on average.
/// A different picture (or the right one the wrong way round) stays far above it, typically 35 to 50.
const MAX_FITTED_ERROR: f32 = 20.0;
/// Where the camera's JPEG starts clipping, the curve reaches this (just under white), then rises on to white.
const SHOULDER_TOP: f32 = 0.975;
/// From this display value (brightest channel) up to white, a darkening shading gain eases back to none
/// (`CameraLook::protect_highlights`).
const PROTECT_FROM: f32 = 0.78;
/// Where the camera's JPEG is clipped to white, the look must bring Kestrel's value at least this high (8-bit 245):
/// the clipped sample still says "at least this bright", so the fit is held to it from one side.
const CLIPPED_WHITE_FLOOR: f32 = SHOULDER_TOP - 3.5 / 255.0;
/// Where the camera's JPEG is clipped to black, at most this.
const CLIPPED_BLACK_CEILING: f32 = 6.0 / 255.0;
/// Pictures whose shapes differ by more than this are not the same frame.
const ASPECT_TOLERANCE: f32 = 0.035;

/// A fitted As shot look.
#[derive(Clone, Debug)]
pub struct CameraLook {
    /// Per channel: display value (16-bit) to curved value (0..1).
    curves: [Vec<f32>; 3],
    /// Applied after the curves, in display space. Each row sums to 1, so neutrals stay neutral.
    matrix: [[f32; 3]; 3],
    /// Radial shading applied before the curves: linear-light gain 1 + k1 r^2 + k2 r^4, r from the picture's centre
    /// as a fraction of the half diagonal. Takes up the difference between Kestrel's and the camera's vignetting
    /// correction (on the owner's robin, Kestrel was darker at the subject and brighter in the corners).
    gain: [f32; 2],
    /// Last, the camera's rendering of greys and of colourfulness by brightness (`ByBrightness`).
    by_brightness: ByBrightness,
    /// The camera's local contrast: boosts of three luminance bands, applied after everything else (`local_contrast`).
    local: [f32; 3],
    /// Mean difference from the camera's JPEG, in 8-bit levels, before and after the fit (on the comparison grid).
    pub before: f32,
    pub after: f32,
}

impl CameraLook {
    /// The text written into the developed JPEG so the app can say the camera's look is in use.
    pub fn comment(&self) -> String {
        format!("{AS_SHOT_LOOK_PREFIX}before={:.1} after={:.1}", self.before, self.after)
    }

    /// Apply the look to a developed picture in place (16-bit display-encoded sRGB).
    pub fn apply(&self, image: &mut ImageBuffer<Rgb<u16>, Vec<u16>>) {
        let frame = (image.width() as usize, image.height() as usize);
        self.apply_region(image, (0, 0), frame);
    }

    /// Apply the look to part of a picture: `image` is the region whose top-left sits at `at` in a `frame`-sized picture.
    /// The shading is centred on the whole frame and the local contrast works at the frame's long edge, so away from the
    /// region's edges (where the local contrast's blur reaches outside it) the result is the same pixels as `apply` on
    /// the whole frame, cut to the region. Region origins on a multiple of 64 keep its down-sampled blur in step.
    pub fn apply_region(&self, image: &mut ImageBuffer<Rgb<u16>, Vec<u16>>, at: (usize, usize), frame: (usize, usize)) {
        crate::stage_timing::time(" ·look pixels", || self.apply_pixels(image, at, frame));
        crate::stage_timing::time(" ·local contrast", || crate::local_contrast::apply_at_long(image, self.local, frame.0.max(frame.1)));
    }

    /// The look as bytes, for the page to keep and hand back to `from_bytes` (a region develop uses the look fitted on
    /// the half-size develop, so zooming in never changes the colours).
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(4 + 3 * (4 + self.curves[0].len() * 4) + 4 * (9 + 2 + BY_BRIGHTNESS_BINS * 4 + 3 + 2));
        out.extend_from_slice(b"KCL1");
        let mut f = |v: f32| out.extend_from_slice(&v.to_le_bytes());
        for curve in &self.curves { f(curve.len() as f32); for &v in curve { f(v); } }
        for row in self.matrix { for v in row { f(v); } }
        for v in self.gain { f(v); }
        for t in self.by_brightness.tint { for v in t { f(v); } }
        for v in self.by_brightness.saturation { f(v); }
        for v in self.local { f(v); }
        f(self.before);
        f(self.after);
        out
    }

    /// A look from `to_bytes`; None when the bytes are not one.
    pub fn from_bytes(bytes: &[u8]) -> Option<CameraLook> {
        let body = bytes.strip_prefix(b"KCL1")?;
        if body.len() % 4 != 0 { return None; }
        let mut values = body.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]));
        let mut next = || values.next();
        let mut curve = || -> Option<Vec<f32>> {
            let n = next()?;
            if !(1.0..=65536.0).contains(&n) { return None; }
            (0..n as usize).map(|_| next()).collect()
        };
        let curves = [curve()?, curve()?, curve()?];
        let mut next = || values.next();
        let mut matrix = [[0f32; 3]; 3];
        for row in &mut matrix { for v in row.iter_mut() { *v = next()?; } }
        let gain = [next()?, next()?];
        let mut tint = [[0f32; 3]; BY_BRIGHTNESS_BINS];
        for t in &mut tint { for v in t.iter_mut() { *v = next()?; } }
        let mut saturation = [0f32; BY_BRIGHTNESS_BINS];
        for v in &mut saturation { *v = next()?; }
        let local = [next()?, next()?, next()?];
        let (before, after) = (next()?, next()?);
        if next().is_some() { return None; }
        Some(CameraLook { curves, matrix, gain, by_brightness: ByBrightness { tint, saturation }, local, before, after })
    }

    /// Everything but the local contrast: each pixel on its own (the shading centred on the whole `frame`).
    fn apply_pixels(&self, image: &mut ImageBuffer<Rgb<u16>, Vec<u16>>, at: (usize, usize), frame: (usize, usize)) {
        let m = self.matrix;
        let identity = is_identity(&m);
        let curves = &self.curves;
        let w = image.width() as usize;
        let (fw, fh) = frame;
        if w == 0 {
            return;
        }
        let shaded = self.gain != [0.0, 0.0];
        // Display-space factor by squared radius, tabulated (r^2 runs 0..1 inside the frame).
        const STEPS: usize = 4096;
        let factors: Vec<f32> = (0..=STEPS).map(|i| Self::display_factor(gain_factor(self.gain, i as f32 / STEPS as f32))).collect();
        let half_diagonal2 = (fw * fw + fh * fh) as f32 / 4.0;
        image.as_mut().par_chunks_mut(w * 3).enumerate().for_each(|(y, row)| {
            let dy = (at.1 + y) as f32 + 0.5 - fh as f32 / 2.0;
            for (x, px) in row.chunks_exact_mut(3).enumerate() {
                let c = if shaded {
                    let dx = (at.0 + x) as f32 + 0.5 - fw as f32 / 2.0;
                    let f = factors[(((dx * dx + dy * dy) / half_diagonal2).min(1.0) * STEPS as f32 + 0.5) as usize];
                    let f = Self::protect_highlights(f, px[0].max(px[1]).max(px[2]) as f32 / 65535.0);
                    [0, 1, 2].map(|i| curves[i][((px[i] as f32 * f).min(65535.0) + 0.5) as usize])
                } else {
                    [curves[0][px[0] as usize], curves[1][px[1] as usize], curves[2][px[2] as usize]]
                };
                let out = if identity { c } else { mix(&m, c) };
                let out = self.by_brightness.apply(out);
                for (slot, v) in px.iter_mut().zip(out) {
                    *slot = (v.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16;
                }
            }
        });
    }

    /// A linear-light gain as a factor on display-encoded values (sRGB is close to a 2.2 power law; the fit and the
    /// application use the same factor, so the approximation can't make them disagree).
    fn display_factor(linear_gain: f32) -> f32 {
        linear_gain.powf(1.0 / 2.2)
    }

    /// A darkening display factor eased back to none for highlights. Kestrel's develop has already compressed its
    /// highlights into a shoulder, so a sky at 253 has none of the headroom the camera's had: darkening it there pulls
    /// it below the shoulder into grey, while the camera's own sky (clipped white) stays white. On the Z 8 sample a
    /// corner gain of 0.64 took the clipped corner sky from 253 to 210 levels and left a grey arc. From `PROTECT_FROM`
    /// (brightest channel) up to white the factor eases to 1. Still rising: v (f + (1 - f) s(v)) has a positive slope
    /// for f < 1. Brightening factors are left alone (easing those back could make the result fall).
    fn protect_highlights(f: f32, brightest: f32) -> f32 {
        if f >= 1.0 { return f; }
        let t = ((brightest - PROTECT_FROM) / (1.0 - PROTECT_FROM)).clamp(0.0, 1.0);
        f + (1.0 - f) * t * t * (3.0 - 2.0 * t)
    }

    /// Display values with the shading gain applied (before the curves).
    fn shade(v: [f32; 3], linear_gain: f32) -> [f32; 3] {
        let f = Self::protect_highlights(Self::display_factor(linear_gain), v[0].max(v[1]).max(v[2]));
        v.map(|x| (x * f).clamp(0.0, 1.0))
    }

    #[cfg(test)]
    fn map(&self, v: [f32; 3]) -> [f32; 3] {
        self.map_at(v, 0.0)
    }

    /// The look at squared radius `r2` from the centre (fraction of the half diagonal).
    fn map_at(&self, v: [f32; 3], r2: f32) -> [f32; 3] {
        let v = Self::shade(v, gain_factor(self.gain, r2));
        let c = [0, 1, 2].map(|i| self.curves[i][(v[i].clamp(0.0, 1.0) * 65535.0 + 0.5) as usize]);
        self.by_brightness.apply(mix(&self.matrix, c)).map(|x| x.clamp(0.0, 1.0))
    }

    /// The fitted local contrast boosts (finest, middle, coarse band), for reports. 0 = none.
    pub fn local_contrast(&self) -> [f32; 3] {
        self.local
    }

    /// The fitted shading gain at the corners (linear light), for reports. 1 = none.
    pub fn corner_gain(&self) -> f32 {
        gain_factor(self.gain, 1.0)
    }
}

/// The camera's own JPEG inside the RAW file (the largest preview), if there is one.
pub fn embedded_preview(bytes: &[u8]) -> Option<RgbImage> {
    let found = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let source = RawSource::new_from_slice(bytes);
        let decoder = rawler::get_decoder(&source).ok()?;
        decoder.preview_image(&source, &RawDecodeParams { image_index: 0 }).ok().flatten()
    }))
    .ok()
    .flatten()?;
    let mut preview = found.to_rgb8();
    // A postage-stamp thumbnail is too coarse to learn a look from.
    if preview.width().max(preview.height()) < 320 {
        return None;
    }
    if preview_is_adobe_rgb(bytes) {
        adobe_rgb_to_srgb(&mut preview);
    }
    Some(preview)
}

/// Whether the camera wrote its JPEGs in Adobe RGB. Kestrel's develop is sRGB, and an Adobe RGB JPEG read as sRGB looks
/// duller and shifted (the owner's Nikon Z 8 files are all Adobe RGB): the look then learned to desaturate. Read from
/// the RAW's own metadata, since the embedded JPEG usually carries none: Nikon's maker note colour space (tag 0x1e, 2 =
/// Adobe RGB), or an EXIF interoperability index "R03" (Adobe RGB; "R98" is sRGB) anywhere in the file.
pub fn preview_is_adobe_rgb(bytes: &[u8]) -> bool {
    nikon_colour_space(bytes) == Some(2) || interop_r03(bytes)
}

/// The colour space in a Nikon maker note (1 = sRGB, 2 = Adobe RGB), if the file has one.
fn nikon_colour_space(bytes: &[u8]) -> Option<u16> {
    let at = bytes.windows(7).position(|w| w == b"Nikon\0\x02")?;
    let t = at + 10;
    let le = match bytes.get(t..t + 2)? { b"II" => true, b"MM" => false, _ => return None };
    let u16_at = |o: usize| -> Option<u16> { let b = bytes.get(o..o + 2)?; Some(if le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) }) };
    let u32_at = |o: usize| -> Option<u32> { let b = bytes.get(o..o + 4)?; Some(if le { u32::from_le_bytes([b[0], b[1], b[2], b[3]]) } else { u32::from_be_bytes([b[0], b[1], b[2], b[3]]) }) };
    let ifd = t + u32_at(t + 4)? as usize;
    let n = u16_at(ifd)? as usize;
    (0..n.min(512)).find_map(|k| {
        let e = ifd + 2 + 12 * k;
        // Tag 0x001e, type SHORT, one value.
        (u16_at(e)? == 0x1e && u16_at(e + 2)? == 3).then(|| u16_at(e + 8)).flatten()
    })
}

/// An EXIF interoperability index entry "R03" (tag 1, ASCII, 4 bytes, value inline), in either byte order.
fn interop_r03(bytes: &[u8]) -> bool {
    const LE: [u8; 12] = [1, 0, 2, 0, 4, 0, 0, 0, b'R', b'0', b'3', 0];
    const BE: [u8; 12] = [0, 1, 0, 2, 0, 0, 0, 4, b'R', b'0', b'3', 0];
    bytes.windows(12).any(|w| w == LE || w == BE)
}

/// Adobe RGB (1998) values to sRGB in place: decoded with Adobe RGB's gamma (563/256), converted to sRGB's primaries
/// (both D65) and encoded as sRGB. Colours outside sRGB are clipped (the look then treats those channels as clipped).
pub fn adobe_rgb_to_srgb(image: &mut RgbImage) {
    let decode: Vec<f32> = (0..256).map(|v| (v as f32 / 255.0).powf(563.0 / 256.0)).collect();
    let encode = |v: f32| { let v = v.clamp(0.0, 1.0); (if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 } * 255.0).round() as u8 };
    image.as_mut().par_chunks_mut(3).for_each(|p| {
        let [r, g, b] = [decode[p[0] as usize], decode[p[1] as usize], decode[p[2] as usize]];
        p[0] = encode(1.398_355_7 * r - 0.398_355_7 * g);
        p[1] = encode(g);
        p[2] = encode(-0.042_938_3 * g + 1.042_938_3 * b);
    });
}

/// Fit the As shot look of `bytes` to the developed picture `developed` (before orientation) and apply it.
/// Returns the look used, or None when the file has no usable camera JPEG (the picture is then left as it was).
pub fn match_camera(bytes: &[u8], developed: &mut ImageBuffer<Rgb<u16>, Vec<u16>>) -> Option<CameraLook> {
    let preview = embedded_preview(bytes)?;
    let look = fit(developed, &preview)?;
    look.apply(developed);
    Some(look)
}

/// Learn the look that takes `developed` to `reference` (the camera's JPEG). The reference may be stored either way
/// round; each orientation that fits the shape is tried and the closest kept. None when they are not the same picture.
pub fn fit(developed: &ImageBuffer<Rgb<u16>, Vec<u16>>, reference: &RgbImage) -> Option<CameraLook> {
    fit_turned(developed, reference).map(|(look, _)| look)
}

/// How much closer the chosen turn of the camera's JPEG must fit than every other turn tried before `fit_turned` says
/// the JPEG is turned that way (the same margin as the app's older preview match, `src/core/orientMatch.ts`).
const CLEAR_TURN_MARGIN: f32 = 0.8;

/// `fit`, also saying how the camera's JPEG is turned against `developed` when that is clear: 0 (the same way round),
/// 1 (our picture turned a quarter anticlockwise), 2 (a half turn) or 3 (a quarter clockwise). The turn is None when
/// another turn fits nearly as well (a nearly symmetrical scene), so nobody turns a photo on a guess. Only turns that
/// fit the JPEG's shape are tried, so a landscape develop of a portrait JPEG is only ever tried at 1 or 3.
pub fn fit_turned(developed: &ImageBuffer<Rgb<u16>, Vec<u16>>, reference: &RgbImage) -> Option<(CameraLook, Option<u8>)> {
    let all = candidates(developed, reference)?;
    let best_index = all.iter().enumerate().filter(|(_, c)| c.accepted).min_by(|a, b| a.1.look.after.total_cmp(&b.1.look.after))?.0;
    let best_after = all[best_index].look.after;
    // A turn whose shapes don't line up with ours at all, or that left no usable samples, is no rival.
    let rival = |c: &Candidate| c.reason != REASON_NOT_SAME && c.look.after.is_finite();
    let clear = all.iter().enumerate().all(|(i, c)| i == best_index || !rival(c) || best_after < c.look.after * CLEAR_TURN_MARGIN);
    let best = all.into_iter().nth(best_index)?;
    let mut look = best.look;
    look.local = fit_local_contrast(&look, developed, reference, best.turn);
    Some((look, clear.then_some(best.turn)))
}

/// The camera's local contrast over ours once the rest of the look is applied (`local_contrast::fit`), with the
/// reference turned into our picture's frame.
fn fit_local_contrast(look: &CameraLook, developed: &ImageBuffer<Rgb<u16>, Vec<u16>>, reference: &RgbImage, turn: u8) -> [f32; 3] {
    let (w, h) = (developed.width() as usize, developed.height() as usize);
    let (rw, rh) = (reference.width() as usize, reference.height() as usize);
    let (tw, th) = if turn % 2 == 1 { (rh, rw) } else { (rw, rh) };
    let (mw, mh) = crate::local_contrast::measure_size(tw, th);
    // Ours averaged down to the measuring size first, then the look applied (a tone curve on averages, not an average of
    // curved pixels: the same to well within a percent for bands of two pixels and more there).
    let raw = developed.as_raw();
    let channels: [Vec<f32>; 3] = crate::local_contrast::area_average_rgb(raw, w, h, mw, mh);
    let mut small: ImageBuffer<Rgb<u16>, Vec<u16>> = ImageBuffer::from_fn(mw as u32, mh as u32, |x, y| {
        let i = y as usize * mw + x as usize;
        Rgb([0, 1, 2].map(|c| channels[c][i].round().clamp(0.0, 65535.0) as u16))
    });
    { let frame = (small.width() as usize, small.height() as usize); look.apply_pixels(&mut small, (0, 0), frame); }
    let ours: Vec<f32> = small.as_raw().par_chunks(3).map(|p| crate::local_contrast::luma([p[0], p[1], p[2]].map(|v| v as f32 / 65535.0))).collect();
    let theirs = crate::local_contrast::area_average(|x, y| {
        let (sx, sy) = match turn { 0 => (x, y), 1 => (y, rh - 1 - x), 2 => (rw - 1 - x, rh - 1 - y), _ => (rw - 1 - y, x) };
        crate::local_contrast::luma(reference.get_pixel(sx as u32, sy as u32).0.map(|v| v as f32 / 255.0))
    }, tw, th, mw, mh);
    crate::local_contrast::fit(&ours, &theirs, mw, mh)
}

/// How a fit went, for measurement and diagnosis (`examples/camera_match_report.rs`): the closest fit over the turns
/// tried, whether or not it would be used, and why not.
#[derive(Clone, Debug)]
pub struct FitReport {
    /// Mean difference from the camera's JPEG (8-bit levels, on the comparison grid) before and after the fit.
    pub before: f32,
    pub after: f32,
    /// Whether `fit` would use it.
    pub accepted: bool,
    /// Plain words: why it was not used, or "accepted".
    pub reason: &'static str,
    /// The "same picture?" measures: edge agreement (`shape_similarity`) and brightness rank correlation.
    pub similarity: [f32; 2],
    /// The fitted shading gain at the corners and at 70% of the way there (linear light; 1 = none).
    pub corner_gain: f32,
    pub mid_gain: f32,
}

/// The fit `fit` would make, reported even when it is refused. None when no comparison is possible at all.
pub fn diagnose(developed: &ImageBuffer<Rgb<u16>, Vec<u16>>, reference: &RgbImage) -> Option<FitReport> {
    let all = candidates(developed, reference)?;
    let best = all.iter().filter(|c| c.accepted).min_by(|a, b| a.look.after.total_cmp(&b.look.after))
        .or_else(|| all.iter().min_by(|a, b| a.look.after.total_cmp(&b.look.after)))?;
    Some(FitReport { before: best.look.before, after: best.look.after, accepted: best.accepted, reason: best.reason, similarity: best.similarity, corner_gain: best.look.corner_gain(), mid_gain: gain_factor(best.look.gain, 0.49) })
}

/// Why a turn of the camera's JPEG was refused when its shapes don't line up with ours.
const REASON_NOT_SAME: &str = "not the same picture (shapes don't line up)";

struct Candidate { look: CameraLook, accepted: bool, reason: &'static str, similarity: [f32; 2], turn: u8 }

/// One fit per turn of the reference that fits the shape. None when the shapes cannot be the same picture.
fn candidates(developed: &ImageBuffer<Rgb<u16>, Vec<u16>>, reference: &RgbImage) -> Option<Vec<Candidate>> {
    let (w, h) = (developed.width() as usize, developed.height() as usize);
    let (rw, rh) = (reference.width() as usize, reference.height() as usize);
    if w < 16 || h < 16 || rw < 16 || rh < 16 {
        return None;
    }
    let (gw, gh) = grid_size(w, h);
    let ours = grid(gw, gh, w, h, |x, y| {
        let p = developed.get_pixel(x as u32, y as u32).0;
        [p[0] as f32 / 65535.0, p[1] as f32 / 65535.0, p[2] as f32 / 65535.0]
    });
    let aspect = w as f32 / h as f32;
    let same = ((rw as f32 / rh as f32) / aspect - 1.0).abs() < ASPECT_TOLERANCE;
    let swapped = ((rh as f32 / rw as f32) / aspect - 1.0).abs() < ASPECT_TOLERANCE;
    // Turns of the reference to try: 0 and 180 degrees when the shapes agree, 90 either way when they are swapped.
    let turns: &[u8] = match (same, swapped) {
        (true, true) => &[0, 1, 2, 3],
        (true, false) => &[0, 2],
        (false, true) => &[1, 3],
        _ => return None,
    };
    let reference_px = |x: usize, y: usize| {
        let p = reference.get_pixel(x as u32, y as u32).0;
        [p[0] as f32 / 255.0, p[1] as f32 / 255.0, p[2] as f32 / 255.0]
    };
    Some(turns
        .iter()
        .filter_map(|&turn| {
            // Sample the reference in our picture's frame: (x, y) on our grid, mapped through the turn.
            let (sw, sh) = if turn % 2 == 1 { (rh, rw) } else { (rw, rh) };
            let theirs = grid(gw, gh, sw, sh, |x, y| {
                let (sx, sy) = match turn {
                    0 => (x, y),
                    1 => (y, rh - 1 - x),         // reference is our picture turned 90 degrees anticlockwise
                    2 => (rw - 1 - x, rh - 1 - y),
                    _ => (rw - 1 - y, x),         // turned 90 degrees clockwise
                };
                reference_px(sx, sy)
            });
            fit_grids(&ours, &theirs, gw, gh).map(|c| Candidate { turn, ..c })
        })
        .collect())
}

fn grid_size(w: usize, h: usize) -> (usize, usize) {
    if w >= h {
        (GRID_LONG, ((GRID_LONG * h + w / 2) / w).max(8))
    } else {
        (((GRID_LONG * w + h / 2) / h).max(8), GRID_LONG)
    }
}

/// Average a picture of size w x h down to gw x gh cells, sampling a few evenly spaced points in each cell.
fn grid(gw: usize, gh: usize, w: usize, h: usize, px: impl Fn(usize, usize) -> [f32; 3] + Sync) -> Vec<[f32; 3]> {
    (0..gw * gh)
        .into_par_iter()
        .map(|i| {
            let (cx, cy) = (i % gw, i / gw);
            let mut sum = [0f32; 3];
            for sy in 0..CELL_SAMPLES {
                for sx in 0..CELL_SAMPLES {
                    let fx = (cx as f32 + (sx as f32 + 0.5) / CELL_SAMPLES as f32) / gw as f32;
                    let fy = (cy as f32 + (sy as f32 + 0.5) / CELL_SAMPLES as f32) / gh as f32;
                    let x = ((fx * w as f32) as usize).min(w - 1);
                    let y = ((fy * h as f32) as usize).min(h - 1);
                    let p = px(x, y);
                    for c in 0..3 {
                        sum[c] += p[c];
                    }
                }
            }
            let n = (CELL_SAMPLES * CELL_SAMPLES) as f32;
            sum.map(|v| v / n)
        })
        .collect()
}

#[derive(Clone, Copy)]
struct Sample {
    ours: [f32; 3],
    theirs: [f32; 3],
    weight: f32,
    /// Squared distance from the picture's centre, as a fraction of the half diagonal.
    r2: f32,
}

/// Is a reference value clipped (it only says "at least" or "at most" this)?
fn censored(v: f32) -> bool {
    !(1.5 / 255.0..=253.5 / 255.0).contains(&v)
}

/// "Is this the same picture?": how well the shapes in the two pictures line up, as the cosine similarity of their
/// brightness gradients on the comparison grid (1 = every edge in the same place and direction). Tone curves, colour
/// mixes and shading change how strong an edge is, hardly ever where it is or which way it goes, so the camera's own
/// rendering of this photo scores high (0.7 to 0.95 on real files) and a different photo, a different crop or the right
/// photo the wrong way round scores near 0.
fn shape_similarity(ours: &[[f32; 3]], theirs: &[[f32; 3]], gw: usize, gh: usize) -> f32 {
    let luma = |p: &[f32; 3]| 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
    let (mut dot, mut oo, mut tt) = (0f64, 0f64, 0f64);
    for y in 1..gh - 1 {
        for x in 1..gw - 1 {
            let i = y * gw + x;
            let go = [luma(&ours[i + 1]) - luma(&ours[i - 1]), luma(&ours[i + gw]) - luma(&ours[i - gw])];
            let gt = [luma(&theirs[i + 1]) - luma(&theirs[i - 1]), luma(&theirs[i + gw]) - luma(&theirs[i - gw])];
            for k in 0..2 {
                dot += (go[k] * gt[k]) as f64;
                oo += (go[k] * go[k]) as f64;
                tt += (gt[k] * gt[k]) as f64;
            }
        }
    }
    if oo <= 0.0 || tt <= 0.0 { 0.0 } else { (dot / (oo * tt).sqrt()) as f32 }
}

/// Rank correlation (Spearman) of the two pictures' brightness on the comparison grid: any rising tone curve keeps it at
/// 1, a different picture or the wrong way round brings it near 0 or below.
fn brightness_rank_correlation(ours: &[[f32; 3]], theirs: &[[f32; 3]]) -> f32 {
    let luma = |p: &[f32; 3]| 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
    let ranks = |v: &[[f32; 3]]| -> Vec<f32> {
        let mut order: Vec<usize> = (0..v.len()).collect();
        order.sort_by(|&a, &b| luma(&v[a]).total_cmp(&luma(&v[b])));
        let mut r = vec![0f32; v.len()];
        for (rank, &i) in order.iter().enumerate() { r[i] = rank as f32; }
        r
    };
    let (a, b) = (ranks(ours), ranks(theirs));
    let n = a.len() as f64;
    if n < 2.0 { return 0.0; }
    let mean = (n - 1.0) / 2.0;
    let (mut ab, mut aa, mut bb) = (0f64, 0f64, 0f64);
    for (x, y) in a.iter().zip(&b) {
        let (x, y) = (*x as f64 - mean, *y as f64 - mean);
        ab += x * y; aa += x * x; bb += y * y;
    }
    (ab / (aa * bb).sqrt()) as f32
}

/// "Is this the same picture?" Either the edges line up well, or they line up fairly and the brightness ranks agree
/// closely (a smooth picture with few edges, where a different matrix can flip a weak colour edge's brightness step).
fn same_picture([edges, ranks]: [f32; 2]) -> bool {
    edges >= 0.5 || (edges >= 0.2 && ranks >= 0.85)
}
/// Huber threshold for robust fitting, in 0..1 display units (4 levels): cells that differ by more (a local effect the
/// camera adds, a moving subject, a misaligned edge) count less, so they can't bend the curves for the whole picture.
const HUBER: f32 = 4.0 / 255.0;
/// The largest shading correction the radial gain may make, as linear-light gain at the corners (about +-0.8 stop).
const MAX_CORNER_GAIN: f32 = 1.75;

fn fit_grids(ours: &[[f32; 3]], theirs: &[[f32; 3]], gw: usize, gh: usize) -> Option<Candidate> {
    // Compare only the middle of the frame (crops differ most at the very edges), and trust flat areas more than
    // edges, where a slight misalignment between the two pictures would mislead the fit.
    let luma = |p: &[f32; 3]| 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
    let similarity = [shape_similarity(ours, theirs, gw, gh), brightness_rank_correlation(ours, theirs)];
    let same = same_picture(similarity);
    let (mx, my) = (gw / 16 + 1, gh / 16 + 1);
    // Radius of each cell's centre from the picture's centre, as a fraction of the half diagonal (squared).
    let half_diagonal2 = (gw * gw + gh * gh) as f32 / 4.0;
    let mut samples = Vec::with_capacity(gw * gh);
    for y in my..gh - my {
        for x in mx..gw - mx {
            let i = y * gw + x;
            let l = luma(&theirs[i]);
            let gradient = [i - 1, i + 1, i - gw, i + gw]
                .iter()
                .map(|&j| (luma(&theirs[j]) - l).abs().max((luma(&ours[j]) - luma(&ours[i])).abs()))
                .fold(0f32, f32::max);
            let weight = 1.0 / (1.0 + (gradient / 0.03).powi(2));
            let (dx, dy) = (x as f32 + 0.5 - gw as f32 / 2.0, y as f32 + 0.5 - gh as f32 / 2.0);
            samples.push(Sample { ours: ours[i], theirs: theirs[i], weight, r2: (dx * dx + dy * dy) / half_diagonal2 });
        }
    }
    if samples.len() < 64 {
        return None;
    }
    let identity_look = |gain: [f32; 2]| CameraLook {
        curves: [0, 1, 2].map(|_| (0..65536).map(|v| v as f32 / 65535.0).collect()),
        matrix: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], gain, by_brightness: ByBrightness::NONE, local: [0.0; 3], before: 0.0, after: 0.0,
    };
    // Mean absolute difference over the channels the JPEG didn't clip, per sample (0..1 units).
    // Clipped channels count from one side: a camera white only says "at least this bright", so falling short of
    // near white is a miss and going brighter is not (the same for black). Without this nothing held the shading gain
    // to a clipped sky, and it darkened one (Z 8 sample: corner sky 253 to 210 levels, camera 255).
    let residual = |look: &CameraLook, s: &Sample| -> Option<f32> {
        let p = look.map_at(s.ours, s.r2);
        let sum: f32 = (0..3).map(|c| {
            if !censored(s.theirs[c]) { (p[c] - s.theirs[c]).abs() }
            else if s.theirs[c] > 0.5 { (CLIPPED_WHITE_FLOOR - p[c]).max(0.0) }
            else { (p[c] - CLIPPED_BLACK_CEILING).max(0.0) }
        }).sum();
        Some(sum / 3.0)
    };
    // The reported error, in 8-bit levels: weighted mean absolute difference (as before robust weights).
    let error = |look: &CameraLook| {
        let (mut sum, mut total) = (0f32, 0f32);
        for s in &samples {
            let p = look.map_at(s.ours, s.r2);
            for c in 0..3 {
                if !censored(s.theirs[c]) {
                    sum += (p[c] - s.theirs[c]).abs() * s.weight;
                    total += s.weight;
                }
            }
        }
        if total > 0.0 { sum / total * 255.0 } else { f32::INFINITY }
    };
    // The robust (Huber) loss the fit minimises.
    let huber_loss = |look: &CameraLook, set: &[Sample]| -> f32 {
        set.iter().filter_map(|s| residual(look, s).map(|r| s.weight * if r <= HUBER { 0.5 * r * r } else { HUBER * (r - 0.5 * HUBER) })).sum()
    };
    // Tone curves, colour mix and radial shading, fitted jointly: alternately the curves and mix for the current shading,
    // then the shading for those curves, with Huber weights from the residuals so outlying cells count less.
    let mut gain = [0f32; 2];
    let mut robust = vec![1f32; samples.len()];
    let mut look = identity_look(gain);
    for round in 0..4 {
        let weighted: Vec<Sample> = samples.iter().zip(&robust).map(|(s, r)| Sample {
            ours: CameraLook::shade(s.ours, gain_factor(gain, s.r2)), theirs: s.theirs, weight: s.weight * r, r2: s.r2,
        }).collect();
        let curves = tone_curves(&weighted);
        let curved: Vec<[f32; 3]> = weighted.iter().map(|s| [0, 1, 2].map(|c| curves[c][(s.ours[c].clamp(0.0, 1.0) * 65535.0 + 0.5) as usize])).collect();
        let matrix = fit_matrix(&weighted, &curved);
        look = CameraLook { curves, matrix, gain, by_brightness: ByBrightness::NONE, local: [0.0; 3], before: 0.0, after: 0.0 };
        if round == 3 || !same { break; }
        // Shading: a coarse then a fine search over g(r) = 1 + k1 r^2 + k2 r^4 with these curves, kept within bounds.
        let robust_set: Vec<Sample> = samples.iter().zip(&robust).map(|(s, r)| Sample { weight: s.weight * r, ..*s }).collect();
        let mut best = (huber_loss(&look, &robust_set), gain);
        for (step, span) in [(0.1f32, 8i32), (0.025, 4)] {
            let centre = best.1;
            for a in -span..=span {
                for b in -span..=span {
                    let k = [centre[0] + a as f32 * step, centre[1] + b as f32 * step];
                    if !plausible_gain(k) { continue; }
                    let trial = CameraLook { gain: k, ..look.clone() };
                    let loss = huber_loss(&trial, &robust_set);
                    if loss < best.0 { best = (loss, k); }
                }
            }
        }
        gain = best.1;
        look.gain = gain;
        robust = samples.iter().map(|s| residual(&look, s).map(|r| if r <= HUBER { 1.0 } else { HUBER / r }).unwrap_or(1.0)).collect();
    }
    if same {
        let robust_set: Vec<Sample> = samples.iter().zip(&robust).map(|(s, r)| Sample { weight: s.weight * r, ..*s }).collect();
        look.by_brightness = ByBrightness::fit(&look, &robust_set);
    }
    let before = error(&identity_look([0.0, 0.0]));
    let after = error(&look);
    // Two separate questions. "Is this the same picture?" stays strict (the shapes must line up). "Did the fit help?"
    // only asks that it brought the two closer and ended within the bound: a modest but real improvement is kept (the
    // owner's robin went from 10.4 to 8.2 levels and was refused under the old rule that the fit explain a quarter).
    let reason = if !same { REASON_NOT_SAME }
        else if !after.is_finite() { "no usable samples" }
        else if after > MAX_FITTED_ERROR { "still too different after the fit" }
        else if after >= before { "the fit did not bring it closer" }
        else { "accepted" };
    Some(Candidate { look: CameraLook { before, after, ..look }, accepted: reason == "accepted", reason, similarity, turn: 0 })
}

/// Brightness bins for `ByBrightness` (display luminance after the curves and mix).
const BY_BRIGHTNESS_BINS: usize = 10;

/// The camera's rendering of greys and of colourfulness, by brightness, fitted last on what the curves and mix leave.
///
/// The per-channel curves may only differ by a steady tint (`steady_white_balance`), which fades to nothing towards
/// white, and the mix is one matrix for every brightness. So a near-white the camera renders neutral could stay tinted
/// (the K-3 III sample's white table came out cyan, 24 to 36 degrees off the camera's hue), and a curve steeper than
/// the old one makes pale colours more colourful than the camera's (sky chroma up to 1.4 to 2 times the camera's on
/// the samples). Two small corrections, per brightness bin and smoothed across bins:
///
/// * **grey tint**: the mean difference from the camera on cells the camera renders nearly grey, without its average
///   (so brightness is unchanged), applied only to colours near grey and fading out at black and white;
/// * **colourfulness**: the median ratio of the camera's colourfulness to ours on pale colours, within 0.7 to 1.2, and
///   applied to pale colours only (on the K-3 III sample a pale table drove it to 0.8 and washed out the stickers).
#[derive(Clone, Copy, Debug)]
struct ByBrightness {
    tint: [[f32; 3]; BY_BRIGHTNESS_BINS],
    saturation: [f32; BY_BRIGHTNESS_BINS],
}

impl ByBrightness {
    const NONE: ByBrightness = ByBrightness { tint: [[0.0; 3]; BY_BRIGHTNESS_BINS], saturation: [1.0; BY_BRIGHTNESS_BINS] };

    fn luma(c: [f32; 3]) -> f32 { 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
    fn chroma(c: [f32; 3]) -> f32 { c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2]) }
    fn bin(l: f32) -> usize { ((l.clamp(0.0, 1.0) * BY_BRIGHTNESS_BINS as f32) as usize).min(BY_BRIGHTNESS_BINS - 1) }

    /// Linear between bin centres.
    fn at<T: Copy>(table: &[T; BY_BRIGHTNESS_BINS], l: f32, lerp: impl Fn(T, T, f32) -> T) -> T {
        let t = (l.clamp(0.0, 1.0) * BY_BRIGHTNESS_BINS as f32 - 0.5).clamp(0.0, (BY_BRIGHTNESS_BINS - 1) as f32);
        let k = (t as usize).min(BY_BRIGHTNESS_BINS - 2);
        lerp(table[k], table[k + 1], t - k as f32)
    }

    fn tint_at(&self, c: [f32; 3]) -> [f32; 3] {
        let l = Self::luma(c);
        let t = Self::at(&self.tint, l, |a, b, f| [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * f));
        // Only near grey, and fading out at black and white (pure white and black stay exactly so).
        let near_grey = Self::near_grey(c);
        let ends = ((1.0 - l) / 0.08).clamp(0.0, 1.0) * (l / 0.05).clamp(0.0, 1.0);
        t.map(|v| v * near_grey * ends)
    }

    /// 1 for grey, easing to 0 at colourfulness 0.25: how much of the grey tint a colour takes.
    fn near_grey(c: [f32; 3]) -> f32 {
        (1.0 - Self::chroma(c) / 0.25).clamp(0.0, 1.0)
    }

    fn apply(&self, c: [f32; 3]) -> [f32; 3] {
        let t = self.tint_at(c);
        let c = [c[0] + t[0], c[1] + t[1], c[2] + t[2]];
        let l = Self::luma(c);
        // Only pale colours: strong ones are the colour mix's to render (a picture mostly of a pale table must not wash
        // out the saturated objects on it).
        let pale = Self::pale_weight(Self::chroma(c));
        let s = 1.0 + (Self::at(&self.saturation, l, |a, b, f| a + (b - a) * f) - 1.0) * pale;
        c.map(|v| l + (v - l) * s)
    }

    /// 1 for pale colours (colourfulness up to 0.15), easing to 0 at 0.35.
    fn pale_weight(chroma: f32) -> f32 {
        (1.0 - (chroma - 0.15) / 0.2).clamp(0.0, 1.0)
    }

    fn smooth<T: Copy>(v: [Option<T>; BY_BRIGHTNESS_BINS], none: T, add: impl Fn(T, T, f32) -> T) -> [T; BY_BRIGHTNESS_BINS] {
        let filled: [T; BY_BRIGHTNESS_BINS] = std::array::from_fn(|k| v[k].unwrap_or(none));
        std::array::from_fn(|k| {
            // A neighbour with no reading takes this bin's own, so a measured bin isn't pulled halfway to nothing (the
            // K-3 III sample's table, alone at its brightness, kept only half of its tint and stayed blue).
            let near = |j: usize| if v[j].is_some() { filled[j] } else { filled[k] };
            let (a, b) = (near(k.saturating_sub(1)), near((k + 1).min(BY_BRIGHTNESS_BINS - 1)));
            add(add(a, b, 0.5), filled[k], 0.5)
        })
    }

    fn fit(look: &CameraLook, samples: &[Sample]) -> ByBrightness {
        let usable: Vec<(&Sample, [f32; 3])> = samples.iter()
            .filter(|s| s.weight > 0.0 && s.theirs.iter().all(|&v| !censored(v)))
            .map(|s| (s, look.map_at(s.ours, s.r2))).collect();
        const MIN_WEIGHT: f32 = 4.0;
        // Grey tint.
        let mut sum = [[0f32; 3]; BY_BRIGHTNESS_BINS];
        let mut weight = [0f32; BY_BRIGHTNESS_BINS];
        let mut count = [0f32; BY_BRIGHTNESS_BINS];
        for (s, p) in &usable {
            if Self::chroma(s.theirs) > 0.06 { continue; }
            let d = [0, 1, 2].map(|c| s.theirs[c] - p[c]);
            let mean = (d[0] + d[1] + d[2]) / 3.0;
            let b = Self::bin(Self::luma(*p));
            // The tint is applied in proportion to how near grey a colour is (`tint_at`), so it is fitted the same way
            // (least squares of d = g t): a pale table, not quite grey, would otherwise get only part of its tint.
            let g = Self::near_grey(*p);
            for c in 0..3 { sum[b][c] += (d[c] - mean) * s.weight * g; }
            weight[b] += s.weight * g * g;
            count[b] += s.weight;
        }
        let tint = Self::smooth(std::array::from_fn(|b| (count[b] >= MIN_WEIGHT && weight[b] > 0.0).then(|| sum[b].map(|v| (v / weight[b]).clamp(-0.06, 0.06)))),
            [0.0; 3], |a, b, f| [0, 1, 2].map(|i| a[i] * (1.0 - f) + b[i] * f));
        let with_tint = ByBrightness { tint, saturation: [1.0; BY_BRIGHTNESS_BINS] };
        // Colourfulness.
        let mut ratios: Vec<Vec<(f32, f32)>> = vec![Vec::new(); BY_BRIGHTNESS_BINS];
        for (s, p) in &usable {
            let q = with_tint.apply(*p);
            let ours = Self::chroma(q);
            if ours < 0.04 || ours > 0.35 { continue; }
            ratios[Self::bin(Self::luma(q))].push((Self::chroma(s.theirs) / ours, s.weight * Self::pale_weight(ours)));
        }
        let saturation = Self::smooth(std::array::from_fn(|b| {
            let v = &mut ratios[b];
            let total: f32 = v.iter().map(|r| r.1).sum();
            if total < MIN_WEIGHT { return None; }
            v.sort_by(|a, b| a.0.total_cmp(&b.0));
            let mut acc = 0.0;
            v.iter().find(|r| { acc += r.1; acc >= total / 2.0 }).map(|r| r.0.clamp(0.7, 1.2))
        }), 1.0, |a, b, f| a * (1.0 - f) + b * f);
        ByBrightness { tint, saturation }
    }
}

/// The furthest the comparison grid reaches from the centre (squared, fraction of the half diagonal): its margins leave
/// out about 7% of each side. Beyond it the shading is held, not extrapolated into corners nothing was measured in.
const GAIN_REACH_R2: f32 = 0.74;

/// From here the radius the gain sees eases smoothly towards `GAIN_REACH_R2` instead of stopping there, so the gain
/// levels off without a kink (a hard stop left a visible edge where the falloff ended).
const GAIN_EASE_R2: f32 = 0.5;

/// The squared radius the shading gain is evaluated at: r2 itself up to `GAIN_EASE_R2`, then easing towards
/// `GAIN_REACH_R2` with a continuous slope, never past it.
fn eased_r2(r2: f32) -> f32 {
    if r2 <= GAIN_EASE_R2 { return r2.max(0.0); }
    let span = GAIN_REACH_R2 - GAIN_EASE_R2;
    GAIN_EASE_R2 + span * (1.0 - (-(r2 - GAIN_EASE_R2) / span).exp())
}

/// Linear-light shading gain at squared radius `r2` (fraction of the half diagonal), held within bounds.
fn gain_factor(k: [f32; 2], r2: f32) -> f32 {
    let r2 = eased_r2(r2);
    (1.0 + k[0] * r2 + k[1] * r2 * r2).clamp(1.0 / MAX_CORNER_GAIN, MAX_CORNER_GAIN)
}

/// A shading gain that stays within bounds and rises or falls steadily from the centre outwards (no rings).
fn plausible_gain(k: [f32; 2]) -> bool {
    let at = |r2: f32| 1.0 + k[0] * r2 + k[1] * r2 * r2;
    let edge = at(GAIN_REACH_R2);
    if !(1.0 / MAX_CORNER_GAIN..=MAX_CORNER_GAIN).contains(&edge) { return false; }
    // Monotone over the reach: the derivative k1 + 2 k2 r2 keeps one sign.
    let (d0, d1) = (k[0], k[0] + 2.0 * k[1] * GAIN_REACH_R2);
    d0 * d1 >= 0.0
}

/// One channel's tone curve, by matching distributions: the camera's value at each quantile of the comparison grid is
/// mapped from ours at the same quantile, joined smoothly (monotone cubic) and mixed with a little of the identity line.
/// 65,536 entries.
///
/// It used to take the camera's average value in bins of ours (a regression of theirs on ours). Wherever the two
/// pictures don't agree cell for cell (a local tone effect of the camera, half a pixel of misalignment at an edge, the
/// colour of a cell on another channel), an average of that kind is pulled towards the middle, so the learned curve came
/// out flatter than the camera's: on the Nikon Z 8 sample it gave 0.80 at 0.8 and 0.91 at 0.9 where the camera's
/// rendering is 0.88 and 0.97, and the whole frame was darker and duller than the camera JPEG. Clipped cells made it
/// worse at both ends: they were left out of the bins, which kept the brightest bins to cells the camera made darker and
/// dropped the camera's crushed blacks. Distributions don't have either problem: if the camera's picture is ours through
/// a rising curve, the q-th darkest cell of each is the same cell, whatever the scatter. Clipped cells keep their place
/// in the order: where the camera starts clipping white is exactly the quantile at which its values reach white (from
/// there the curve rises to just under white and on to white, so highlight detail the RAW holds is compressed, never cut
/// off), and its crushed blacks are matched as blacks. The grid weights (flat areas and the robust Huber weights) weigh
/// both distributions alike.
fn fit_curve(samples: &[Sample], c: usize) -> Vec<f32> {
    let identity = || (0..65536).map(|v| v as f32 / 65535.0).collect();
    let mut ours: Vec<(f32, f32)> = samples.iter().filter(|s| s.weight > 0.0).map(|s| (s.ours[c].clamp(0.0, 1.0), s.weight)).collect();
    let mut theirs: Vec<(f32, f32)> = samples.iter().filter(|s| s.weight > 0.0).map(|s| (s.theirs[c].clamp(0.0, 1.0), s.weight)).collect();
    let total: f32 = ours.iter().map(|p| p.1).sum();
    if ours.len() < 64 || total <= 0.0 {
        return identity();
    }
    ours.sort_by(|a, b| a.0.total_cmp(&b.0));
    theirs.sort_by(|a, b| a.0.total_cmp(&b.0));
    // Value at cumulative weight share q (linear between neighbouring samples' midpoints).
    let quantile = |v: &[(f32, f32)], q: f32| -> f32 {
        let target = q * total;
        let mut acc = 0f32;
        for (i, &(x, w)) in v.iter().enumerate() {
            if acc + w >= target {
                // Interpolate towards the next value within this sample's share for a smooth curve.
                let t = ((target - acc) / w).clamp(0.0, 1.0);
                let next = v.get(i + 1).map(|p| p.0).unwrap_or(x);
                let prev = if i > 0 { v[i - 1].0 } else { x };
                let lo = (prev + x) / 2.0;
                let hi = (x + next) / 2.0;
                return lo + (hi - lo) * t;
            }
            acc += w;
        }
        v.last().map(|p| p.0).unwrap_or(1.0)
    };
    // The share of the camera's cells clipped to white on this channel.
    let white_share = theirs.iter().filter(|p| p.0 > 253.5 / 255.0).map(|p| p.1).sum::<f32>() / total;
    let mut knots: Vec<(f32, f32)> = vec![(0.0, 0.0)];
    let push = |knots: &mut Vec<(f32, f32)>, x: f32, y: f32| {
        let last = *knots.last().unwrap();
        if x > last.0 + 2e-3 && x < 1.0 - 1e-3 {
            knots.push((x, y.max(last.1)));
        }
    };
    // Denser at the ends, where the curve bends most (toe and shoulder).
    let levels: Vec<f32> = [0.002f32, 0.005, 0.01, 0.02, 0.035].into_iter()
        .chain((1..QUANTILES).map(|k| 0.05 + 0.9 * k as f32 / QUANTILES as f32))
        .chain([0.965f32, 0.98, 0.99, 0.995, 0.998])
        .collect();
    for q in levels {
        if q >= 1.0 - white_share { break; }
        push(&mut knots, quantile(&ours, q), quantile(&theirs, q));
    }
    if white_share > 0.005 {
        // Where the camera reaches white: ours at that quantile goes to just under white.
        let x = quantile(&ours, 1.0 - white_share);
        if x < 0.995 {
            push(&mut knots, x, SHOULDER_TOP);
        }
    }
    if knots.len() < 4 {
        return identity();
    }
    knots.push((1.0, 1.0f32.max(knots.last().unwrap().1)));
    let curve = monotone_cubic(&knots);
    (0..65536)
        .map(|v| {
            let x = v as f32 / 65535.0;
            (curve(x) * (1.0 - MIN_SLOPE_MIX) + x * MIN_SLOPE_MIX).clamp(0.0, 1.0)
        })
        .collect()
}

/// One channel's curve from binned averages of the camera's value at each of our values, made rising (pool adjacent
/// violators), joined smoothly (monotone cubic) and mixed with a little of the identity line. 65,536 entries. Used only
/// for how the channels differ from each other (the white balance rendering, `tone_curves`): averages pulled towards the
/// middle are pulled alike on every channel, so their differences stay right where their shape doesn't.
fn fit_curve_binned(samples: &[Sample], c: usize) -> Vec<f32> {
    let mut sx = [0f32; BINS];
    let mut sy = [0f32; BINS];
    let mut sw = [0f32; BINS];
    for s in samples.iter().filter(|s| !censored(s.theirs[c])) {
        let b = ((s.ours[c] * BINS as f32) as usize).min(BINS - 1);
        sx[b] += s.ours[c] * s.weight;
        sy[b] += s.theirs[c] * s.weight;
        sw[b] += s.weight;
    }
    // (x, y, weight) per bin with enough evidence, in rising x.
    let mut points: Vec<(f32, f32, f32)> = (0..BINS).filter(|&b| sw[b] >= 1.0).map(|b| (sx[b] / sw[b], sy[b] / sw[b], sw[b])).collect();
    if points.len() < 3 {
        return (0..65536).map(|v| v as f32 / 65535.0).collect();
    }
    // Pool adjacent violators: merge neighbouring bins until y never falls.
    let mut pooled: Vec<(f32, f32, f32)> = Vec::with_capacity(points.len());
    for p in points.drain(..) {
        pooled.push(p);
        while pooled.len() >= 2 && pooled[pooled.len() - 2].1 > pooled[pooled.len() - 1].1 {
            let b = pooled.pop().unwrap();
            let a = pooled.pop().unwrap();
            let w = a.2 + b.2;
            pooled.push(((a.0 * a.2 + b.0 * b.2) / w, (a.1 * a.2 + b.1 * b.2) / w, w));
        }
    }
    let mut knots: Vec<(f32, f32)> = Vec::with_capacity(pooled.len() + 2);
    knots.push((0.0, 0.0));
    for (x, y, _) in pooled {
        if x > knots.last().unwrap().0 + 1e-4 && x < 1.0 - 1e-4 {
            knots.push((x, y.max(knots.last().unwrap().1)));
        }
    }
    // Soft highlight shoulder. Where the camera's JPEG clipped to white, its samples only say "at least this bright",
    // so they are left out of the bins above, and the curve used to run straight from the last measured bin to (1, 1):
    // when the camera clips early, everything between came out darker than the camera's picture. Instead, from the
    // brightness where the camera starts clipping (the lower quartile of our values there), the curve rises to just
    // under white and then on to white, smoothly (the monotone cubic keeps the slope continuous). The last few levels
    // stay rising, so highlight detail the RAW holds above that point is compressed, never cut off.
    let mut clipped: Vec<(f32, f32)> = samples.iter().filter(|s| s.theirs[c] > 253.5 / 255.0).map(|s| (s.ours[c], s.weight)).collect();
    let clipped_weight: f32 = clipped.iter().map(|p| p.1).sum();
    let total_weight: f32 = samples.iter().map(|s| s.weight).sum();
    if clipped.len() >= 8 && clipped_weight > 0.005 * total_weight {
        clipped.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut acc = 0.0;
        let quartile = clipped.iter().find(|p| { acc += p.1; acc >= 0.25 * clipped_weight }).map(|p| p.0).unwrap_or(1.0);
        let last = *knots.last().unwrap();
        if quartile > last.0 + 0.01 && quartile < 0.995 {
            knots.push((quartile, last.1.max(SHOULDER_TOP)));
        }
    }
    knots.push((1.0, 1.0f32.max(knots.last().unwrap().1)));
    let curve = monotone_cubic(&knots);
    (0..65536)
        .map(|v| {
            let x = v as f32 / 65535.0;
            (curve(x) * (1.0 - MIN_SLOPE_MIX) + x * MIN_SLOPE_MIX).clamp(0.0, 1.0)
        })
        .collect()
}

/// The tone curves: the shape from matching distributions (`fit_curve`) of the channels' mean, shared by all three, and
/// each channel's steady tint from the binned per-channel curves (`steady_white_balance`).
///
/// Matching each channel's distribution on its own also matched the scene's colours as if they were tone: wherever the
/// camera renders a colour more or less saturated than ours, the per-channel distributions differ by more than a tone
/// curve, and the three curves pulled apart. On the K-3 III sample a saturated yellow sticker went orange and mottled
/// (each channel's own steep stretch near white amplified its noise). Tone is what the channels share, so the shape is
/// matched on their mean; the channels' differences, which averages keep (the dilution is the same on all three), come
/// from the binned curves as before.
fn tone_curves(samples: &[Sample]) -> [Vec<f32>; 3] {
    let mean = |v: [f32; 3]| [(v[0] + v[1] + v[2]) / 3.0; 3];
    let grey: Vec<Sample> = samples.iter().map(|s| Sample { ours: mean(s.ours), theirs: mean(s.theirs), ..*s }).collect();
    let shared = fit_curve(&grey, 0);
    steady_white_balance_around([0, 1, 2].map(|c| fit_curve_binned(samples, c)), Some(&shared))
}

/// Coarse points across the curves for `steady_white_balance` (every 64th of the 65,536 entries, and the last).
const STEADY_POINTS: usize = 1025;

/// Keep one shared tone curve, and let each channel differ from it only by a gentle, steady tint.
///
/// Each channel's curve is learned from grid cells binned by brightness, and at any one brightness most cells are
/// whatever the scene has there: green-brown grass in the mid-tones, blue sky higher up. Fitted on their own, the three
/// curves picked those colours up as if they were the camera's tone response, and pulled apart and back together across
/// the range. A neutral grey then changed hue as it got brighter (on the owner's dawn puffin, a grey went from +16 red
/// at level 160 to -23 blue at level 184), so the smooth shading on a white belly became pink and blue-green blotches the
/// camera's own JPEG doesn't have.
///
/// A camera's white-balance rendering is a steady tint that fades to nothing at black and at white. So each channel's
/// difference from the shared curve is replaced by the closest curve of that kind, x(1-x)(a + bx) (least squares):
/// it can be warmer or cooler, more in the shadows or the highlights, but it cannot swing back and forth with the scene.
#[cfg(test)]
fn steady_white_balance(curves: [Vec<f32>; 3]) -> [Vec<f32>; 3] {
    steady_white_balance_around(curves, None)
}

/// `steady_white_balance` with the shared curve given (`tone_curves`) instead of the curves' mean; the tints are still each
/// curve's difference from the mean of the three.
fn steady_white_balance_around(curves: [Vec<f32>; 3], shared: Option<&[f32]>) -> [Vec<f32>; 3] {
    let n = STEADY_POINTS;
    let index = |k: usize| (k * 64).min(65535);
    let x = |k: usize| index(k) as f64 / 65535.0;
    let mean: Vec<f64> = (0..n).map(|k| (0..3).map(|c| curves[c][index(k)] as f64).sum::<f64>() / 3.0).collect();
    curves.map(|curve| {
        // Least squares for difference(x) ~ a * x(1-x) + b * x^2(1-x).
        let (mut s11, mut s12, mut s22, mut r1, mut r2) = (0f64, 0f64, 0f64, 0f64, 0f64);
        for k in 0..n {
            let (u, d) = (x(k), curve[index(k)] as f64 - mean[k]);
            let (p1, p2) = (u * (1.0 - u), u * u * (1.0 - u));
            s11 += p1 * p1; s12 += p1 * p2; s22 += p2 * p2; r1 += p1 * d; r2 += p2 * d;
        }
        let det = s11 * s22 - s12 * s12;
        let (a, b) = if det.abs() > 1e-12 { ((r1 * s22 - r2 * s12) / det, (r2 * s11 - r1 * s12) / det) } else { (0.0, 0.0) };
        let mut coarse: Vec<f32> = (0..n).map(|k| {
            let u = x(k);
            let base = shared.map(|s| s[index(k)] as f64).unwrap_or(mean[k]);
            (base + u * (1.0 - u) * (a + b * u)).clamp(0.0, 1.0) as f32
        }).collect();
        for k in 1..n {
            coarse[k] = coarse[k].max(coarse[k - 1]);
        }
        (0..65536usize).map(|v| {
            let at = v as f32 / 64.0;
            let k = (at as usize).min(n - 2);
            let t = at - k as f32;
            coarse[k] * (1.0 - t) + coarse[k + 1] * t
        }).collect()
    })
}

/// Fritsch-Carlson monotone cubic through rising knots (x strictly rising, y never falling).
fn monotone_cubic(knots: &[(f32, f32)]) -> impl Fn(f32) -> f32 + '_ {
    let n = knots.len();
    let delta: Vec<f32> = (0..n - 1).map(|i| (knots[i + 1].1 - knots[i].1) / (knots[i + 1].0 - knots[i].0)).collect();
    let mut m = vec![0f32; n];
    m[0] = delta[0];
    m[n - 1] = delta[n - 2];
    for i in 1..n - 1 {
        m[i] = if delta[i - 1] * delta[i] <= 0.0 { 0.0 } else { (delta[i - 1] + delta[i]) / 2.0 };
    }
    for i in 0..n - 1 {
        if delta[i] == 0.0 {
            m[i] = 0.0;
            m[i + 1] = 0.0;
        } else {
            let (a, b) = (m[i] / delta[i], m[i + 1] / delta[i]);
            let s = a * a + b * b;
            if s > 9.0 {
                let t = 3.0 / s.sqrt();
                m[i] = t * a * delta[i];
                m[i + 1] = t * b * delta[i];
            }
        }
    }
    move |x: f32| {
        let i = knots.partition_point(|k| k.0 <= x).clamp(1, n - 1) - 1;
        let (x0, y0) = knots[i];
        let (x1, y1) = knots[i + 1];
        let h = x1 - x0;
        let t = ((x - x0) / h).clamp(0.0, 1.0);
        let (t2, t3) = (t * t, t * t * t);
        (2.0 * t3 - 3.0 * t2 + 1.0) * y0 + (t3 - 2.0 * t2 + t) * h * m[i] + (-2.0 * t3 + 3.0 * t2) * y1 + (t3 - t2) * h * m[i + 1]
    }
}

/// The colour mix after the curves: weighted least squares, nudged towards no change, each row summing to 1 so greys
/// stay grey. A mix that looks implausible (a sign of a bad match, not a camera style) is not used.
fn fit_matrix(samples: &[Sample], curved: &[[f32; 3]]) -> [[f32; 3]; 3] {
    const IDENTITY: [[f32; 3]; 3] = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    let usable: Vec<usize> = (0..samples.len()).filter(|&i| samples[i].theirs.iter().all(|&v| !censored(v))).collect();
    if usable.len() < 200 {
        return IDENTITY;
    }
    let balance = colour_balance(&usable, curved);
    let mut a = [[0f64; 3]; 3];
    let mut xty = [[0f64; 3]; 3]; // per output row
    for (k, &i) in usable.iter().enumerate() {
        let (x, y, w) = (curved[i].map(f64::from), samples[i].theirs.map(f64::from), samples[i].weight as f64 * balance[k]);
        for r in 0..3 {
            for c in 0..3 {
                a[r][c] += w * x[r] * x[c];
                xty[r][c] += w * x[c] * y[r];
            }
        }
    }
    let lambda = 0.02 * (a[0][0] + a[1][1] + a[2][2]) / 3.0;
    let Some(inv) = invert3([[a[0][0] + lambda, a[0][1], a[0][2]], [a[1][0], a[1][1] + lambda, a[1][2]], [a[2][0], a[2][1], a[2][2] + lambda]]) else {
        return IDENTITY;
    };
    let mut m = IDENTITY;
    for r in 0..3 {
        // Ridge towards the identity row, then the closest row (in the same metric) whose entries sum to 1.
        let rhs = [0, 1, 2].map(|c| xty[r][c] + lambda * if c == r { 1.0 } else { 0.0 });
        let m0 = [0, 1, 2].map(|i| (0..3).map(|j| inv[i][j] * rhs[j]).sum::<f64>());
        let ones = [0, 1, 2].map(|i| (0..3).map(|j| inv[i][j]).sum::<f64>());
        let denom: f64 = ones.iter().sum();
        let excess = m0.iter().sum::<f64>() - 1.0;
        for c in 0..3 {
            m[r][c] = (m0[c] - ones[c] * excess / denom) as f32;
        }
    }
    let plausible = (0..3).all(|r| (0..3).all(|c| if r == c { (0.5..=2.0).contains(&m[r][c]) } else { m[r][c].abs() <= 0.6 }));
    if plausible { m } else { IDENTITY }
}

/// Hue sectors and chroma tiers of the colour bins `colour_balance` counts samples in.
const BALANCE_HUES: usize = 12;
const BALANCE_TIERS: [f32; 3] = [0.04, 0.1, 0.2];
/// Each sample counts 1 / (its bin's count)^BALANCE_POWER, bins counted as at least BALANCE_MIN_COUNT (so a handful of
/// stray cells is not a colour). Full balance (power 1) fitted the K-3 III stickers best but left the synthetic DNG test 7.6
/// levels from its JPEG over the frame (6.3 unbalanced); 0.75 gives 6.7 there and keeps the reds red.
const BALANCE_POWER: f64 = 0.75;
const BALANCE_MIN_COUNT: usize = 30;

/// A weight per usable sample so that each colour in the scene counts about alike in the colour mix, not each cell.
///
/// The mix is one matrix for the whole picture, so it is decided by whichever colours fill the frame. On the K-3 III
/// sample a bluish white table filled 40% of it; the mix fitted to the table (and the blue sticker) added 0.31 of red
/// into blue, which no tone curve could take back, so every red sticker went pink (blue 60 to 86 levels where the
/// camera's has 49) and the oranges salmon. Samples are binned by hue and colourfulness (display values after the curves,
/// opponent differences); near-greys share one bin. Each sample's weight is divided by its bin's count to the power
/// `BALANCE_POWER`: a colour covering a large area still counts a little more, but far less than in proportion, so a few
/// saturated stickers are not outvoted by a table. With it the K-3 III reds come out red (blue 64 levels against the
/// camera's 49, from 86) and the oranges orange.
fn colour_balance(usable: &[usize], curved: &[[f32; 3]]) -> Vec<f64> {
    let bin = |c: &[f32; 3]| -> usize {
        // Opponent axes: red-green-ish and yellow-blue-ish differences from the mean.
        let (a, b) = (c[0] - c[1], (c[0] + c[1]) / 2.0 - c[2]);
        let chroma = (a * a + b * b).sqrt();
        let tier = BALANCE_TIERS.iter().filter(|&&t| chroma >= t).count();
        if tier == 0 { return 0; }
        let hue = ((b.atan2(a) / std::f32::consts::TAU + 1.0) * BALANCE_HUES as f32) as usize % BALANCE_HUES;
        1 + (tier - 1) * BALANCE_HUES + hue
    };
    let bins: Vec<usize> = usable.iter().map(|&i| bin(&curved[i])).collect();
    let mut counts = vec![0usize; 1 + BALANCE_TIERS.len() * BALANCE_HUES];
    for &b in &bins { counts[b] += 1; }
    bins.iter().map(|&b| 1.0 / (counts[b].max(BALANCE_MIN_COUNT) as f64).powf(BALANCE_POWER)).collect()
}

fn invert3(m: [[f64; 3]; 3]) -> Option<[[f64; 3]; 3]> {
    let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let c = |r0: usize, c0: usize, r1: usize, c1: usize| m[r0][c0] * m[r1][c1] - m[r0][c1] * m[r1][c0];
    Some([
        [c(1, 1, 2, 2) / det, -c(0, 1, 2, 2) / det, c(0, 1, 1, 2) / det],
        [-c(1, 0, 2, 2) / det, c(0, 0, 2, 2) / det, -c(0, 0, 1, 2) / det],
        [c(1, 0, 2, 1) / det, -c(0, 0, 2, 1) / det, c(0, 0, 1, 1) / det],
    ])
}

fn mix(m: &[[f32; 3]; 3], c: [f32; 3]) -> [f32; 3] {
    [0, 1, 2].map(|r| m[r][0] * c[0] + m[r][1] * c[1] + m[r][2] * c[2])
}

fn is_identity(m: &[[f32; 3]; 3]) -> bool {
    (0..3).all(|r| (0..3).all(|c| (m[r][c] - if r == c { 1.0 } else { 0.0 }).abs() < 1e-4))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_pale_area_does_not_decide_the_colour_mix_for_saturated_colours() {
        // The K-3 III sample in miniature: a bluish table fills most of the frame and the camera renders it and a blue
        // sticker with less blue; a few saturated red and yellow stickers the camera renders as we do. The mix must not
        // carry the table's correction onto the reds (it turned them pink: blue 60 to 86 levels).
        let mut samples = Vec::new();
        let mut curved = Vec::new();
        let mut push = |ours: [f32; 3], theirs: [f32; 3]| { samples.push(Sample { ours, theirs, weight: 1.0, r2: 0.0 }); curved.push(ours); };
        let bluer = |c: [f32; 3]| [c[0], c[1], 0.65 * c[2] + 0.35 * c[0]];
        for k in 0..3000 {
            let (v, t) = (0.6 + 0.3 * (k % 100) as f32 / 100.0, (k / 100) as f32 / 30.0);
            let ours = [v * (0.8 + 0.15 * t), v * (0.9 - 0.05 * t), v];
            push(ours, bluer(ours));
        }
        for k in 0..200 {
            let v = 0.6 + 0.3 * (k % 20) as f32 / 20.0;
            let blue = [0.2 * v, 0.4 * v, v];
            push(blue, bluer(blue));
        }
        for k in 0..80 {
            let v = 0.85 + 0.1 * (k % 10) as f32 / 10.0;
            let red = [v, 0.18, 0.24];
            push(red, red);
            let yellow = [v, v * 0.8, 0.15];
            push(yellow, yellow);
        }
        let m = fit_matrix(&samples, &curved);
        // Red's blue rose by 0.054 when every cell counted alike, 0.026 now. (A yellow still gains blue: one matrix can't
        // both take blue out of the bluish table and the blue stickers and leave a yellow's alone.)
        let red = [0.9f32, 0.18, 0.24];
        let out = mix(&m, red);
        assert!(out[2] - red[2] < 0.04, "red: blue {:.3} -> {:.3} (matrix {m:?})", red[2], out[2]);
    }

    /// How fast a grey's tint changes with brightness: the worst change of R-G or B-G between two greys 24 levels apart
    /// (8-bit levels). This is what turns smooth shading on a white bird into colour blotches.
    fn worst_tint_swing(look: &CameraLook) -> f32 {
        let tint = |v: u32| { let o = look.map([v as f32 / 255.0; 3]); [o[0] - o[1], o[2] - o[1]] };
        (0..=231u32).map(|v| {
            let (p, q) = (tint(v), tint(v + 24));
            ((p[0] - q[0]).abs().max((p[1] - q[1]).abs())) * 255.0
        }).fold(0.0, f32::max)
    }

    #[test]
    fn scene_colours_at_one_brightness_are_not_learned_as_a_hue_shift_of_greys() {
        // Our develop and the camera's JPEG agree exactly on greys, but the frame is mostly green grass at mid levels
        // and blue sky at bright levels, which the camera renders a little more saturated. Binned per channel, those
        // colours used to bend the three curves apart, so greys came out green-tinted in the mid-tones and blue up high.
        let mut samples = Vec::new();
        for i in 0..4000 {
            let v = (i % 200) as f32 / 200.0;
            let (ours, theirs) = match i % 5 {
                0 => ([v; 3], [v; 3]), // a little grey everywhere
                _ if v > 0.3 && v < 0.55 => ([v * 0.8, v, v * 0.7], [v * 0.72, v, v * 0.6]), // grass, more saturated
                _ if v > 0.65 && v < 0.9 => ([v * 0.85, v * 0.95, v], [v * 0.78, v * 0.93, v]), // sky, more saturated
                _ => ([v; 3], [v; 3]),
            };
            samples.push(Sample { ours, theirs, weight: 1.0, r2: 0.0 });
        }
        let raw_curves = [0, 1, 2].map(|c| fit_curve(&samples, c));
        let unsteady = CameraLook { curves: raw_curves, matrix: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], gain: [0.0, 0.0], by_brightness: ByBrightness::NONE, local: [0.0; 3], before: 0.0, after: 0.0 };
        let steady = CameraLook { curves: steady_white_balance(unsteady.curves.clone()), ..unsteady.clone() };
        let (before, after) = (worst_tint_swing(&unsteady), worst_tint_swing(&steady));
        assert!(before > 6.0, "the per-channel fit alone swings a grey's tint by {before:.1} levels over 24 levels");
        assert!(after < 3.5 && after < 0.3 * before, "a grey's tint now changes by at most {after:.1} levels over 24 levels (was {before:.1})");
    }

    #[test]
    fn a_camera_that_renders_warmer_keeps_its_steady_tint() {
        // A real white-balance rendering: the camera's JPEG is warmer than our develop at every brightness.
        let samples: Vec<Sample> = (0..3000).map(|i| {
            let v = (i % 250) as f32 / 255.0;
            Sample { ours: [v; 3], theirs: [(v * 1.06).min(1.0), v, v * 0.94], weight: 1.0, r2: 0.0 }
        }).collect();
        let curves = steady_white_balance([0, 1, 2].map(|c| fit_curve_binned(&samples, c)));
        let look = CameraLook { curves, matrix: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], gain: [0.0, 0.0], by_brightness: ByBrightness::NONE, local: [0.0; 3], before: 0.0, after: 0.0 };
        let mid = look.map([0.5; 3]);
        assert!(mid[0] - mid[1] > 0.015 && mid[1] - mid[2] > 0.015, "still warmer in the mid-tones: {mid:?}");
        for v in [0.0f32, 1.0] {
            let end = look.map([v; 3]);
            assert!((end[0] - v).abs() < 0.02 && (end[2] - v).abs() < 0.02, "black stays black and white stays white: {end:?}");
        }
    }

    /// A textured synthetic "develop": smooth gradients and colour patches, 16-bit.
    fn developed(w: u32, h: u32) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
        ImageBuffer::from_fn(w, h, |x, y| {
            let (fx, fy) = (x as f32 / w as f32, y as f32 / h as f32);
            let patch = ((x / 24) * 7 + (y / 24) * 3) % 11;
            let tint = [(patch % 3) as f32 * 0.12, ((patch + 1) % 4) as f32 * 0.08, ((patch + 2) % 5) as f32 * 0.06];
            let base = 0.08 + 0.78 * (0.6 * fx + 0.4 * fy);
            Rgb([0, 1, 2].map(|c| ((base * (0.8 + tint[c])).clamp(0.0, 1.0) * 65535.0) as u16))
        })
    }

    /// A made-up camera style: lifted contrast, warmer, more saturated; clipped to 8 bits like a JPEG.
    fn camera_style(p: [f32; 3]) -> [f32; 3] {
        let s = |v: f32| (v + 0.35 * (v * v * (3.0 - 2.0 * v) - v)).clamp(0.0, 1.0);
        let curved = [s(p[0]).powf(0.92), s(p[1]), s(p[2]).powf(1.08)];
        let y = (curved[0] + curved[1] + curved[2]) / 3.0;
        curved.map(|v| (y + (v - y) * 1.25).clamp(0.0, 1.0))
    }

    fn as_jpeg(img: &ImageBuffer<Rgb<u16>, Vec<u16>>, scale: u32, style: impl Fn([f32; 3]) -> [f32; 3]) -> RgbImage {
        let (w, h) = (img.width() / scale, img.height() / scale);
        RgbImage::from_fn(w, h, |x, y| {
            let p = img.get_pixel(x * scale, y * scale).0.map(|v| v as f32 / 65535.0);
            Rgb(style(p).map(|v| (v * 255.0).round() as u8))
        })
    }

    #[test]
    fn pale_colours_get_the_cameras_colourfulness_and_its_neutral_light_greys() {
        // The camera renders bright colours less colourful than dark ones (a pale sky stays pale) and its light greys
        // neutral where ours lean cyan. One matrix and steady tints can't do either; the by-brightness step can.
        let ours = ImageBuffer::from_fn(960, 640, |x, y| {
            let (fx, fy) = (x as f32 / 960.0, y as f32 / 640.0);
            let base = 0.1 + 0.8 * (0.6 * fx + 0.4 * fy);
            let colourful = ((x / 24 + y / 24) % 3) as f32 * 0.1;
            // Ours: light greys lean cyan (red low), colours as they are.
            let cyan = 0.03 * ((base - 0.5) / 0.4).clamp(0.0, 1.0);
            Rgb([base * (1.0 - colourful) - cyan, base, base * (1.0 - colourful * 0.5)].map(|v| (v.clamp(0.0, 1.0) * 65535.0) as u16))
        });
        let camera = as_jpeg(&ours, 3, |p| {
            let cyan = 0.03 * ((p[1] - 0.5) / 0.4).clamp(0.0, 1.0);
            let p = [p[0] + cyan * if p[0] > p[2] - 0.05 { 1.0 } else { 0.0 }, p[1], p[2]];
            let l = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
            let s = if l > 0.55 { 0.7 } else { 1.0 };
            p.map(|v| (l + (v - l) * s).clamp(0.0, 1.0))
        });
        let look = fit(&ours, &camera).expect("same picture");
        let pale = [0.62f32, 0.75, 0.7];
        let (o, c) = (look.map(pale), {
            let l = 0.2126 * pale[0] + 0.7152 * pale[1] + 0.0722 * pale[2];
            pale.map(|v| l + (v - l) * 0.7)
        });
        let chroma = |p: [f32; 3]| p[0].max(p[1]).max(p[2]) - p[0].min(p[1]).min(p[2]);
        assert!((chroma(o) / chroma(c) - 1.0).abs() < 0.03, "pale colour as colourful as the camera's: {o:?} vs {c:?}");
        let grey = look.map([0.85 - 0.03 * 0.875, 0.85, 0.85]);
        assert!(chroma(grey) < 0.007, "a light grey comes out neutral: {grey:?}");
    }

    #[test]
    fn an_adobe_rgb_camera_jpeg_is_read_as_adobe_rgb() {
        // Nikon maker note: "Nikon\0" 2.x header, then a little-endian TIFF header and one IFD with ColorSpace = 2.
        let mut note = b"Nikon\0\x02\x11\0\0II*\0\x08\0\0\0".to_vec();
        note.extend_from_slice(&[1, 0, 0x1e, 0, 3, 0, 1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        let mut file = vec![0u8; 100];
        file.extend_from_slice(&note);
        assert_eq!(nikon_colour_space(&file), Some(2));
        assert!(preview_is_adobe_rgb(&file));
        let srgb_note = { let mut n = file.clone(); let i = n.len() - 10; n[i] = 1; n };
        assert_eq!(nikon_colour_space(&srgb_note), Some(1));
        assert!(!preview_is_adobe_rgb(&srgb_note), "an sRGB Nikon file stays sRGB");
        let mut tagged = vec![0u8; 50];
        tagged.extend_from_slice(&[1, 0, 2, 0, 4, 0, 0, 0, b'R', b'0', b'3', 0]);
        assert!(preview_is_adobe_rgb(&tagged), "EXIF interoperability index R03");
        // Adobe RGB pure green is outside sRGB: red clips to 0, green stays full; greys stay grey.
        let mut img = RgbImage::from_fn(3, 1, |x, _| Rgb(match x { 0 => [0, 255, 0], 1 => [128, 128, 128], _ => [180, 120, 60] }));
        adobe_rgb_to_srgb(&mut img);
        assert_eq!(img.get_pixel(0, 0).0[0], 0);
        assert_eq!(img.get_pixel(0, 0).0[1], 255);
        let grey = img.get_pixel(1, 0).0;
        assert!(grey[0] == grey[1] && grey[1] == grey[2] && (grey[0] as i32 - 128).abs() <= 2, "grey stays grey: {grey:?}");
        // A colour gets more saturated in sRGB terms (Adobe RGB read as sRGB looked duller).
        let c = img.get_pixel(2, 0).0;
        assert!(c[0] as i32 - c[2] as i32 > 180 - 60, "more colourful in sRGB: {c:?}");
    }

    #[test]
    fn learns_a_camera_style_and_comes_close_to_the_camera_jpeg() {
        let ours = developed(960, 640);
        let camera = as_jpeg(&ours, 3, camera_style);
        let look = fit(&ours, &camera).expect("same picture: a look is learned");
        assert!(look.before > 5.0, "the style is a real difference: {}", look.before);
        assert!(look.after < 2.5, "fitted within a couple of levels: {} (was {})", look.after, look.before);
        // Every pixel, not only the grid: apply and compare at full size.
        let mut applied = ours.clone();
        look.apply(&mut applied);
        let mut total = 0f64;
        let mut n = 0f64;
        for (x, y, p) in camera.enumerate_pixels() {
            let q = applied.get_pixel(x * 3, y * 3).0;
            for c in 0..3 {
                if p[c] > 2 && p[c] < 253 {
                    total += (q[c] as f64 / 257.0 - p[c] as f64).abs();
                    n += 1.0;
                }
            }
        }
        assert!(total / n < 3.0, "mean full-size gap {} levels", total / n);
    }

    #[test]
    fn a_jpeg_stored_on_its_side_is_matched_the_right_way_round() {
        let ours = developed(600, 400);
        let upright = as_jpeg(&ours, 2, camera_style);
        let turned = image::imageops::rotate90(&upright);
        let look = fit(&ours, &turned).expect("a quarter turn is still the same picture");
        assert!(look.after < 3.0, "{}", look.after);
    }

    #[test]
    fn a_different_picture_or_shape_is_not_used() {
        let ours = developed(600, 400);
        // Same shape, different content: a flipped, inverted image.
        let other = RgbImage::from_fn(300, 200, |x, y| {
            let v = (((x * 13 + y * 7) % 97) as f32 / 97.0 * 255.0) as u8;
            Rgb([v, 255 - v, (x % 255) as u8])
        });
        assert!(fit(&ours, &other).is_none(), "noise is not the camera's rendering of this photo");
        let square = as_jpeg(&developed(400, 400), 2, camera_style);
        assert!(fit(&ours, &square).is_none(), "a different crop shape is refused");
    }

    #[test]
    fn curves_always_rise_and_never_clip_highlights_the_raw_kept() {
        let ours = developed(960, 640);
        // A camera that blows everything above 80% of our scale to white.
        let camera = as_jpeg(&ours, 3, |p| p.map(|v| (v * 1.25).min(1.0)));
        let look = fit(&ours, &camera).unwrap();
        for c in 0..3 {
            let curve = &look.curves[c];
            assert!(curve.windows(2).all(|w| w[1] >= w[0]), "channel {c} rises");
            // Above our 0.8, the curve still separates values instead of a flat white wall.
            let (a, b) = (curve[(0.85 * 65535.0) as usize], curve[(0.98 * 65535.0) as usize]);
            assert!(b - a > 0.004, "channel {c}: highlight detail kept ({a} to {b})");
        }
    }

    #[test]
    fn a_camera_jpeg_matching_already_changes_almost_nothing() {
        let ours = developed(600, 400);
        let camera = as_jpeg(&ours, 2, |p| p);
        let look = fit(&ours, &camera).unwrap();
        let mut applied = ours.clone();
        look.apply(&mut applied);
        let worst = applied.as_raw().iter().zip(ours.as_raw()).map(|(a, b)| (*a as i32 - *b as i32).abs()).max().unwrap();
        assert!(worst < 3 * 257, "at most a few levels: {}", worst / 257);
    }

    #[test]
    fn neutrals_stay_neutral_through_the_colour_mix() {
        let ours = developed(960, 640);
        let camera = as_jpeg(&ours, 3, camera_style);
        let look = fit(&ours, &camera).unwrap();
        for r in 0..3 {
            let sum: f32 = look.matrix[r].iter().sum();
            assert!((sum - 1.0).abs() < 1e-4, "row {r} sums to {sum}");
        }
    }

    /// Squared distance from the centre as a fraction of the half diagonal, for a pixel of a w x h picture.
    fn radius2(x: u32, y: u32, w: u32, h: u32) -> f32 {
        let (dx, dy) = (x as f32 + 0.5 - w as f32 / 2.0, y as f32 + 0.5 - h as f32 / 2.0);
        (dx * dx + dy * dy) / ((w * w + h * h) as f32 / 4.0)
    }

    /// Mean absolute gap (8-bit levels) between the look applied at full size and the camera picture, over unclipped samples.
    fn full_size_gap(ours: &ImageBuffer<Rgb<u16>, Vec<u16>>, camera: &RgbImage, scale: u32, look: &CameraLook, keep: impl Fn(u32, u32) -> bool) -> f64 {
        let mut applied = ours.clone();
        look.apply(&mut applied);
        let (mut total, mut n) = (0f64, 0f64);
        for (x, y, p) in camera.enumerate_pixels() {
            if !keep(x, y) { continue; }
            let q = applied.get_pixel(x * scale, y * scale).0;
            for c in 0..3 { if p[c] > 2 && p[c] < 253 { total += (q[c] as f64 / 257.0 - p[c] as f64).abs(); n += 1.0; } }
        }
        total / n
    }

    #[test]
    fn a_difference_in_corner_shading_is_learned_with_the_tone_curves() {
        // The camera corrects vignetting less than Kestrel did: its corners are darker (in linear light, 1 - 0.35 r^2),
        // on top of its style. Curves alone can't do that; with the radial gain the fit comes close everywhere.
        let ours = developed(960, 640);
        let camera = RgbImage::from_fn(320, 213, |x, y| {
            let p = ours.get_pixel(x * 3, y * 3).0.map(|v| v as f32 / 65535.0);
            let g = (1.0 - 0.35 * radius2(x * 3, y * 3, 960, 640)).powf(1.0 / 2.2);
            Rgb(camera_style(p.map(|v| v * g)).map(|v| (v * 255.0).round() as u8))
        });
        let look = fit(&ours, &camera).expect("same picture");
        let edge = gain_factor(look.gain, GAIN_REACH_R2);
        assert!((0.66..0.82).contains(&edge), "the darker corners are learned: gain {edge} at the edge of the grid (truth {})", 1.0 - 0.35 * GAIN_REACH_R2);
        assert!(look.after < 2.5, "fitted within a couple of levels: {} (was {})", look.after, look.before);
        let gap = full_size_gap(&ours, &camera, 3, &look, |x, y| radius2(x * 3, y * 3, 960, 640) < GAIN_REACH_R2);
        assert!(gap < 3.0, "every pixel inside the measured reach within a few levels: {gap}");
    }

    #[test]
    fn a_sky_the_camera_clipped_stays_white_when_the_corners_are_darkened() {
        // Like the Z 8 sample: the camera corrects vignetting less (darker corners in the unclipped parts), but its
        // sky across the top is clipped white. Ours holds the sky just under white (compressed by our shoulder). The
        // fitted darkening must not pull that sky into grey: before the fix it fell from 253 to about 210 levels.
        let (w, h) = (960u32, 640u32);
        let sky = |x: u32, y: u32| y < h / 4 && x > w / 3;
        let mut ours = developed(w, h);
        for (x, y, p) in ours.enumerate_pixels_mut() {
            if sky(x, y) { *p = Rgb([0.985, 0.99, 0.995].map(|v: f32| (v * 65535.0) as u16)); }
        }
        let camera = RgbImage::from_fn(320, 213, |x, y| {
            if sky(x * 3, y * 3) { return Rgb([255, 255, 255]); }
            let p = ours.get_pixel(x * 3, y * 3).0.map(|v| v as f32 / 65535.0);
            let g = (1.0 - 0.35 * radius2(x * 3, y * 3, w, h)).powf(1.0 / 2.2);
            Rgb(camera_style(p.map(|v| v * g)).map(|v| (v * 255.0).round() as u8))
        });
        let look = fit(&ours, &camera).expect("same picture");
        assert!(gain_factor(look.gain, GAIN_REACH_R2) < 0.85, "the darker corners are still learned: {}", gain_factor(look.gain, GAIN_REACH_R2));
        let mut applied = ours.clone();
        look.apply(&mut applied);
        let (mut darkest, mut sum, mut n) = (f32::MAX, 0f32, 0f32);
        for (x, y, p) in applied.enumerate_pixels() {
            if !sky(x, y) { continue; }
            let l = (0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32) / 257.0;
            darkest = darkest.min(l); sum += l; n += 1.0;
        }
        assert!(sum / n > 243.0 && darkest > 240.0, "the clipped sky stays near white: mean {:.1}, darkest {darkest:.1} levels", sum / n);
    }

    #[test]
    fn highlight_protection_and_the_eased_radius_keep_everything_smooth_and_rising() {
        // The shaded value v f(v) rises with v for every darkening factor, and reaches white unchanged.
        for f in [0.55f32, 0.7, 0.85, 0.99] {
            let mut last = -1f32;
            for i in 0..=1000 {
                let v = i as f32 / 1000.0;
                let out = v * CameraLook::protect_highlights(f, v);
                assert!(out >= last, "factor {f}: rising at {v}");
                last = out;
            }
            assert!((last - 1.0).abs() < 1e-6, "factor {f}: white stays white");
            assert_eq!(CameraLook::protect_highlights(f, 0.5), f, "factor {f}: mid-tones get the full gain");
        }
        // The radius the gain sees: continuous, rising, and never past the measured reach (no edge where it stops).
        let mut last = 0f32;
        for i in 1..=1000 {
            let r2 = i as f32 / 1000.0;
            let e = eased_r2(r2);
            assert!(e >= last && e - last < 0.0011 && e <= GAIN_REACH_R2, "at {r2}: {e}");
            last = e;
        }
    }

    #[test]
    fn a_real_but_modest_improvement_is_used() {
        // Like the owner's robin: the camera's picture differs from ours in a global style AND in local ways no global
        // look can learn (here, blotches of +-9 levels). The fit helps (after < before) but explains less than a quarter
        // of the difference, which the old rule refused, leaving the picture further from the camera's than it need be.
        let ours = developed(960, 640);
        let camera = RgbImage::from_fn(320, 213, |x, y| {
            let p = ours.get_pixel(x * 3, y * 3).0.map(|v| v as f32 / 65535.0);
            let blotch = ((((x / 11) * 7919 + (y / 11) * 104729) % 7) as f32 - 3.0) * 3.0 / 255.0;
            Rgb(p.map(|v| ((v * 0.96 + 0.01 + blotch) * 255.0).round().clamp(0.0, 255.0) as u8))
        });
        let report = diagnose(&ours, &camera).unwrap();
        assert!(report.after < report.before && report.after > 0.75 * report.before, "the case the old rule refused: {report:?}");
        assert!(report.accepted && fit(&ours, &camera).is_some(), "now used: {report:?}");
    }

    #[test]
    fn a_mirrored_picture_is_refused_even_though_a_fit_would_bring_it_closer() {
        // "Is this the same picture?" stays strict. Mirrored left to right (not a turn the camera could store), the frame
        // has the same tones, so its tone distribution matches, but the shapes don't line up.
        let ours = developed(960, 640);
        let camera = image::imageops::flip_horizontal(&as_jpeg(&ours, 3, camera_style));
        let report = diagnose(&ours, &camera).unwrap();
        assert!(!report.accepted && report.similarity[0] < 0.5, "but it is a different picture: {report:?}");
        assert!(fit(&ours, &camera).is_none());
    }

    #[test]
    fn a_local_effect_in_one_area_does_not_bend_the_curves_for_the_rest() {
        // The camera brightened one region by 40 levels (a local effect such as Active D-Lighting on a subject), on top
        // of its style. With robust (Huber) weights, the rest of the picture still matches within a couple of levels.
        let ours = developed(960, 640);
        let local = |x: u32, y: u32| (100..180).contains(&x) && (60..140).contains(&y);
        let camera = RgbImage::from_fn(320, 213, |x, y| {
            let p = camera_style(ours.get_pixel(x * 3, y * 3).0.map(|v| v as f32 / 65535.0));
            let lift = if local(x, y) { 40.0 / 255.0 } else { 0.0 };
            Rgb(p.map(|v| ((v + lift) * 255.0).round().clamp(0.0, 255.0) as u8))
        });
        let look = fit(&ours, &camera).expect("same picture");
        let gap = full_size_gap(&ours, &camera, 3, &look, |x, y| !local(x, y) && radius2(x * 3, y * 3, 960, 640) < GAIN_REACH_R2);
        assert!(gap < 3.0, "outside the local effect the camera's picture is matched: {gap:.2} levels");
    }

    #[test]
    fn a_known_curve_is_recovered_through_scatter_including_clipped_ends() {
        // Both pictures see the scene with their own small local differences (misalignment, local effects), and the
        // camera renders it through a contrasty curve that crushes the deepest shadows and clips the brightest cells.
        // Averages of the camera's value per bin of ours were pulled towards the middle (0.80 at 0.8 where the camera
        // was at 0.88 on the Z 8 sample); matching distributions recovers the curve, ends included.
        let camera_curve = |x: f32| (1.12 * x.max(0.0).powf(0.85) - 0.035).clamp(0.0, 1.0);
        let mut seed = 0x5eed_1234u32;
        let mut normal = || {
            let mut next = || { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; (seed as f32 + 1.0) / (u32::MAX as f32 + 2.0) };
            let (u, v) = (next(), next());
            (-2.0 * u.ln()).sqrt() * (std::f32::consts::TAU * v).cos()
        };
        let samples: Vec<Sample> = (0..12_000).map(|k| {
            let scene = (k as f32 + 0.5) / 12_000.0;
            let ours = (scene + 0.035 * normal()).clamp(0.0, 1.0);
            let theirs = camera_curve(scene + 0.035 * normal());
            let q = |v: f32| (v * 255.0).round() / 255.0;
            Sample { ours: [ours; 3], theirs: [q(theirs); 3], weight: 1.0, r2: 0.0 }
        }).collect();
        let curve = fit_curve(&samples, 1);
        let at = |v: f32| curve[(v * 65535.0) as usize];
        for x in [0.1f32, 0.2, 0.35, 0.5, 0.65, 0.8] {
            assert!((at(x) - camera_curve(x)).abs() < 0.025, "at {x}: {} against the camera's {}", at(x), camera_curve(x));
        }
        assert!(at(0.03) < 0.03, "the camera's crushed shadows are matched: {}", at(0.03));
        assert!(at(0.9) > 0.95, "near white where the camera clips: {}", at(0.9));
        assert!(at(0.995) > at(0.95), "still rising above the clip: {} to {}", at(0.95), at(0.995));
    }

    #[test]
    fn where_the_camera_clips_the_curve_reaches_near_white_and_still_rises() {
        // The camera blows everything above 70% of our scale to white. Up to there the curve follows it; from there it
        // reaches just under white (a soft shoulder) instead of staying darker than the camera's picture, and keeps
        // rising, so the RAW's highlight detail is compressed, not cut off.
        let ours = developed(960, 640);
        let camera = as_jpeg(&ours, 3, |p| p.map(|v| (v * 1.43).min(1.0)));
        let look = fit(&ours, &camera).unwrap();
        for c in 0..3 {
            let at = |v: f32| look.curves[c][(v * 65535.0) as usize];
            assert!(at(0.5) > 0.68 && at(0.5) < 0.74, "channel {c}: follows the camera below the clip ({})", at(0.5));
            assert!(at(0.75) > 0.95, "channel {c}: near white where the camera is white ({})", at(0.75));
            assert!(at(0.98) - at(0.8) > 0.004 && at(0.99) < 1.0, "channel {c}: still rising, not cut off ({} to {})", at(0.8), at(0.98));
        }
    }

    #[test]
    fn files_without_a_camera_jpeg_are_left_alone() {
        assert!(embedded_preview(&[0u8; 4096]).is_none());
        let mut picture = developed(64, 48);
        let before = picture.clone();
        assert!(match_camera(&[0u8; 4096], &mut picture).is_none());
        assert_eq!(picture, before);
    }

    /// End to end: a synthetic Bayer DNG with a rendered preview inside it, through the editor's develop.
    #[cfg(feature = "nikon-he")]
    #[test]
    fn the_editor_develop_starts_from_the_files_own_jpeg() {
        let (width, height) = (1200usize, 800usize);
        // Smooth tones in large patches (no camera data), so the preview and the develop can be compared fairly.
        let pixels = (0..width * height).map(|i| {
            let (x, y) = (i % width, i / width);
            let patch = ((x / 100) * 5 + (y / 100) * 3) % 7;
            let base = 1100.0 + 4000.0 * (x as f32 / width as f32 * 0.7 + y as f32 / height as f32 * 0.3);
            let site = (x % 2) + 2 * (y % 2); // RGGB
            let gain = [0.7 + 0.08 * patch as f32, 1.0, 1.0, 0.9 - 0.05 * patch as f32][site];
            (base * gain).min(15000.0) as u16
        }).collect();
        let decoded = ticoraw::DecodedRaw {
            make: "NIKON CORPORATION".into(), model: "NIKON Z 8".into(),
            image: ticoraw::CfaImage { width, height, pixels },
            color: ticoraw::ColorInfo { cfa_pattern: [0, 1, 1, 2], black_level: [1008; 4], white_level: 15520,
                color_matrix: Some([(9000, 10000), (-2000, 10000), (-500, 10000), (-4000, 10000), (12000, 10000), (1500, 10000), (-800, 10000), (2200, 10000), (6000, 10000)]),
                as_shot_neutral: Some([(1, 2), (1, 1), (2, 3)]) },
            orientation: 1, crop: None, baseline_exposure: None,
        };
        let bare = ticoraw::dng::encode_uncompressed_dng(&decoded).unwrap();
        assert!(embedded_preview(&bare).is_none(), "this DNG has no preview yet");
        // rawler's converter renders a preview into the DNG, as a camera or converter would.
        let mut with_preview = std::io::Cursor::new(Vec::new());
        let params = rawler::dng::convert::ConvertParams { embedded: false, ..Default::default() };
        rawler::dng::convert::convert_raw_source(&RawSource::new_from_slice(&bare), &mut with_preview, "synthetic.dng", &params).unwrap();
        let bytes = with_preview.into_inner();
        let preview = embedded_preview(&bytes).expect("the converted DNG carries a preview");

        let jpeg = crate::develop_jpeg(&bytes).unwrap();
        let head = String::from_utf8_lossy(&jpeg[..400]).to_string();
        assert!(head.contains(AS_SHOT_LOOK_PREFIX), "the develop says it used the camera's look");
        let developed = image::load_from_memory(&jpeg).unwrap().to_rgb8();
        assert_eq!(developed.dimensions(), (1200, 800), "a landscape whose JPEG is the same way round is not turned");
        let (_, _, settings) = crate::develop_rgb16_half_settled(&bytes).unwrap();
        assert_eq!(settings.unwrap().preview_turn, Some(0), "the JPEG is clearly not turned");
        // Kestrel's own look, without the match, for comparison.
        let (raw, _) = crate::nikon_he::decode_sensor(&bytes).unwrap();
        let own = crate::scene_develop::develop_display_rgb16(&raw, &crate::scene_develop::Look::default()).unwrap().unwrap();
        let gap = |px: &dyn Fn(u32, u32) -> [f32; 3]| {
            let (pw, ph) = (preview.width(), preview.height());
            let (mut sum, mut n) = (0f64, 0f64);
            for y in (ph / 8..ph * 7 / 8).step_by(7) { for x in (pw / 8..pw * 7 / 8).step_by(7) {
                let p = preview.get_pixel(x, y).0;
                let q = px(x * developed.width() / pw, y * developed.height() / ph);
                for c in 0..3 { if p[c] > 2 && p[c] < 253 { sum += (q[c] - p[c] as f32).abs() as f64; n += 1.0; } }
            }}
            sum / n
        };
        let matched = gap(&|x, y| developed.get_pixel(x, y).0.map(|v| v as f32));
        let unmatched = gap(&|x, y| own.get_pixel(x, y).0.map(|v| v as f32 / 257.0));
        eprintln!("gap to the file's JPEG: Kestrel's own look {unmatched:.1} levels, As shot look {matched:.1} levels");
        // 7 levels: the tone shape is now shared by the channels (tone_curves), so this synthetic file's patch colours,
        // which no camera renders as tone, are matched a little less closely (6.3) than per-channel curves did (under 6).
        assert!(matched < unmatched * 0.5 && matched < 7.0, "As shot look {matched:.1} vs own look {unmatched:.1}");
    }
}

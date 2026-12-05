//! Kestrel's own RAW development, shared by the editor's picture (`raw.rs`) and the 16-bit master (`raw_precision.rs`),
//! so the screen and the export start from the same pixels.
//!
//! rawler's default develop clips every value above 1.0 straight after the camera matrix and then applies plain sRGB
//! gamma to linear data with no tone curve. That blows white plumage and skies, leaves magenta casts where the sensor
//! saturated, and looks flat. Here instead, in scene-linear floating point:
//!
//! 1. rawler only rescales, demosaics and crops (no white balance, matrix or gamma).
//! 2. White balance, then **highlight reconstruction**: where the sensor saturated, the clipped channels are rebuilt
//!    from the unclipped ones instead of leaving a magenta or cyan cast.
//! 3. The camera matrix to linear sRGB, **without clipping** (values above 1.0 are kept as real scene light).
//! 4. A baseline exposure and a **hue-preserving filmic shoulder**: bright values roll smoothly towards white instead
//!    of hitting a wall, and very bright colours desaturate gradually, as film and camera renderings do.
//! 5. sRGB encoding.
//!
//! Pure Rust with no platform code, so it can compile to WebAssembly for web and mobile later.

use image::{DynamicImage, ImageBuffer, Rgb, RgbImage};
use rawler::imgop::develop::{Intermediate, ProcessingStep, RawDevelop};
use rawler::imgop::raw::correct_blacklevel_cfa;
use rawler::imgop::sensor::bayer::ppg::PPGDemosaic;
use rawler::imgop::sensor::Demosaic;
use rawler::imgop::{Dim2, Point, Rect};
use rawler::pixarray::PixF32;
use rawler::rawimage::{RawImageData, RawPhotometricInterpretation};
use rawler::cfa::CFA;
use rawler::imgop::matrix::{multiply, normalize, pseudo_inverse};
use rawler::imgop::xyz::{Illuminant, SRGB_TO_XYZ_D65};
use rawler::RawImage;
use rayon::prelude::*;

/// Look parameters. Kept in one place so the screen and the export can never drift apart.
#[derive(Clone, Copy, Debug)]
pub struct Look {
    /// Exposure lift in stops applied before the shoulder. Camera renderings place mid-grey higher than plain linear.
    pub baseline_ev: f32,
    /// Display value (0..1) where the shoulder starts. Below it the response is linear in scene light.
    pub shoulder_start: f32,
    /// How strongly the brightest colours move towards white (0 = never, 1 = fully at the top).
    pub path_to_white: f32,
    /// Gentle midtone contrast applied in display space (0 = none).
    pub contrast: f32,
    /// Colourfulness around luminance in scene-linear light (1 = unchanged). Camera renderings add some.
    pub saturation: f32,
    /// Colour noise reduction strength (0 = off). Luminance is never blurred.
    pub chroma_denoise: f32,
    /// Capture sharpening (deconvolution) on luminance: 1 = the full Richardson-Lucy restoration, 0 = off. Gated so
    /// noise is not sharpened.
    pub sharpen: f32,
    /// Luminance smoothing where the photo holds only noise (out-of-focus backgrounds, skies): 0 = none, 1 = the full
    /// sigma-1 blur there. Detail above the noise is never smoothed. Off by default: it biases own denoise's blind
    /// noise reading low and blurs low-contrast texture (see Capture sharpening below).
    pub flat_smoothing: f32,
    /// The capture blur sigma in full-size pixels; 0 = this camera's default (`capture_sigma`).
    pub capture_sigma: f32,
    /// Luminance noise reduction (0 = off, 1 = matched to the camera's JPEG; see Luminance noise reduction below): fine
    /// luminance noise is shrunk where it is all the local detail there is, and kept where real detail stands above it.
    pub luma_denoise: f32,
}

impl Default for Look {
    fn default() -> Self {
        Self { baseline_ev: 1.3, shoulder_start: 0.62, path_to_white: 0.3, contrast: 0.25, saturation: 1.15, chroma_denoise: 1.0, sharpen: 1.0, flat_smoothing: 0.0, capture_sigma: 0.0, luma_denoise: 0.0 }
    }
}

impl Look {
    /// The develop the As shot look (`camera_look`) starts from. Kestrel's own shoulder starts at 0.62 and moves the
    /// brightest colours towards white, which suits a picture shown as it is; but under the camera's look it had already
    /// spent the headroom the camera's curve needs: bright saturated colours were washed out before the look saw them
    /// (Nikon Z 8 sample: chroma p99 0.145 against the camera's 0.158, greens duller), and no tone curve can put back colour
    /// the shoulder took. With the
    /// shoulder at 0.9 and no path to white, the look's fitted curves shape the highlights as the camera did (they reach
    /// just under white where the camera clips and keep rising), and nothing is clipped. Measured trade-off: 0.8 with a
    /// 0.1 path to white suited the K-3 III sample's saturated stickers better (less mottled) but left a Z 8 sample darker
    /// and flatter than its camera JPEG (fit 5.5 levels against 3.6); 0.9 matches the Z 8 files.
    ///
    /// Luminance noise reduction runs at half strength (look 12). At full strength it matched the camera JPEG's flat-area
    /// noise, but it cannot tell low-contrast texture from noise: water ripples, soft plumage and bokeh gradients were
    /// smoothed flat while stronger detail next to them was sharpened, the "painted" look (owner, 4 Dec 2026, a Z5 II
    /// kingfisher at ISO 1250; the CC0 Z 8 sample's water lost the ripples its camera JPEG keeps). The Z 8 samples'
    /// noise was 0.33 to 0.40 of the camera JPEG's: far cleaner than it needs to be. Half strength keeps half of what
    /// was being removed everywhere, so texture stays and fine grain is even. The editor's own denoise takes more out
    /// when asked.
    pub fn for_camera_look() -> Self {
        Self { shoulder_start: 0.9, path_to_white: 0.0, luma_denoise: CAMERA_LOOK_LUMA_DENOISE, ..Self::default() }
    }
}

/// Luminance noise reduction under the As shot look (see `Look::for_camera_look`).
pub const CAMERA_LOOK_LUMA_DENOISE: f32 = 0.5;

/// Bump when the look changes, so cached developments can be told apart from new ones.
/// 2: the As shot look (camera_look) on top; 3: its white balance steady, colour smoothing matched to the noise;
/// 4: lens geometry before sharpening (Catmull-Rom), Richardson-Lucy capture sharpening with a 5 x 5 halo clamp, and the
/// As shot look with radial shading, robust fitting and the new acceptance rule; 5: colour noise read on flat blocks with
/// colour detail kept above it, the As shot look's develop with a later shoulder, tone curves by distribution matching,
/// grey tint and colourfulness by brightness, and the camera's local contrast; 6: luminance noise reduction under the As
/// shot look, colours outside sRGB compressed instead of cut, and the look's colour mix fitted with every colour counting;
/// 7: colour noise read at every scale the colour smoothing removes (high-ISO blotches), strong edges restored less and
/// fine texture more (Nikon Z bodies: capture blur 0.9 px with a texture push); 8: capture sharpening limited smoothly
/// to the neighbourhood's range instead of cut at it (no more "painted" texture), Nikon Z5 II capture blur 0.6 px;
/// 9: a frame cropped in the camera (DX on a full-frame body) lens-corrected for its own size, not the full frame's;
/// 10: roll off partially clipped highlights without lifting all channels to the brightest one;
/// 12: natural texture: no extra texture push on Nikon Z bodies (it flattened feathers and leaves into painted patches),
/// and luminance noise reduction at half strength under the As shot look, so low-contrast texture is kept.
pub const LOOK_VERSION: u32 = 12;

/// The capture blur the half-size develop undoes, as a share of the full-size one (in full-size pixels it would be 0.5).
/// Taking each 2 x 2 block as one pixel adds its own blur, about 0.3 half-size pixels, on top of the lens's. Chosen with
/// examples/half_develop_report.rs against the full develop shrunk by half on the CC0 samples: 0.5 left the Nikon Z 8's
/// finest detail at 0.89 of it; 0.6 gives 1.00 (Sony A7 IV 0.96 to 1.01, Canon EOS R5 1.20 to 1.22); 0.7 overshoots (1.05).
const HALF_CAPTURE_SCALE: f32 = 0.6;

/// How capture sharpening restores this file: the blur it undoes, in pixels of the picture being refined (smaller for the
/// half-size develop, `HALF_CAPTURE_SCALE`), and how much further it pushes fine texture (`capture_texture_boost`).
fn capture_for(raw: &RawImage, look: &Look, half: bool) -> Capture {
    let sigma = if look.capture_sigma > 0.0 { look.capture_sigma } else { capture_sigma(&raw.camera.make, &raw.camera.model) };
    Capture { sigma: sigma * if half { HALF_CAPTURE_SCALE } else { 1.0 }, texture_boost: capture_texture_boost(&raw.camera.make, &raw.camera.model), colour_step: if half { 1 } else { 2 } }
}

/// A missing as-shot white balance may be rendered neutral, but malformed supplied
/// coefficients must not silently corrupt the image or produce NaN/Inf pixels.
fn validated_wb(wb: [f32; 4]) -> Result<[f32; 3], String> {
    if wb.iter().all(|v| v.is_nan()) {
        return Ok([1.0, 1.0, 1.0]); // metadata absent: neutral, not a camera-accurate WB claim
    }
    if !wb[..3].iter().all(|v| v.is_finite() && *v > 0.0) {
        return Err("RAW white balance contains invalid or incomplete coefficients.".into());
    }
    let normalised = [wb[0] / wb[1], 1.0, wb[2] / wb[1]];
    if !normalised.iter().all(|v| v.is_finite() && *v > 0.0) {
        return Err("RAW white balance is outside the supported numeric range.".into());
    }
    Ok(normalised)
}

fn wb_normalised(raw: &RawImage) -> [f32; 3] {
    validated_wb(raw.wb_coeffs).expect("colour metadata validated before development")
}

fn validated_matrix(matrix: &[f32]) -> Result<(), String> {
    if matrix.len() < 9 || !matrix[..9].iter().all(|v| v.is_finite()) {
        return Err("RAW camera colour matrix is missing or contains invalid values.".into());
    }
    // Use f64 for the test: f32 cofactors can overflow even when the input
    // coefficients are finite. A nonzero determinant alone does not establish
    // that a matrix can be safely inverted for photographic colour conversion.
    let m: [f64; 9] = std::array::from_fn(|i| matrix[i] as f64);
    let cofactors = [
        m[4] * m[8] - m[5] * m[7],
        m[5] * m[6] - m[3] * m[8],
        m[3] * m[7] - m[4] * m[6],
        m[2] * m[7] - m[1] * m[8],
        m[0] * m[8] - m[2] * m[6],
        m[1] * m[6] - m[0] * m[7],
        m[1] * m[5] - m[2] * m[4],
        m[2] * m[3] - m[0] * m[5],
        m[0] * m[4] - m[1] * m[3],
    ];
    let det = m[0] * cofactors[0] + m[1] * cofactors[1] + m[2] * cofactors[2];
    let row_norm = (0..3)
        .map(|r| m[r * 3..r * 3 + 3].iter().map(|v| v.abs()).sum::<f64>())
        .fold(0.0f64, f64::max);
    let inverse_row_norm = (0..3)
        .map(|r| (0..3).map(|c| cofactors[c * 3 + r].abs()).sum::<f64>())
        .fold(0.0f64, f64::max);
    let condition = row_norm * inverse_row_norm / det.abs();
    // A scale-independent bound catches matrices with plausible determinants
    // but enormous inverse gains. Reject extreme coefficients too: the later
    // colour transform uses f32 and must not overflow during multiplication.
    if !condition.is_finite() || condition > 1.0e6
        || !det.is_finite() || det == 0.0
        || row_norm > 1.0e6 || row_norm < 1.0e-6
    {
        return Err("RAW camera colour matrix is singular or numerically unsafe.".into());
    }
    Ok(())
}

fn validate_colour_metadata(raw: &RawImage) -> Result<(), String> {
    validated_wb(raw.wb_coeffs)?;
    let (_, matrix) = raw.color_matrix_find_first([
        Illuminant::D65, Illuminant::D55, Illuminant::D50, Illuminant::Daylight, Illuminant::D75,
        Illuminant::A, Illuminant::B, Illuminant::C, Illuminant::Flash,
    ]).ok_or("RAW camera colour profile is unavailable; accurate colour cannot be established.")?;
    validated_matrix(&matrix)
}

fn camera_to_srgb(raw: &RawImage) -> [[f32; 3]; 3] {
    let found = raw.color_matrix_find_first([
        Illuminant::D65, Illuminant::D55, Illuminant::D50, Illuminant::Daylight, Illuminant::D75,
        Illuminant::A, Illuminant::B, Illuminant::C, Illuminant::Flash,
    ]);
    let (_, matrix) = found.expect("camera colour profile validated before development");
    let mut xyz2cam = [[0.0f32; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            xyz2cam[i][j] = matrix[i * 3 + j];
        }
    }
    let rgb2cam = normalize(multiply(&xyz2cam, &SRGB_TO_XYZ_D65));
    pseudo_inverse(rgb2cam)
}

/// The camera's as-shot white balance as a correlated colour temperature (kelvin) and its distance from the Planckian
/// locus (Duv, positive = greener, as in ANSI C78.377). Estimated from the file's own white-balance coefficients and
/// colour matrix: the camera's neutral (1 / coefficients) is taken to CIE XYZ, then to CCT with McCamy's formula and to
/// Duv in CIE 1960 uv. An estimate, not the camera maker's own figure; None when the metadata is missing, malformed or
/// gives a white outside 2,000 to 25,000 K or more than 0.05 Duv from the locus, so the app keeps relative warmth rather than show a made-up number.
pub fn as_shot_white(raw: &RawImage) -> Option<(f32, f32)> {
    let wb = raw.wb_coeffs;
    if wb.iter().all(|v| v.is_nan()) {
        return None;
    }
    let wb = validated_wb(wb).ok()?;
    let (_, matrix) = raw.color_matrix_find_first([
        Illuminant::D65, Illuminant::D55, Illuminant::D50, Illuminant::Daylight, Illuminant::D75,
        Illuminant::A, Illuminant::B, Illuminant::C, Illuminant::Flash,
    ])?;
    validated_matrix(&matrix).ok()?;
    let m: [f64; 9] = std::array::from_fn(|i| matrix[i] as f64);
    let neutral = [1.0 / wb[0] as f64, 1.0 / wb[1] as f64, 1.0 / wb[2] as f64];
    as_shot_from(&m, neutral)
}

/// Solve xyz2cam * XYZ = neutral (Cramer's rule, f64), then XYZ to CCT and Duv.
fn as_shot_from(m: &[f64; 9], neutral: [f64; 3]) -> Option<(f32, f32)> {
    let det3 = |a: [f64; 9]| a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6]);
    let det = det3(*m);
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let column = |c: usize| {
        let mut a = *m;
        for r in 0..3 { a[r * 3 + c] = neutral[r]; }
        det3(a) / det
    };
    let (x_, y_, z_) = (column(0), column(1), column(2));
    let sum = x_ + y_ + z_;
    if !(sum.is_finite() && sum > 0.0 && y_ > 0.0) {
        return None;
    }
    let (x, y) = (x_ / sum, y_ / sum);
    let n = (x - 0.3320) / (0.1858 - y);
    let cct = 449.0 * n.powi(3) + 3525.0 * n.powi(2) + 6823.3 * n + 5520.33;
    if !(cct.is_finite() && (2000.0..=25000.0).contains(&cct)) {
        return None;
    }
    // CIE 1960 uv of the white and of the Planckian locus at that CCT (Krystek's approximation).
    let d = -2.0 * x + 12.0 * y + 3.0;
    let (u, v) = (4.0 * x / d, 6.0 * y / d);
    let t = cct;
    let up = (0.860117757 + 1.54118254e-4 * t + 1.28641212e-7 * t * t) / (1.0 + 8.42420235e-4 * t + 7.08145163e-7 * t * t);
    let vp = (0.317398726 + 4.22806245e-5 * t + 4.20481691e-8 * t * t) / (1.0 - 2.89741816e-5 * t + 1.61456053e-7 * t * t);
    let duv = ((u - up).powi(2) + (v - vp).powi(2)).sqrt() * if v > vp { 1.0 } else { -1.0 };
    // Far from the locus a colour temperature means nothing (CIE limits CCT to |Duv| <= 0.05): give no number.
    if duv.abs() > 0.05 {
        return None;
    }
    Some((cct as f32, duv as f32))
}

/// Reduce untrustworthy colour as the first channel approaches sensor saturation. Keeping the
/// darkest channel in the neutral estimate lets it carry gradation when brighter channels have
/// stopped responding. Pulling every channel up to the brightest one converted partial clipping
/// into a flat white patch. This is a tone estimate, not recovery of detail when every site clips.
fn reconstruct_highlights(c: [f32; 3], clip: [f32; 3], headroom: f32) -> [f32; 3] {
    let start = 0.92 - 0.24 * headroom;
    let hottest = (c[0] / clip[0]).max(c[1] / clip[1]).max(c[2] / clip[2]);
    if hottest <= start { return c; }
    let t = ((hottest - start) / (1.0 - start)).min(1.0);
    let t = t * t * (3.0 - 2.0 * t);
    let lo = c[0].min(c[1]).min(c[2]);
    let hi = c[0].max(c[1]).max(c[2]);
    let neutral = if headroom == 0.0 { hi } else { hi - (hi - lo) * (0.70 * headroom) };
    c.map(|v| v + (neutral - v) * t)
}

/// A channel counts as clipped from this fraction of its saturation level.
const RATIO_CLIP: f32 = 0.995;
/// A donor must be fully below this fraction of saturation, and its brightest channel above `RATIO_DONOR_MIN`.
const RATIO_DONOR_MAX: f32 = 0.95;
const RATIO_DONOR_MIN: f32 = 0.25;
/// How far along the row (pixels each way) a donor is looked for.
const RATIO_REACH: usize = 12;
/// A rebuilt channel never exceeds this multiple of its saturation level.
const RATIO_CAP: f32 = 4.0;

/// Channel-ratio reconstruction of a partially clipped pixel: its clipped channels are rebuilt from the unclipped ones
/// using the channel ratios of the nearest fully unclipped, reasonably bright neighbours in the same row (one each side,
/// averaged). Returns `None` when nothing is clipped, when every channel is clipped (that stays honestly white via
/// `reconstruct_highlights`, no colour is invented), or when no donor is near. A rebuilt channel is never below what the
/// sensor recorded. Row-local, so the strip and whole-frame paths give the same numbers.
fn rebuild_from_neighbours(row: &[[f32; 3]], x: usize, wb: [f32; 3], clip: [f32; 3]) -> Option<[f32; 3]> {
    let c = [row[x][0] * wb[0], row[x][1] * wb[1], row[x][2] * wb[2]];
    let clipped = [0, 1, 2].map(|i| c[i] >= clip[i] * RATIO_CLIP);
    let n = clipped.iter().filter(|&&b| b).count();
    if n == 0 || n == 3 {
        return None;
    }
    let donor = |i: usize| -> Option<[f32; 3]> {
        let d = [row[i][0] * wb[0], row[i][1] * wb[1], row[i][2] * wb[2]];
        let fine = (0..3).all(|k| d[k] < clip[k] * RATIO_DONOR_MAX && d[k] > 0.0);
        let bright = (0..3).any(|k| d[k] > clip[k] * RATIO_DONOR_MIN);
        (fine && bright).then_some(d)
    };
    let left = (1..=RATIO_REACH.min(x)).find_map(|k| donor(x - k));
    let right = (1..=RATIO_REACH).take_while(|k| x + k < row.len()).find_map(|k| donor(x + k));
    let donors: Vec<[f32; 3]> = left.into_iter().chain(right).collect();
    if donors.is_empty() {
        return None;
    }
    let mut out = c;
    for i in (0..3).filter(|&i| clipped[i]) {
        let (mut sum, mut count) = (0.0f32, 0.0f32);
        for d in &donors {
            for j in (0..3).filter(|&j| !clipped[j]) {
                sum += c[j] * d[i] / d[j];
                count += 1.0;
            }
        }
        out[i] = (sum / count).clamp(c[i], clip[i] * RATIO_CAP);
    }
    Some(out)
}

/// When the frame has both a sizeable fully clipped core and a partially clipped fringe, nearby
/// ratios can come from a different colour and produce bright contours at the edge of the core.
/// Fade the ratio estimate out as the existing frame headroom guard comes in. The gradual neutral
/// estimate then preserves the contribution of the darkest channel across the transition.
fn highlight_colour(row: &[[f32; 3]], x: usize, wb: [f32; 3], clip: [f32; 3], headroom: f32) -> [f32; 3] {
    let balanced = [row[x][0] * wb[0], row[x][1] * wb[1], row[x][2] * wb[2]];
    if headroom >= 1.0 {
        return reconstruct_highlights(balanced, clip, headroom);
    }
    let rebuilt = rebuild_from_neighbours(row, x, wb, clip);
    if let Some(rebuilt) = rebuilt {
        if headroom <= 0.0 { return rebuilt; }
        let safe = reconstruct_highlights(balanced, clip, headroom);
        return std::array::from_fn(|i| rebuilt[i] + (safe[i] - rebuilt[i]) * headroom);
    }
    reconstruct_highlights(balanced, clip, headroom)
}

/// Hue-preserving filmic shoulder on scene-linear sRGB. Works on the largest channel so ratios (hue) are kept.
fn tone(rgb: [f32; 3], look: &Look, tables: &SrgbTables) -> [f32; 3] {
    let rgb = rgb.map(|v| v.max(0.0));
    let peak = rgb[0].max(rgb[1]).max(rgb[2]);
    if peak <= 0.0 {
        return [0.0; 3];
    }
    // Work on the display-encoded peak so the shoulder sits where the eye expects it.
    let k = look.shoulder_start;
    let x = encode_srgb(&tables.encode, peak);
    let mapped = if x <= k { x } else { k + (1.0 - k) * (1.0 - (-(x - k) / (1.0 - k)).exp()) };
    let new_peak = decode_srgb(&tables.decode, mapped);
    let scale = new_peak / peak;
    let mut out = rgb.map(|v| v * scale);
    // Path to white: inside the shoulder, move saturated colours towards neutral at the same brightness.
    if x > k && look.path_to_white > 0.0 {
        let s = (((mapped - k) / (1.0 - k)).clamp(0.0, 1.0)).powi(2) * look.path_to_white;
        out = out.map(|v| v + (new_peak - v) * s);
    }
    out
}

/// Colours the camera matrix puts outside sRGB (a channel below zero) start compressing towards their luminance from
/// this saturation (1 = the edge of sRGB, measured as how far the lowest channel sits below luminance, over luminance).
const GAMUT_FROM: f32 = 0.8;
/// The saturation that lands exactly on the edge of sRGB; anything beyond it is held on the edge.
const GAMUT_LIMIT: f32 = 1.3;
/// Shape of the roll-off (as in ACES' reference gamut compression).
const GAMUT_POWER: f32 = 1.2;

/// Bring colours outside sRGB inside it smoothly, keeping their luminance and hue (each channel's difference from
/// luminance is scaled alike), instead of cutting the negative channel to zero.
///
/// Saturated yellows, oranges and reds from the camera matrix often have a channel below zero (the K-3 III sample's
/// yellow sticker had blue -0.1). Cut to zero, every such colour landed on the same edge: gradations inside the sticker
/// were lost, noise crossing zero became mottling, and the As shot look, matching the camera's yellow (blue 38 levels,
/// where ours was 0), learned a colour mix that added red to blue for every colour, which turned the reds pink and the
/// oranges salmon. Compressed, the yellow keeps a little blue as the camera's does, the mix stays near the identity, and
/// colours inside sRGB below `GAMUT_FROM` are untouched.
fn compress_gamut(rgb: [f32; 3], y: f32) -> [f32; 3] {
    if y <= 0.0 {
        return rgb.map(|v| v.max(0.0));
    }
    let lowest = rgb[0].min(rgb[1]).min(rgb[2]);
    let s = (y - lowest) / y;
    if s <= GAMUT_FROM {
        return rgb;
    }
    // d in (0, inf) compressed so that d = 1 (GAMUT_LIMIT) lands on 1 (the sRGB edge) and the slope at 0 is 1.
    let span = 1.0 - GAMUT_FROM;
    let d = (s - GAMUT_FROM) / span;
    let limit = (GAMUT_LIMIT - GAMUT_FROM) / span;
    // f(d) = d / (1 + (d / scale)^p)^(1/p), with f(limit) = 1.
    static SCALE: std::sync::OnceLock<f32> = std::sync::OnceLock::new();
    let scale = *SCALE.get_or_init(|| limit / (limit.powf(GAMUT_POWER) - 1.0).powf(1.0 / GAMUT_POWER));
    let compressed = (d / (1.0 + (d / scale).powf(GAMUT_POWER)).powf(1.0 / GAMUT_POWER)).min(1.0);
    let s_new = GAMUT_FROM + span * compressed;
    let k = s_new / s;
    let out = rgb.map(|v| y + (v - y) * k);
    out.map(|v| v.max(0.0))
}

fn srgb_to_linear(v: f32) -> f32 {
    if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}

fn linear_to_srgb(v: f32) -> f32 {
    let v = v.max(0.0);
    if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
}

// ---- The sRGB curve from tables ---------------------------------------------------------------------------------
//
// The per-pixel colour (`PixelTransform`) and capture sharpening ran the sRGB curve through `powf` five times per pixel:
// about a fifth of a 45 MP develop. Both directions are read instead from tables of 65,537 steps over 0..1, linear
// between steps (outside 0..1 the curve is worked out as before). The largest difference from `powf` is under 1e-7 (just
// above the curve's linear toe, where it bends most), a tenth of a 16-bit level: a value lands on its neighbouring level
// only when it sat within that of a rounding boundary.

const SRGB_TABLE_STEPS: usize = 1 << 16;

/// `linear_to_srgb` and `srgb_to_linear` at every step of 0..1 (both ends included), built once.
struct SrgbTables { encode: Vec<f32>, decode: Vec<f32> }

fn srgb_tables() -> &'static SrgbTables {
    static TABLES: std::sync::OnceLock<SrgbTables> = std::sync::OnceLock::new();
    TABLES.get_or_init(|| SrgbTables {
        encode: (0..=SRGB_TABLE_STEPS).map(|i| linear_to_srgb(i as f32 / SRGB_TABLE_STEPS as f32)).collect(),
        decode: (0..=SRGB_TABLE_STEPS).map(|i| srgb_to_linear(i as f32 / SRGB_TABLE_STEPS as f32)).collect(),
    })
}

/// A table over 0..1 read at `v` (in 0..1), linear between steps.
#[inline]
fn read_table(table: &[f32], v: f32) -> f32 {
    let t = v * SRGB_TABLE_STEPS as f32;
    let i = (t as usize).min(SRGB_TABLE_STEPS - 1);
    let f = t - i as f32;
    let (a, b) = (table[i], table[i + 1]);
    a + (b - a) * f
}

/// `linear_to_srgb` from the table (see above).
#[inline]
fn encode_srgb(table: &[f32], v: f32) -> f32 {
    let v = v.max(0.0);
    if v < 1.0 { read_table(table, v) } else { linear_to_srgb(v) }
}

/// `srgb_to_linear` from the table (see above).
#[inline]
fn decode_srgb(table: &[f32], v: f32) -> f32 {
    if (0.0..1.0).contains(&v) { read_table(table, v) } else { srgb_to_linear(v) }
}

/// Gentle display-space S-curve around mid-grey that leaves 0 and 1 where they are.
fn contrast(v: f32, amount: f32) -> f32 {
    if amount <= 0.0 {
        return v;
    }
    let s = v * v * (3.0 - 2.0 * v);
    v + (s - v) * amount
}

/// Develop a decoded RAW into display-ready sRGB, 16 bits per channel, before orientation.
/// Returns `None` for sensors this path doesn't handle yet (monochrome, four-colour CFA); callers fall back.
pub fn develop_display_rgb16(raw: &RawImage, look: &Look) -> Result<Option<ImageBuffer<Rgb<u16>, Vec<u16>>>, String> {
    develop_display_rgb16_with(raw, look, false, |_, _| {})
}

/// The develop with a step run on the assembled picture before colour noise reduction and capture sharpening:
/// `before_refine(picture, half)` gets the developed picture and whether it really is the half-size one (sensors the
/// half-size path doesn't cover fall back to full size). Lens geometry runs there (`develop::develop_corrected`), so
/// sharpening works on the corrected picture instead of being softened by the resample afterwards. The step sees the
/// whole frame however it was developed, so the strip and whole-frame paths still give identical results.
pub fn develop_display_rgb16_with(raw: &RawImage, look: &Look, half: bool, before_refine: impl FnOnce(&mut ImageBuffer<Rgb<u16>, Vec<u16>>, bool))
    -> Result<Option<ImageBuffer<Rgb<u16>, Vec<u16>>>, String> {
    let Some((mut picture, half_used)) = crate::stage_timing::time("demosaic + colour", || develop_unrefined(raw, look, half, false))? else { return Ok(None) };
    before_refine(&mut picture, half_used);
    let (w, h) = (picture.width() as usize, picture.height() as usize);
    crate::stage_timing::time("refine", || refine(&mut picture, w, h, look, capture_for(raw, look, half_used)));
    Ok(Some(picture))
}

/// White balance to display encoding, before colour noise reduction and sharpening. `force_whole`: rawler's
/// whole-frame develop even where the strip path applies (the reference in tests). Also says whether it is half size.
pub(crate) fn develop_unrefined(raw: &RawImage, look: &Look, half: bool, force_whole: bool) -> Result<Option<(ImageBuffer<Rgb<u16>, Vec<u16>>, bool)>, String> {
    validate_colour_metadata(raw)?;
    if half && !force_whole {
        if let Some(picture) = develop_half_unrefined(raw, look) {
            return Ok(Some((picture, true)));
        }
    }
    match strip_plan(raw).filter(|_| !force_whole) {
        Some(plan) => Ok(Some((develop_in_strips(raw, look, &plan), false))),
        None => Ok(develop_whole_unrefined(raw, look)?.map(|picture| (picture, false))),
    }
}

/// The whole frame at once, through rawler's develop. Used for sensors the strip path doesn't cover (X-Trans, Fuji
/// rotation, four-colour, monochrome) and, in tests, as the reference the strip path must match exactly.
pub fn develop_display_rgb16_whole(raw: &RawImage, look: &Look) -> Result<Option<ImageBuffer<Rgb<u16>, Vec<u16>>>, String> {
    let Some((mut picture, _)) = develop_unrefined(raw, look, false, true)? else { return Ok(None) };
    let (w, h) = (picture.width() as usize, picture.height() as usize);
    refine(&mut picture, w, h, look, capture_for(raw, look, false));
    Ok(Some(picture))
}

fn develop_whole_unrefined(raw: &RawImage, look: &Look) -> Result<Option<ImageBuffer<Rgb<u16>, Vec<u16>>>, String> {
    let steps = [
        ProcessingStep::Rescale, ProcessingStep::Demosaic, ProcessingStep::FujiRotate,
        ProcessingStep::CropActiveArea, ProcessingStep::CropDefault,
    ];
    let intermediate = RawDevelop::new_with(&steps).develop_intermediate(raw)
        .map_err(|error| format!("This RAW file could not be developed: {error}"))?;
    let Intermediate::ThreeColor(pixels) = intermediate else { return Ok(None) };
    let dim = pixels.dim();
    let (width, height) = (dim.w as u32, dim.h as u32);
    let transform = PixelTransform::new(raw, look);
    let mut out: Vec<u16> = vec![0; pixels.data.len() * 3];
    // Rows in parallel: every pixel is independent, so the result is identical to a serial pass.
    out.par_chunks_mut(dim.w * 3).zip(pixels.data.par_chunks(dim.w)).for_each(|(row_out, row_in)| transform.row(row_in, row_out));
    Ok(ImageBuffer::from_raw(width, height, out))
}

/// White balance, highlight rebuild, camera matrix, exposure, saturation, tone and the display curve, one pixel at a time.
struct PixelTransform { wb: [f32; 3], cam2rgb: [[f32; 3]; 3], gain: f32, look: Look, headroom: f32, tables: &'static SrgbTables }

impl PixelTransform {
    fn new(raw: &RawImage, look: &Look) -> Self {
        let headroom = highlight_headroom(raw);
        let look = with_highlight_headroom(look, headroom);
        Self { wb: wb_normalised(raw), cam2rgb: camera_to_srgb(raw), gain: 2f32.powf(look.baseline_ev), look, headroom, tables: srgb_tables() }
    }

    fn row(&self, row_in: &[[f32; 3]], row_out: &mut [u16]) {
        let (wb, cam2rgb, gain, look) = (self.wb, self.cam2rgb, self.gain, &self.look);
        // After Rescale each raw channel saturates at 1.0, so after white balance it saturates at wb[i].
        let clip = wb;
        for (x, dst) in row_out.chunks_exact_mut(3).take(row_in.len()).enumerate() {
            let c = highlight_colour(row_in, x, wb, clip, self.headroom);
            let lin = [
                cam2rgb[0][0] * c[0] + cam2rgb[0][1] * c[1] + cam2rgb[0][2] * c[2],
                cam2rgb[1][0] * c[0] + cam2rgb[1][1] * c[1] + cam2rgb[1][2] * c[2],
                cam2rgb[2][0] * c[0] + cam2rgb[2][1] * c[1] + cam2rgb[2][2] * c[2],
            ].map(|v| v * gain);
            let y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
            let lin = compress_gamut(lin.map(|v| y + (v - y) * look.saturation), y);
            let toned = tone(lin, look, self.tables);
            for (slot, v) in dst.iter_mut().zip(toned) {
                let display = contrast(encode_srgb(&self.tables.encode, v).clamp(0.0, 1.0), look.contrast);
                *slot = (display * 65535.0 + 0.5) as u16;
            }
        }
    }
}

// ---- Developing in strips -------------------------------------------------------------------------------------
//
// rawler's develop holds the whole frame several times over in 32-bit floats (scaled mosaic, demosaiced RGB, its
// cropped copy): about 1.9 GB for a 45-megapixel Z 8 frame in WebAssembly, too much for a phone. The strip path scales
// and demosaics a band of rows at a time, with overlap, using rawler's own scaling and PPG demosaic, and writes the
// finished rows straight into the output. It gives exactly the same numbers as the whole-frame path: PPG treats only
// the 3 pixels nearest its region's edge differently, and the overlap is far wider; strips start on even rows so the
// 2 x 2 colour pattern and black levels line up.

/// Output rows developed per strip.
const STRIP_ROWS: usize = 256;
/// Extra rows above and below each strip, discarded afterwards. Must be even and well over PPG's 3-pixel border.
const STRIP_OVERLAP: usize = 16;

struct StripPlan {
    /// The sensor's active area, in raw coordinates.
    active: Rect,
    /// The final picture, relative to the active area.
    crop: Rect,
    cfa: CFA,
}

/// Where the developed picture sits in the sensor's active area: its top-left corner (active-area pixels), the active
/// area's size and the picture's size. The same default crop rawler's develop and the strip path use.
pub fn picture_frame(raw: &RawImage) -> ((usize, usize), (usize, usize), (usize, usize)) {
    let full = Rect::new(Point::new(0, 0), Dim2::new(raw.width, raw.height));
    let active = raw.active_area.unwrap_or(full);
    let mut crop = raw.crop_area.or(raw.active_area).unwrap_or(full);
    if raw.active_area.is_some() {
        crop = crop.adapt(&active);
    }
    if crop.d == active.d || raw.crop_area.or(raw.active_area).is_none() {
        crop = Rect::new(Point::new(0, 0), active.d);
    }
    ((crop.p.x, crop.p.y), (active.d.w, active.d.h), (crop.d.w, crop.d.h))
}

/// When the strip path applies, and the exact active area and crop rawler's develop would use. None: use the whole frame.
fn strip_plan(raw: &RawImage) -> Option<StripPlan> {
    let RawPhotometricInterpretation::Cfa(config) = &raw.photometric else { return None };
    if raw.cpp != 1 || !config.cfa.is_rgb() || config.sensor != rawler::imgop::sensor::SensorType::Bayer || raw.fuji_rotation_width.is_some() {
        return None;
    }
    if !matches!(raw.data, RawImageData::Integer(_)) || raw.width < 16 || raw.height < 16 {
        return None;
    }
    let full = Rect::new(Point::new(0, 0), Dim2::new(raw.width, raw.height));
    let active = raw.active_area.unwrap_or(full);
    // As rawler's CropDefault: the default crop (or the active area), made relative to the active area, applied only when
    // its size differs from the active area's.
    let mut crop = raw.crop_area.or(raw.active_area).unwrap_or(full);
    if raw.active_area.is_some() {
        crop = crop.adapt(&active);
    }
    if crop.d == active.d || raw.crop_area.or(raw.active_area).is_none() {
        crop = Rect::new(Point::new(0, 0), active.d);
    }
    Some(StripPlan { active, crop, cfa: config.cfa.clone() })
}

/// Detect a broad area of sensor clipping surrounded by partially clipped samples, rather than
/// changing the As shot tone of every photo (or treating isolated specular points as overexposure).
/// Read one Bayer block per grid cell on the original, never on the region being rendered: a full
/// frame, a working preview and a detail tile must choose the same roll-off.
fn highlight_headroom(raw: &RawImage) -> f32 {
    let Some(plan) = strip_plan(raw) else { return 0.0; };
    let RawImageData::Integer(samples) = &raw.data else { return 0.0; };
    let left = plan.active.p.x + plan.crop.p.x;
    let top = plan.active.p.y + plan.crop.p.y;
    let (width, height) = (plan.crop.d.w, plan.crop.d.h);
    let step = ((width.max(height) / 128).max(2)) & !1;
    let black = raw.blacklevel.as_bayer_array();
    let white = raw.whitelevel.as_bayer_array();
    let (mut total, mut full, mut partial) = (0, 0, 0);
    for y in (top..top + height.saturating_sub(1)).step_by(step) {
        for x in (left..left + width.saturating_sub(1)).step_by(step) {
            let mut channel = [0.0f32; 3];
            let mut sites = [0; 3];
            for (dy, dx) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
                let c = plan.cfa.color_at(y + dy, x + dx);
                if c > 2 { return 0.0; }
                let i = (((y + dy) & 1) << 1) | ((x + dx) & 1);
                channel[c] += (samples[(y + dy) * raw.width + x + dx] as f32 - black[i]) / (white[i] - black[i]);
                sites[c] += 1;
            }
            let [r, g, b] = channel;
            if sites != [1, 2, 1] { return 0.0; }
            let [r, g, b] = [r, g * 0.5, b];
            let clipped = (r >= 0.99) as u32 + (g >= 0.99) as u32 + (b >= 0.99) as u32;
            full += (clipped == 3) as u32;
            partial += (clipped == 2 && r.min(g).min(b) < 0.90) as u32;
            total += 1;
        }
    }
    headroom_for_coverage(full, partial, total)
}

fn headroom_for_coverage(full: u32, partial: u32, total: u32) -> f32 {
    if total == 0 { return 0.0; }
    let share = full.min(partial) as f32 / total as f32;
    // Ramp in between 0.5 and 2 percent; don't flip the whole look on a single threshold.
    let t = ((share - 0.005) / 0.015).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn with_highlight_headroom(look: &Look, headroom: f32) -> Look {
    Look { shoulder_start: look.shoulder_start - (look.shoulder_start - 0.66).max(0.0) * headroom, ..*look }
}

// ---- Highlight headroom, for the recovery develop -----------------------------------------------------------------

/// The display value the recovery develop puts the frame's recorded highlights at: just under white, inside the
/// shoulder of `Look::for_camera_look`, so their texture is kept rather than rounded to 65535.
pub const RECOVERY_TARGET: f32 = 0.97;
/// The furthest a recovery develop lowers the exposure, in EV.
pub const RECOVERY_MAX_EV: f32 = 3.0;
/// The share of the picture (brightest first) allowed to sit above the target: the 99.9th percentile, so a few specular
/// glints don't darken everything.
const RECOVERY_PERCENTILE: f64 = 0.999;

/// How far to lower the baseline exposure (EV, 0 to -RECOVERY_MAX_EV, in steps of 1/8 EV) so this frame's recorded
/// highlights land at `RECOVERY_TARGET` instead of pure white under `look` (normally `Look::for_camera_look`).
///
/// The level read is each 2 x 2 sensor block's brightest white-balanced channel after highlight reconstruction (as the
/// develop would see it), at the 99.9th percentile of the frame, from a histogram in 1/64 EV steps: integer counts, so
/// the answer is the same on every platform and thread count. 0 when nothing recorded goes past white, or for sensors
/// the strip path doesn't read (X-Trans, four-colour, monochrome).
pub fn recovery_offset(raw: &RawImage, look: &Look) -> f32 {
    let Some(plan) = strip_plan(raw) else { return 0.0 };
    let RawImageData::Integer(samples) = &raw.data else { return 0.0 };
    let block = [plan.cfa.color_at(0, 0), plan.cfa.color_at(0, 1), plan.cfa.color_at(1, 0), plan.cfa.color_at(1, 1)];
    let mut counts = [0usize; 3];
    for c in block { if c > 2 { return 0.0 } counts[c] += 1; }
    if counts != [1, 2, 1] { return 0.0; }
    let (left, top) = (plan.active.p.x + plan.crop.p.x, plan.active.p.y + plan.crop.p.y);
    let (bw, bh) = (plan.crop.d.w / 2, plan.crop.d.h / 2);
    if bw == 0 || bh == 0 { return 0.0; }
    let black = raw.blacklevel.as_bayer_array();
    let white = raw.whitelevel.as_bayer_array();
    let wb = wb_normalised(raw);
    let headroom = highlight_headroom(raw);
    let look = with_highlight_headroom(look, headroom);
    let site = |x: usize, y: usize| -> f32 {
        let i = ((y & 1) << 1) | (x & 1);
        let v = samples[y * raw.width + x] as f32 - black[i];
        if v.is_sign_negative() { 0.0 } else { v / (white[i] - black[i]) }
    };
    // Histogram of log2(peak) from -8 to +4 EV in 1/64 EV bins.
    const BINS: usize = 12 * 64;
    let rows: Vec<Vec<u32>> = (0..bh).into_par_iter().map(|by| {
        let mut hist = vec![0u32; BINS];
        let y = top + by * 2;
        for bx in 0..bw {
            let x = left + bx * 2;
            let mut sum = [0f32; 3];
            for (dy, dx) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
                sum[plan.cfa.color_at(y + dy, x + dx)] += site(x + dx, y + dy);
            }
            let c = reconstruct_highlights([sum[0] * wb[0], sum[1] * 0.5 * wb[1], sum[2] * wb[2]], wb, headroom);
            let peak = c[0].max(c[1]).max(c[2]);
            if peak > 0.0 {
                let bin = ((peak.log2() + 8.0) * 64.0).floor();
                hist[(bin.max(0.0) as usize).min(BINS - 1)] += 1;
            }
        }
        hist
    }).collect();
    let mut hist = vec![0u64; BINS];
    for row in rows { for (h, v) in hist.iter_mut().zip(row) { *h += v as u64; } }
    let total: u64 = hist.iter().sum();
    if total == 0 { return 0.0; }
    let want = (total as f64 * RECOVERY_PERCENTILE).ceil() as u64;
    let mut run = 0u64;
    let mut level_log2 = 4.0f32;
    for (i, h) in hist.iter().enumerate() {
        run += h;
        if run >= want { level_log2 = (i as f32 + 1.0) / 64.0 - 8.0; break; }
    }
    // The develop multiplies by 2^baseline_ev; the shoulder (from look.shoulder_start) reaches RECOVERY_TARGET at this
    // display value, i.e. this linear level.
    let k = look.shoulder_start;
    let x = if RECOVERY_TARGET <= k { RECOVERY_TARGET } else { k - (1.0 - k) * (1.0 - (RECOVERY_TARGET - k) / (1.0 - k)).ln() };
    let target_linear = srgb_to_linear(x);
    let ev = target_linear.log2() - (level_log2 + look.baseline_ev);
    // Only ever darker, at most RECOVERY_MAX_EV, in 1/8 EV steps (so the recorded value is stable and readable).
    (ev.clamp(-RECOVERY_MAX_EV, 0.0) * 8.0).round() / 8.0
}

fn develop_in_strips(raw: &RawImage, look: &Look, plan: &StripPlan) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
    let RawImageData::Integer(samples) = &raw.data else { unreachable!("checked in strip_plan") };
    let (width, height) = (plan.crop.d.w, plan.crop.d.h);
    let transform = PixelTransform::new(raw, look);
    let black = raw.blacklevel.as_bayer_array();
    let white = raw.whitelevel.as_bayer_array();
    let ppg = PPGDemosaic::new();
    let colours = match &raw.photometric { RawPhotometricInterpretation::Cfa(config) => config.colors.clone(), _ => unreachable!() };
    let active_top = plan.active.p.y;
    let active_bottom = plan.active.p.y + plan.active.d.h;
    let mut out: Vec<u16> = vec![0; width * height * 3];
    // Each strip is independent, so strips can run in parallel where there are threads; the result is identical.
    out.par_chunks_mut(STRIP_ROWS * width * 3).enumerate().for_each(|(index, band)| {
        let first = index * STRIP_ROWS; // first output row of this strip
        let rows = band.len() / (width * 3);
        // The same rows in raw coordinates, then widened by the overlap, kept inside the active area, starting on an even
        // row and covering an even number of rows (rawler scales two rows at a time).
        let wanted_top = active_top + plan.crop.p.y + first;
        let wanted_bottom = wanted_top + rows;
        let top = wanted_top.saturating_sub(STRIP_OVERLAP).max(active_top) & !1;
        let mut bottom = (wanted_bottom + STRIP_OVERLAP).min(active_bottom);
        if (bottom - top) % 2 == 1 && bottom < raw.height { bottom += 1; }
        let strip_rows = bottom - top;
        let mut scaled: Vec<f32> = samples[top * raw.width..bottom * raw.width].iter().map(|&v| v as f32).collect();
        correct_blacklevel_cfa(&mut scaled, raw.width, strip_rows, &black, &white);
        let pixels = PixF32::new_with(scaled, raw.width, strip_rows);
        // The demosaic region: the active area's columns, and the rows of this strip that lie inside the active area.
        let roi_top = top.max(active_top);
        let roi_bottom = bottom.min(active_bottom);
        let roi = Rect::new(Point::new(plan.active.p.x, roi_top - top), Dim2::new(plan.active.d.w, roi_bottom - roi_top));
        let rgb = crate::stage_timing::time(" ·ppg", || ppg.demosaic(&pixels, &plan.cfa, &colours, roi));
        crate::stage_timing::time(" ·pixel transform", || for row in 0..rows {
            let in_roi = wanted_top + row - roi_top;
            let line = &rgb.pixels()[in_roi * plan.active.d.w + plan.crop.p.x..][..width];
            transform.row(line, &mut band[row * width * 3..(row + 1) * width * 3]);
        });
    });
    ImageBuffer::from_raw(width as u32, height as u32, out).expect("buffer sized to the picture")
}

// ---- A region at full size, for the detail view ----------------------------------------------------------------
//
// At 100% the screen shows a few megapixels of a 45-megapixel frame, so the detail view develops only that part (the
// viewport and the subject, with room around them; `develop::develop_rgb16_region`). The strip path's own scaling,
// demosaic and per-pixel colour run on the region's rows and columns, widened by the same overlap, so the region is the
// same numbers as the whole develop cut to it.

/// Columns added on each side of a region before demosaicing, discarded afterwards (as `STRIP_OVERLAP` for rows).
const REGION_COLUMN_OVERLAP: usize = 16;

/// The developed picture's region `(x, y, w, h)` (picture coordinates, before orientation), before refining: exactly the
/// whole strip develop's pixels there. None where the strip path doesn't apply (the caller develops the whole frame).
pub fn develop_region_unrefined(raw: &RawImage, look: &Look, region: (usize, usize, usize, usize)) -> Result<Option<ImageBuffer<Rgb<u16>, Vec<u16>>>, String> {
    validate_colour_metadata(raw)?;
    let Some(plan) = strip_plan(raw) else { return Ok(None) };
    let RawImageData::Integer(samples) = &raw.data else { unreachable!("checked in strip_plan") };
    let (rx, ry, rw, rh) = region;
    if rw == 0 || rh == 0 || rx + rw > plan.crop.d.w || ry + rh > plan.crop.d.h {
        return Err("The detail region is outside the picture.".into());
    }
    let transform = PixelTransform::new(raw, look);
    let black = raw.blacklevel.as_bayer_array();
    let white = raw.whitelevel.as_bayer_array();
    let ppg = PPGDemosaic::new();
    let colours = match &raw.photometric { RawPhotometricInterpretation::Cfa(config) => config.colors.clone(), _ => unreachable!() };
    let active_top = plan.active.p.y;
    let active_bottom = plan.active.p.y + plan.active.d.h;
    let active_left = plan.active.p.x;
    let active_right = plan.active.p.x + plan.active.d.w;
    // The region's columns in raw coordinates, widened by the overlap, kept inside the active area, starting on an even
    // column so the colour pattern lines up as in the strip path.
    let wanted_left = active_left + plan.crop.p.x + rx;
    let left = wanted_left.saturating_sub(REGION_COLUMN_OVERLAP).max(active_left) & !1;
    let left = left.max(active_left);
    let right = (wanted_left + rw + REGION_COLUMN_OVERLAP).min(active_right);
    let mut out: Vec<u16> = vec![0; rw * rh * 3];
    out.par_chunks_mut(STRIP_ROWS * rw * 3).enumerate().for_each(|(index, band)| {
        let first = ry + index * STRIP_ROWS;
        let rows = band.len() / (rw * 3);
        let wanted_top = active_top + plan.crop.p.y + first;
        let wanted_bottom = wanted_top + rows;
        let top = wanted_top.saturating_sub(STRIP_OVERLAP).max(active_top) & !1;
        let mut bottom = (wanted_bottom + STRIP_OVERLAP).min(active_bottom);
        if (bottom - top) % 2 == 1 && bottom < raw.height { bottom += 1; }
        let strip_rows = bottom - top;
        let mut scaled: Vec<f32> = samples[top * raw.width..bottom * raw.width].iter().map(|&v| v as f32).collect();
        correct_blacklevel_cfa(&mut scaled, raw.width, strip_rows, &black, &white);
        let pixels = PixF32::new_with(scaled, raw.width, strip_rows);
        let roi_top = top.max(active_top);
        let roi_bottom = bottom.min(active_bottom);
        let roi = Rect::new(Point::new(left, roi_top - top), Dim2::new(right - left, roi_bottom - roi_top));
        let rgb = ppg.demosaic(&pixels, &plan.cfa, &colours, roi);
        for row in 0..rows {
            let in_roi = wanted_top + row - roi_top;
            let line = &rgb.pixels()[in_roi * (right - left) + (wanted_left - left)..][..rw];
            transform.row(line, &mut band[row * rw * 3..(row + 1) * rw * 3]);
        }
    });
    Ok(ImageBuffer::from_raw(rw as u32, rh as u32, out))
}

/// Colour noise reduction and capture sharpening on a full-size picture or a region of one, as the full develop runs
/// them. On a region, the noise is read from the region itself (close to the whole frame's on a region this size, but
/// not the same numbers).
pub fn refine_full_size(image: &mut ImageBuffer<Rgb<u16>, Vec<u16>>, raw: &RawImage, look: &Look, noise: Option<&RefineNoise>) {
    let (w, h) = (image.width() as usize, image.height() as usize);
    refine_with(image, w, h, look, capture_for(raw, look, false), noise);
}

// ---- Half size, for the screen and for editing copies -----------------------------------------------------------
//
// The background develop after import only feeds a screen-size review copy (at most 2,200 px) and a thumbnail, and the
// editor's working copy is 2,560 px, so developing all 45 megapixels and throwing them away cost a Nikon Z 8 frame about
// 24 s on a 16-thread laptop and over 100 s on one thread (the browser). Each 2 x 2 Bayer block holds one red, two green
// and one blue photosite: taking them as one RGB pixel (dcraw's "half size", red and blue read at the block's centre)
// needs no demosaic and gives a picture a quarter the size, still about 4,100 px wide. Every later step is the same as
// the full develop (white balance, highlights, camera matrix, tone, lens geometry, refine, the camera's look), set for
// this size where it works in pixels: colour noise reduction over the same area of the scene (`Capture::colour_step`)
// and capture sharpening for the binned blur (`HALF_CAPTURE_SCALE`). Noise is read from this picture itself, so the
// lower noise of binned blocks is what colour and luminance noise reduction see. Tests (`half_develop` below) hold it to
// the full develop shrunk by half. Full-size develops (detail views, export) are unchanged.

/// The developed picture at half the sensor's width and height, for the screen. Falls back to the full develop for
/// sensors the strip path doesn't cover (X-Trans, four-colour, monochrome, Fuji rotation).
pub fn develop_display_rgb16_half(raw: &RawImage, look: &Look) -> Result<Option<ImageBuffer<Rgb<u16>, Vec<u16>>>, String> {
    develop_display_rgb16_with(raw, look, true, |_, _| {})
}

/// The half-size picture before refining, or None where the half-size path doesn't apply (the caller then develops
/// at full size).
fn develop_half_unrefined(raw: &RawImage, look: &Look) -> Option<ImageBuffer<Rgb<u16>, Vec<u16>>> {
    let plan = strip_plan(raw)?;
    let RawImageData::Integer(samples) = &raw.data else { unreachable!("checked in strip_plan") };
    // Each site's colour must be red, green or blue (0, 1, 2), and each 2 x 2 block must hold all three.
    let block = [plan.cfa.color_at(0, 0), plan.cfa.color_at(0, 1), plan.cfa.color_at(1, 0), plan.cfa.color_at(1, 1)];
    let mut counts = [0usize; 3];
    for c in block { if c > 2 { return None } counts[c] += 1; }
    if counts != [1, 2, 1] { return None; }
    let left = plan.active.p.x + plan.crop.p.x;
    let top = plan.active.p.y + plan.crop.p.y;
    let (width, height) = (plan.crop.d.w / 2, plan.crop.d.h / 2);
    if width == 0 || height == 0 { return None; }
    let black = raw.blacklevel.as_bayer_array();
    let white = raw.whitelevel.as_bayer_array();
    // Black level and scale per position in the 2 x 2 pattern, as rawler's Rescale (correct_blacklevel_cfa) applies them.
    let site = |x: usize, y: usize| -> f32 {
        let i = ((y & 1) << 1) | (x & 1);
        let v = samples[y * raw.width + x] as f32 - black[i];
        if v.is_sign_negative() { 0.0 } else { v / (white[i] - black[i]) }
    };
    // Red and blue read at the block's centre, not at their own site. Their one site per block sits half a sensor pixel
    // off the centre in opposite directions, so taken as they are, red and blue edges landed 0.7 px apart (full size)
    // and every fine edge got a colour fringe the full develop doesn't have (Sony A7 IV sample, dense foliage: ΔE 3.9 per
    // pixel against the full develop shrunk). Bilinear between the four nearest sites of that colour (weights 9, 3, 3, 1
    // over 16) puts them where the green pair already is. Sites outside the picture's area fall back to the nearer one.
    let (x_end, y_end) = (left + 2 * width, top + 2 * height);
    let centred = |sx: usize, sy: usize, dx: usize, dy: usize| -> f32 {
        // The centre is half a pixel forward of a site at offset 0 in its block and half a pixel back from one at offset
        // 1, so the second site along each axis is the same colour's next site beyond the centre: 2 forward or 2 back.
        let beyond = |s: usize, offset: usize, start: usize, end: usize| -> usize {
            let o = if offset == 0 { Some(s + 2) } else { s.checked_sub(2) };
            o.filter(|&o| o >= start && o < end).unwrap_or(s)
        };
        let (ox, oy) = (beyond(sx, dx, left, x_end), beyond(sy, dy, top, y_end));
        (9.0 * site(sx, sy) + 3.0 * site(ox, sy) + 3.0 * site(sx, oy) + site(ox, oy)) / 16.0
    };
    let transform = PixelTransform::new(raw, look);
    let mut out: Vec<u16> = vec![0; width * height * 3];
    out.par_chunks_mut(width * 3).enumerate().for_each(|(row, dst)| {
        let y = top + row * 2;
        let mut line = vec![[0f32; 3]; width];
        for (col, pixel) in line.iter_mut().enumerate() {
            let x = left + col * 2;
            let mut sum = [0f32; 3];
            for (dy, dx) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
                let c = plan.cfa.color_at(y + dy, x + dx);
                sum[c] += if c == 1 { site(x + dx, y + dy) } else { centred(x + dx, y + dy, dx, dy) };
            }
            *pixel = [sum[0], sum[1] * 0.5, sum[2]];
        }
        transform.row(&line, dst);
    });
    ImageBuffer::from_raw(width as u32, height as u32, out)
}

// ---- Chroma noise reduction and capture sharpening ------------------------------------------------------------
//
// Colour noise (red/green/blue speckle in shadows and skies) is removed with a *fast guided filter*: chroma is
// smoothed at half resolution, but only where the luminance is flat, so colour edges that follow real detail
// (an orange breast against grey feathers) stay put. Then capture sharpening (below) restores the detail the lens and
// sensor blurred, and smooths luminance only where there is nothing but noise.

const R709: f32 = 0.2126;
const G709: f32 = 0.7152;
const B709: f32 = 0.0722;

/// Mean over a (2r+1)^2 window, edges clamped. Separable running sums, rows in parallel then columns.
fn box_mean(src: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let mut tmp = vec![0f32; src.len()];
    tmp.par_chunks_mut(w).zip(src.par_chunks(w)).for_each(|(dst, row)| window_mean_row(row, dst, r));
    let mut out = vec![0f32; src.len()];
    // Whole rows added in turn (vectorised), each pixel's sum still in the same order from zero.
    out.par_chunks_mut(w).enumerate().for_each(|(y, dst)| {
        let (a, b) = (y.saturating_sub(r), (y + r).min(h - 1));
        let n = (b - a + 1) as f32;
        for yy in a..=b {
            for (d, s) in dst.iter_mut().zip(&tmp[yy * w..(yy + 1) * w]) { *d += s; }
        }
        dst.iter_mut().for_each(|d| *d /= n);
    });
    out
}

/// Each value of `row` averaged with its neighbours up to `r` away (fewer at the ends), into `dst`. The interior is
/// summed one offset at a time over the whole row, which vectorises; each pixel's sum still runs left to right from zero,
/// so the same numbers to the last bit as summing each window on its own.
fn window_mean_row(row: &[f32], dst: &mut [f32], r: usize) {
    let w = row.len();
    let edge = |x: usize| { let (a, b) = (x.saturating_sub(r), (x + r).min(w - 1)); row[a..=b].iter().sum::<f32>() / (b - a + 1) as f32 };
    if w > 2 * r {
        let inner = &mut dst[r..w - r];
        inner.fill(0.0);
        for i in 0..=2 * r {
            for (d, s) in inner.iter_mut().zip(&row[i..i + w - 2 * r]) { *d += s; }
        }
        let n = (2 * r + 1) as f32;
        inner.iter_mut().for_each(|d| *d /= n);
        for x in (0..r).chain(w - r..w) { dst[x] = edge(x); }
    } else {
        for x in 0..w { dst[x] = edge(x); }
    }
}

/// Guided filter coefficients (a, b) so that `a * guide + b` is `p` smoothed wherever `guide` is flat. `eps` gives the
/// smoothing level for a window's mean guide value (brightness), so it can follow the noise at that brightness.
fn guided_coefficients(guide: &[f32], p: &[f32], w: usize, h: usize, r: usize, eps: impl Fn(f32) -> f32 + Sync) -> (Vec<f32>, Vec<f32>) {
    let mean_i = box_mean(guide, w, h, r);
    let mean_p = box_mean(p, w, h, r);
    let ii: Vec<f32> = guide.par_iter().map(|v| v * v).collect();
    let ip: Vec<f32> = guide.par_iter().zip(p.par_iter()).map(|(a, b)| a * b).collect();
    let corr_ii = box_mean(&ii, w, h, r);
    let corr_ip = box_mean(&ip, w, h, r);
    let (mut a, mut b) = (vec![0f32; p.len()], vec![0f32; p.len()]);
    a.par_iter_mut().zip(b.par_iter_mut()).enumerate().for_each(|(i, (ai, bi))| {
        let var = corr_ii[i] - mean_i[i] * mean_i[i];
        let cov = corr_ip[i] - mean_i[i] * mean_p[i];
        *ai = cov / (var + eps(mean_i[i]));
        *bi = mean_p[i] - *ai * mean_i[i];
    });
    (box_mean(&a, w, h, r), box_mean(&b, w, h, r))
}

/// The guided filter's smoothing level, in multiples of the measured luminance noise: a flat area whose brightness
/// varies only by noise then counts as flat, so its colour is smoothed.
const NOISE_TO_EPS: f32 = 2.5;
/// Above this luminance noise (display scale, half resolution) the colour is smoothed over a wider area: high-ISO colour
/// noise forms blotches larger than the usual window.
const WIDE_CHROMA_NOISE: f32 = 0.012;
/// At or below this luminance noise (a clean low-ISO photo) the colour is smoothed only over a small window: there is
/// little colour noise, and a wide window averaged the colour of neighbouring leaves into painterly patches.
const FINE_CHROMA_NOISE: f32 = 0.004;
/// The smallest smoothing level, as a luminance spread (display scale): texture weaker than this counts as flat.
const MIN_CHROMA_EPS: f32 = 0.008;

/// Brightness bins of the noise profile (display luminance), and the block size it reads, at half resolution.
const PROFILE_BINS: usize = 8;
const PROFILE_BLOCK: usize = 8;
/// The share of each bin's blocks, quietest first, the noise is read from: the flat ones (sky, water, out-of-focus
/// background), not texture.
const PROFILE_QUIET_SHARE: f32 = 0.2;
/// On pure noise, the median of the quietest fifth of 8 x 8 block readings is this fraction of the true noise (the
/// readings scatter, and the quietest are the low ones). Measured on synthetic noise (`the_flat_block_noise_reading_*`).
const PROFILE_QUIET_READS: f32 = 0.89;
/// No brightness bin reads more than this many times the whole picture's quietest blocks.
const PROFILE_MAX_SPREAD: f32 = 3.0;

/// Luminance noise of a half-resolution plane, per brightness, read only where the picture is flat.
///
/// The old reading took the median of every sample's difference from its four neighbours over the whole frame. On a
/// low-ISO photo full of leaves that measured the leaves: the Nikon Z 8 sample (ISO 64, 63 to 74% foliage) read 0.016 to
/// 0.019, above `WIDE_CHROMA_NOISE`, so its colour was smoothed over a 34 px window as if it were ISO 10000, the sky took
/// the colour of the trees (hue 31 degrees off the camera's) and foliage went painterly. Now, like own denoise's blind
/// noise model: the plane is cut into 8 x 8 blocks, each block's noise is the RMS of that difference, blocks are binned
/// by brightness (clipped ones left out), and each bin reads the median of its quietest fifth, corrected for the
/// quietest being the low readings. A bin with too few blocks takes its nearest neighbour's reading. Returns None when
/// the picture is too small to read.
fn flat_noise_profile(plane: &[f32], w: usize, h: usize) -> Option<[f32; PROFILE_BINS]> {
    flat_noise_profile_of(plane, &[plane], w, h)
}

/// The same reading for any planes (the noise of `planes`, RMS over them), binned by the brightness of `plane`.
fn flat_noise_profile_of(plane: &[f32], planes: &[&[f32]], w: usize, h: usize) -> Option<[f32; PROFILE_BINS]> {
    let b = PROFILE_BLOCK;
    if w < b + 2 || h < b + 2 { return None; }
    let (bw, bh) = ((w - 2) / b, (h - 2) / b);
    let reads: Vec<(usize, f32)> = (0..bw * bh).into_par_iter().filter_map(|k| {
        let (x0, y0) = (1 + (k % bw) * b, 1 + (k / bw) * b);
        let (mut sum, mut sq, mut lo, mut hi) = (0f32, 0f32, f32::MAX, f32::MIN);
        for y in y0..y0 + b {
            for x in x0..x0 + b {
                let c = plane[y * w + x];
                sum += c; lo = lo.min(c); hi = hi.max(c);
                for q in planes {
                    let d = q[y * w + x] - (q[y * w + x - 1] + q[y * w + x + 1] + q[(y - 1) * w + x] + q[(y + 1) * w + x]) / 4.0;
                    sq += d * d;
                }
            }
        }
        // Clipped blocks read no noise at all.
        if lo <= 0.002 || hi >= 0.998 { return None; }
        let mean = sum / (b * b) as f32;
        let bin = ((mean * PROFILE_BINS as f32) as usize).min(PROFILE_BINS - 1);
        // A sample minus the mean of four independent ones has 1.25 times the variance of one.
        Some((bin, (sq / (b * b * planes.len()) as f32 / 1.25).sqrt()))
    }).collect();
    let quiet = |mut v: Vec<f32>| -> Option<f32> {
        if v.len() < 3 { return None; }
        v.sort_by(f32::total_cmp);
        let q = &v[..((v.len() as f32 * PROFILE_QUIET_SHARE) as usize).max(3)];
        Some(q[q.len() / 2] / PROFILE_QUIET_READS)
    };
    let bins: Vec<Option<f32>> = (0..PROFILE_BINS).map(|k| quiet(reads.iter().filter(|r| r.0 == k).map(|r| r.1).collect())).collect();
    let all = quiet(reads.iter().map(|r| r.1).collect())?;
    Some(std::array::from_fn(|k| {
        // The nearest bin with a reading, else the whole picture's. A brightness where the photo has no flat area at all
        // (leaves from edge to edge) still reads its texture, so no bin may read more than `PROFILE_MAX_SPREAD` times the
        // whole picture's quietest blocks: noise changes with brightness, but not by that much.
        let v = (0..PROFILE_BINS).filter_map(|j| bins[j].map(|v| (k.abs_diff(j), v))).min_by_key(|p| p.0).map(|p| p.1).unwrap_or(all);
        v.min(all * PROFILE_MAX_SPREAD)
    }))
}

/// Colour detail is kept only where it is this many times the colour noise measured at that brightness (so random
/// clusters of noise are not mistaken for detail).
const CHROMA_NOISE_MARGIN: f32 = 1.5;

/// What the guided filter took away from the colour, kept where it is clearly more than noise.
///
/// The guided filter predicts colour from brightness inside each window, so any colour that doesn't follow brightness
/// is averaged away: a yellow-green leaf beside a blue-green one at the same brightness came out as one muddy green
/// (painterly foliage on the Nikon Z 8 sample at 100%). Colour noise is small and random; real colour detail is larger.
/// So, as a Wiener filter would: per half-size pixel, the share kept is 1 - (expected colour noise)^2 / (local energy of
/// what was taken away), over a 3 x 3 neighbourhood, between 0 (only noise was removed) and 1 (it was all detail, kept).
/// A noisy photo's speckle is removed as before; a clean photo keeps its colour detail.
///
/// The colour planes given are the half-size ones after a 3 x 3 median: single-pixel false colour from demosaicing (the
/// magenta and cyan dots a Bayer sensor leaves on fine leaves and twigs, which the camera's JPEG doesn't show) is not
/// detail to keep, while a leaf's colour, several pixels across, survives the median. Returns the kept part of the colour
/// (blue and red differences) at half size.
fn colour_kept(yh: &[f32], taken: &[(f32, f32)], w: usize, h: usize, noise: impl Fn(f32) -> f32 + Sync) -> (Vec<f32>, Vec<f32>) {
    let energy: Vec<f32> = taken.par_iter().map(|(db, dr)| (db * db + dr * dr) / 2.0).collect();
    let energy = box_mean(&energy, w, h, 1);
    let brightness = box_mean(yh, w, h, 1);
    let kept: Vec<f32> = energy.par_iter().zip(brightness.par_iter()).map(|(&e, &l)| {
        let n = noise(l);
        if e <= 0.0 { 0.0 } else { (1.0 - n * n / e).max(0.0) }
    }).collect();
    // Smoothed once more so the share changes gradually.
    let kept = box_mean(&kept, w, h, 1);
    (0..w * h).into_par_iter().map(|i| (kept[i] * taken[i].0, kept[i] * taken[i].1)).unzip()
}

/// What the guided filter takes away from each colour plane (blue and red differences), per half-size pixel.
fn colour_taken(yh: &[f32], cb: &[f32], cr: &[f32], (ab, bb): (&[f32], &[f32]), (ar, br): (&[f32], &[f32])) -> Vec<(f32, f32)> {
    (0..yh.len()).into_par_iter().map(|i| (cb[i] - (ab[i] * yh[i] + bb[i]), cr[i] - (ar[i] * yh[i] + br[i]))).collect()
}

/// A block counts as flat for the colour noise reading when its luminance noise is within this many times the
/// luminance noise measured at its brightness (a block of pure noise reads within about 10% of it).
const FLAT_BLOCK_LUMA: f32 = 1.3;

/// Colour noise at every scale the guided filter removes, per brightness: the RMS of what it took away from the colour
/// (`colour_taken`) on blocks whose luminance holds only noise, median over those blocks.
///
/// The fine reading (`flat_noise_profile_of` on the colour planes: each sample against its four neighbours) sees only
/// the finest colour noise. At high ISO the colour noise is not fine: demosaicing and the camera's own processing
/// leave it in blotches 4 to 8 px across (2 to 4 at half size), whose neighbouring samples are nearly equal. The fine
/// reading measured a fraction of their strength, so `colour_kept` took the blotches for colour detail and put them
/// back (owner's ISO 2000 frame: purple and green blotches across sky and water while the luminance was clean). On a
/// block whose luminance is flat there is no detail for the colour to follow, so everything the guided filter took
/// away there is noise, whatever its scale. Returns None when no block is flat enough to read.
fn residual_noise_profile(yh: &[f32], luma_profile: &[f32; PROFILE_BINS], taken: &[(f32, f32)], w: usize, h: usize) -> Option<[f32; PROFILE_BINS]> {
    let b = PROFILE_BLOCK;
    if w < b + 2 || h < b + 2 { return None; }
    let (bw, bh) = ((w - 2) / b, (h - 2) / b);
    let reads: Vec<(usize, f32)> = (0..bw * bh).into_par_iter().filter_map(|k| {
        let (x0, y0) = (1 + (k % bw) * b, 1 + (k / bw) * b);
        let (mut sum, mut sq, mut colour, mut lo, mut hi) = (0f32, 0f32, 0f32, f32::MAX, f32::MIN);
        for y in y0..y0 + b {
            for x in x0..x0 + b {
                let i = y * w + x;
                let c = yh[i];
                sum += c; lo = lo.min(c); hi = hi.max(c);
                let d = c - (yh[i - 1] + yh[i + 1] + yh[i - w] + yh[i + w]) / 4.0;
                sq += d * d;
                colour += (taken[i].0 * taken[i].0 + taken[i].1 * taken[i].1) / 2.0;
            }
        }
        if lo <= 0.002 || hi >= 0.998 { return None; }
        let n = (b * b) as f32;
        let mean = sum / n;
        let luma_noise = (sq / n / 1.25).sqrt();
        (luma_noise <= FLAT_BLOCK_LUMA * profile_at(luma_profile, mean)).then(|| (((mean * PROFILE_BINS as f32) as usize).min(PROFILE_BINS - 1), (colour / n).sqrt()))
    }).collect();
    let median = |mut v: Vec<f32>| -> Option<f32> {
        if v.len() < 3 { return None; }
        v.sort_by(f32::total_cmp);
        Some(v[v.len() / 2])
    };
    let bins: Vec<Option<f32>> = (0..PROFILE_BINS).map(|k| median(reads.iter().filter(|r| r.0 == k).map(|r| r.1).collect())).collect();
    let all = median(reads.iter().map(|r| r.1).collect())?;
    Some(std::array::from_fn(|k| {
        let v = (0..PROFILE_BINS).filter_map(|j| bins[j].map(|v| (k.abs_diff(j), v))).min_by_key(|p| p.0).map(|p| p.1).unwrap_or(all);
        v.min(all * PROFILE_MAX_SPREAD)
    }))
}

/// 3 x 3 median of a plane (edges clamped).
fn median3(src: &[f32], w: usize, h: usize) -> Vec<f32> {
    let mut out = vec![0f32; src.len()];
    out.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        let rows = [y.saturating_sub(1), y, (y + 1).min(h - 1)];
        for (x, slot) in row.iter_mut().enumerate() {
            let cols = [x.saturating_sub(1), x, (x + 1).min(w - 1)];
            let mut v = [0f32; 9];
            for (k, (yy, xx)) in rows.iter().flat_map(|&yy| cols.iter().map(move |&xx| (yy, xx))).enumerate() { v[k] = src[yy * w + xx]; }
            *slot = median9(v);
        }
    });
    out
}

/// The median of nine values by a fixed sorting network (Paeth's, as in Devillard's opt_med9): the same value a sort
/// gives, without the general-purpose selection's branches. It runs on every pixel of two planes in colour noise
/// reduction (single-threaded, Nikon Z 8 sample at half size: the colour step went from about 5.3 s to 3.6 s).
fn median9(mut p: [f32; 9]) -> f32 {
    let mut s = |a: usize, b: usize| if p[a] > p[b] { p.swap(a, b) };
    s(1, 2); s(4, 5); s(7, 8); s(0, 1); s(3, 4); s(6, 7); s(1, 2); s(4, 5); s(7, 8);
    s(0, 3); s(5, 8); s(4, 7); s(3, 6); s(1, 4); s(2, 5); s(4, 7); s(4, 2); s(6, 4); s(4, 2);
    p[4]
}

/// The profile's reading at brightness `l` (linear between bin centres).
fn profile_at(profile: &[f32; PROFILE_BINS], l: f32) -> f32 {
    let t = (l.clamp(0.0, 1.0) * PROFILE_BINS as f32 - 0.5).clamp(0.0, (PROFILE_BINS - 1) as f32);
    let k = (t as usize).min(PROFILE_BINS - 2);
    let f = t - k as f32;
    profile[k] * (1.0 - f) + profile[k + 1] * f
}

/// The picture's overall noise for choosing the window: the median over the profile's bins.
fn profile_typical(profile: &[f32; PROFILE_BINS]) -> f32 {
    let mut v = *profile;
    v.sort_by(f32::total_cmp);
    v[PROFILE_BINS / 2]
}

/// Denoise chroma and sharpen luminance in place on 16-bit display RGB.
fn refine(rgb: &mut [u16], w: usize, h: usize, look: &Look, capture: Capture) {
    refine_with(rgb, w, h, look, capture, None);
}

/// The noise `refine` reads from a photo: per brightness, for colour noise reduction (the luminance's flat-block noise and
/// the colour planes' own) and for capture sharpening (`CaptureSharpening::noise_profile`). Read once on the whole frame
/// and handed to the refine of each region (`develop::develop_rgb16_region`), every part of a photo is treated alike.
#[derive(Clone, Debug, PartialEq)]
pub struct RefineNoise {
    pub luma: [f32; PROFILE_BINS],
    pub colour: [f32; PROFILE_BINS],
    pub capture: [[f32; NOISE_BINS]; 3],
}

impl RefineNoise {
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut out = b"KRN1".to_vec();
        for v in self.luma.iter().chain(&self.colour).chain(self.capture.iter().flatten()) { out.extend_from_slice(&v.to_le_bytes()); }
        out
    }

    pub fn from_bytes(bytes: &[u8]) -> Option<RefineNoise> {
        let body = bytes.strip_prefix(b"KRN1")?;
        if body.len() != 4 * (2 * PROFILE_BINS + 3 * NOISE_BINS) { return None; }
        let v: Vec<f32> = body.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
        if !v.iter().all(|x| x.is_finite()) { return None; }
        let luma = std::array::from_fn(|k| v[k]);
        let colour = std::array::from_fn(|k| v[PROFILE_BINS + k]);
        let at = 2 * PROFILE_BINS;
        let capture = std::array::from_fn(|b| std::array::from_fn(|k| v[at + b * NOISE_BINS + k]));
        Some(RefineNoise { luma, colour, capture })
    }
}

/// The tiles (x, y, w, h) capture sharpening reads its noise on, in a w x h picture: about 48 of 128 px, spread over it.
pub fn capture_noise_tiles(w: usize, h: usize) -> Vec<(usize, usize, usize, usize)> {
    let size = 128.min(w).min(h).max(1);
    let (nx, ny) = ((w / size).max(1), (h / size).max(1));
    let step = ((nx * ny) as f32 / 48.0).sqrt().ceil().max(1.0) as usize;
    (0..ny).step_by(step).flat_map(|ty| (0..nx).step_by(step).map(move |tx| (tx * size, ty * size)))
        .map(|(x0, y0)| (x0, y0, size.min(w - x0), size.min(h - y0))).collect()
}

/// Capture sharpening's noise for a full-size `frame`, read on the pictures of exactly its tiles (`capture_noise_tiles`,
/// each developed as in the full develop): the same numbers the whole picture gives.
pub fn capture_noise_from_tiles(raw: &RawImage, look: &Look, frame: (usize, usize), tiles: &[((usize, usize, usize, usize), ImageBuffer<Rgb<u16>, Vec<u16>>)]) -> [[f32; NOISE_BINS]; 3] {
    let capture = capture_for(raw, look, false);
    let off = [[1e-5; NOISE_BINS]; 3];
    if !(look.sharpen > 0.0 || look.flat_smoothing > 0.0 || look.luma_denoise > 0.0) { return off; }
    let sharpening = CaptureSharpening::new(&[], frame.0, frame.1, look, capture, Some(off));
    let lumas: Vec<(usize, usize, usize, usize, Vec<f32>)> = tiles.iter().map(|((x, y, w, h), picture)| {
        let raw = picture.as_raw();
        let l = (0..w * h).map(|i| R709 * raw[i * 3] as f32 / 65535.0 + G709 * raw[i * 3 + 1] as f32 / 65535.0 + B709 * raw[i * 3 + 2] as f32 / 65535.0).collect();
        (*x, *y, *w, *h, l)
    }).collect();
    sharpening.noise_profile_of_tiles(&lumas)
}

/// Read the noise `refine` would read on this full-size picture (or the part of one it is measured on).
pub fn refine_noise_of(image: &ImageBuffer<Rgb<u16>, Vec<u16>>, raw: &RawImage, look: &Look) -> RefineNoise {
    let (w, h) = (image.width() as usize, image.height() as usize);
    let mut copy = image.as_raw().clone();
    let mut read = None;
    refine_inner(&mut copy, w, h, look, capture_for(raw, look, false), None, Some(&mut read));
    read.unwrap_or(RefineNoise { luma: [0.0; PROFILE_BINS], colour: [0.0; PROFILE_BINS], capture: [[1e-5; NOISE_BINS]; 3] })
}

fn refine_with(rgb: &mut [u16], w: usize, h: usize, look: &Look, capture: Capture, noise: Option<&RefineNoise>) {
    refine_inner(rgb, w, h, look, capture, noise, None);
}

/// `refine`, with the noise given (`noise`) instead of read from this picture, or, with `read`, only reading it (the
/// picture is left as it is).
fn refine_inner(rgb: &mut [u16], w: usize, h: usize, look: &Look, capture: Capture, noise: Option<&RefineNoise>, read: Option<&mut Option<RefineNoise>>) {
    if w < 8 || h < 8 || (look.chroma_denoise <= 0.0 && look.sharpen <= 0.0 && look.flat_smoothing <= 0.0 && look.luma_denoise <= 0.0) {
        return;
    }
    let px = |i: usize| [rgb[i * 3] as f32 / 65535.0, rgb[i * 3 + 1] as f32 / 65535.0, rgb[i * 3 + 2] as f32 / 65535.0];
    let luma: Vec<f32> = crate::stage_timing::time(" ·luma", || (0..w * h).into_par_iter().map(|i| { let p = px(i); R709 * p[0] + G709 * p[1] + B709 * p[2] }).collect());

    // Half-resolution planes for the guided filter.
    let step = capture.colour_step.clamp(1, 2);
    let (hw, hh) = (w / step, h / step);
    let mut yh = vec![0f32; hw * hh];
    let mut cbh = vec![0f32; hw * hh];
    let mut crh = vec![0f32; hw * hh];
    yh.par_chunks_mut(hw).zip(cbh.par_chunks_mut(hw)).zip(crh.par_chunks_mut(hw)).enumerate().for_each(|(y, ((yr, cbr), crr))| {
        for x in 0..hw {
            let (mut sy, mut sb, mut sr) = (0f32, 0f32, 0f32);
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)].into_iter().filter(|&(dx, dy)| dx < step && dy < step) {
                let i = (step * y + dy) * w + step * x + dx;
                let p = px(i);
                let l = luma[i];
                sy += l; sb += p[2] - l; sr += p[0] - l;
            }
            let n = (step * step) as f32;
            yr[x] = sy / n; cbr[x] = sb / n; crr[x] = sr / n;
        }
    });
    let denoise = look.chroma_denoise > 0.0;
    // Matched to this photo's own noise. With a fixed smoothing level, a high-ISO photo's luminance noise looked like
    // detail to the guided filter, so its colour speckle and blotches came through almost untouched (owner's ISO 10000
    // puffin: colour spread 18.6 levels against the camera's 11.8). The level now follows the measured noise, so a clean
    // low-ISO photo is treated as before and a noisy one gets the wider, stronger smoothing its chroma needs.
    // The noise is read on flat blocks only, per brightness (`flat_noise_profile`), and the smoothing level follows the
    // noise at each window's brightness: shadows, where the noise is, get more than bright foliage and sky.
    let profile = match noise { Some(n) => n.luma, None => flat_noise_profile(&yh, hw, hh).unwrap_or([0.0; PROFILE_BINS]) };
    let sigma = profile_typical(&profile);
    let eps = |mean: f32| (look.chroma_denoise * MIN_CHROMA_EPS.max(NOISE_TO_EPS * profile_at(&profile, mean))).powi(2);
    let radius = if sigma > WIDE_CHROMA_NOISE { 8 } else if sigma > FINE_CHROMA_NOISE { 4 } else { 2 };
    let coeffs = crate::stage_timing::time(" ·guided filter", || denoise.then(|| (guided_coefficients(&yh, &cbh, hw, hh, radius, eps), guided_coefficients(&yh, &crh, hw, hh, radius, eps))));
    // How much of the colour the guided filter took away to keep, per half-size pixel (0 = all of it was noise), from
    // the colour noise read the same way on the colour planes' flat blocks.
    let mut colour_read = [0.0; PROFILE_BINS];
    let keep = crate::stage_timing::time(" ·colour kept", || coeffs.as_ref().map(|((ab, bb), (ar, br))| {
        let (cbm, crm) = (median3(&cbh, hw, hh), median3(&crh, hw, hh));
        let taken = colour_taken(&yh, &cbm, &crm, (ab, bb), (ar, br));
        let colour_noise: [f32; PROFILE_BINS] = match noise {
            Some(n) => n.colour,
            None => {
                let fine = flat_noise_profile_of(&yh, &[&cbm, &crm], hw, hh).unwrap_or([0.0; PROFILE_BINS]);
                let residual = residual_noise_profile(&yh, &profile, &taken, hw, hh).unwrap_or(fine);
                std::array::from_fn(|k| fine[k].max(residual[k]))
            }
        };
        colour_read = colour_noise;
        colour_kept(&yh, &taken, hw, hh, |mean| CHROMA_NOISE_MARGIN * look.chroma_denoise * profile_at(&colour_noise, mean))
    }));

    // Where each full-size column and row reads the half-size planes, worked out once (the same numbers as reading them
    // pixel by pixel: `(x / step).min(hw - 1)`, and `bilinear_half`'s taps).
    let nearest_x: Vec<usize> = (0..w).map(|x| (x / step).min(hw - 1)).collect();
    let nearest_y: Vec<usize> = (0..h).map(|y| (y / step).min(hh - 1)).collect();
    let half_taps = |x: usize, n: usize| { let f = ((x as f32 - 0.5) / 2.0).clamp(0.0, (n - 1) as f32); let x0 = f as usize; (x0, (x0 + 1).min(n - 1), f - x0 as f32) };
    let taps_x: Vec<(usize, usize, f32)> = (0..w).map(|x| half_taps(x, hw)).collect();
    let taps_y: Vec<(usize, usize, f32)> = (0..h).map(|y| half_taps(y, hh)).collect();
    let at = |plane: &[f32], x: usize, y: usize| plane[nearest_y[y] * hw + nearest_x[x]];
    let between = |plane: &[f32], x: usize, y: usize| if step == 1 { at(plane, x, y) } else {
        // Bilinear between half-size pixel centres.
        let ((x0, x1, tx), (y0, y1, ty)) = (taps_x[x], taps_y[y]);
        let top = plane[y0 * hw + x0] * (1.0 - tx) + plane[y0 * hw + x1] * tx;
        let bottom = plane[y1 * hw + x0] * (1.0 - tx) + plane[y1 * hw + x1] * tx;
        top * (1.0 - ty) + bottom * ty
    };
    let sharpening = crate::stage_timing::time(" ·capture setup", || (look.sharpen > 0.0 || look.flat_smoothing > 0.0 || look.luma_denoise > 0.0).then(|| CaptureSharpening::new(&luma, w, h, look, capture, noise.map(|n| n.capture))));
    if let Some(read) = read {
        let capture_noise = sharpening.as_ref().map_or([[1e-5; NOISE_BINS]; 3], |c| [c.noise, c.noise1, c.noise2]);
        *read = Some(RefineNoise { luma: profile, colour: colour_read, capture: capture_noise });
        return;
    }
    // Bands of tile rows; inside each, the tiles across run in parallel too. Tiles read only the unchanged luminance,
    // so the result never depends on the order they run in.
    rgb.par_chunks_mut(CAPTURE_TILE * w * 3).enumerate().for_each(|(band, rows)| {
        let top = band * CAPTURE_TILE;
        let band_rows = rows.len() / (w * 3);
        let delta = sharpening.as_ref().map(|c| crate::stage_timing::time(" ·capture tiles", || c.band(&luma, top, band_rows)));
        for (dy, row) in rows.chunks_exact_mut(w * 3).enumerate() {
            let y = top + dy;
            for x in 0..w {
                let i = y * w + x;
                let l = luma[i];
                let o = x * 3;
                let mut p = [row[o] as f32 / 65535.0, row[o + 1] as f32 / 65535.0, row[o + 2] as f32 / 65535.0];
                if let (Some(((ab, bb), (ar, br))), Some((kb, kr))) = (&coeffs, &keep) {
                    let cb = at(ab, x, y) * l + at(bb, x, y) + between(kb, x, y);
                    let cr = at(ar, x, y) * l + at(br, x, y) + between(kr, x, y);
                    let r = l + cr;
                    let b = l + cb;
                    let g = (l - R709 * r - B709 * b) / G709;
                    p = [r, g, b];
                }
                if let Some(delta) = &delta {
                    // The same change on all three channels moves luminance by exactly that much and leaves colour alone.
                    let d = delta[dy * w + x];
                    p = p.map(|v| v + d);
                }
                for c in 0..3 {
                    row[o + c] = (p[c].clamp(0.0, 1.0) * 65535.0 + 0.5) as u16;
                }
            }
        }
    });
}

// ---- Capture sharpening ----------------------------------------------------------------------------------------
//
// A camera's lens, anti-aliasing filter and demosaic blur each point of light over a pixel or so; the camera's JPEG
// takes that back out, and the old 3 x 3 unsharp mask here (amount 0.6) did not come close: on the owner's robin the
// finest detail was 0.43 of the camera JPEG's. Capture sharpening now *deconvolves*: damped Richardson-Lucy on
// scene-linear luminance with a Gaussian point spread (sigma about 1.1 px for current mirrorless cameras), which
// restores detail the blur spread out instead of adding contrast around edges, so halos stay small. Three guards:
//
// * **noise gate**: the photo's own noise is measured (per brightness, on the same detail measure used below), and
//   only areas whose local detail stands clearly above it are sharpened; out-of-focus backgrounds and skies are not;
// * **halo clamp**: the sharpened value never leaves the range its 5 x 5 neighbourhood already had, so edges steepen
//   but don't ring;
// * **strong edges and texture**: where the 5 x 5 neighbourhood spans a large range (a dark branch against a bright
//   sky, sunlit glints on leaves) the clamp narrows to the 3 x 3 range and the restoration is cut, so the edge doesn't
//   overshoot into a halo; on real texture clearly above the noise (feather barbs, fur, bark) it is pushed further.
//   The camera's JPEG does the same: its halos at strong edges are smaller than a uniform deconvolution's while its
//   finest texture is crisper.
//
// Flat-area smoothing (`Look::flat_smoothing`) is off by default. It smoothed luminance where only noise was measured,
// but that is exactly where own denoise's blind noise model reads the noise (the quietest 8 x 8 blocks), so the model
// read 0.55 to 0.80 of the true noise on the Z 8 sample (0.56 on the Canon R5) and denoise would under-treat the rest;
// and low-contrast texture below the gate (water ripples) was blurred with the noise. Noise reduction is left to own
// denoise, which now reads the develop's noise unchanged (1.00 to 1.03).
//
// It works in tiles (256 px plus a 32 px margin), in parallel, from the unchanged luminance, so the strip and whole-
// frame develops still agree exactly and memory stays small enough for a phone browser.

/// The sharpening change `d` limited smoothly to the headroom the 5 x 5 (or, at strong edges, 3 x 3) neighbourhood
/// leaves (`up` above, `down` below): d * room / sqrt(room^2 + d^2). Small changes pass almost whole; large ones approach
/// the neighbourhood's range but never reach or pass it, so there are still no halos. Until look 8 the change was cut
/// hard at the range: every neighbour the deconvolution overshot landed on the same value, which flattened leaves and
/// feathers into patches with crisp outlines (the "painted" look; owner, 1 Dec 2026: "it says full detail but it still
/// doesn't look it"). Chosen with the raw-gate flat-in-texture measure on the CC0 Z 8 and Z5 II samples: the share of
/// flat pixels inside texture fell from 0.0057 to 0.0034 (Z 8 lossless; 0.0029 with no sharpening at all) with detail
/// 0.98 of the camera JPEG's; a gentler knee (d * room / (room + d)) went to 0.0025 but detail to 0.85.
fn soft_limit(d: f32, up: f32, down: f32) -> f32 {
    let knee = |m: f32, room: f32| if room <= 0.0 { 0.0 } else { m * room / (room * room + m * m).sqrt() };
    if d > 0.0 { knee(d, up) } else if d < 0.0 { -knee(-d, down) } else { 0.0 }
}

/// Output tile size for capture sharpening, and the margin each tile reads around it.
const CAPTURE_TILE: usize = 256;
const CAPTURE_MARGIN: usize = 32;
/// Richardson-Lucy iterations, and the most one iteration may change a value by (damping).
const RL_ITERATIONS: usize = 10;
const RL_MAX_STEP: f32 = 1.5;
/// Added to linear luminance before deconvolving: keeps the ratios steady in deep shadows, where noise dominates.
const RL_OFFSET: f32 = 0.002;
/// Noise gate: no sharpening below this many times the measured noise, full sharpening above the second.
const GATE_FROM: f32 = 1.4;
const GATE_TO: f32 = 2.6;
/// A sharpened value stays within the range its (2r + 1) x (2r + 1) neighbourhood had before sharpening. Chosen with
/// examples/camera_match_report.rs on the Z 8 sample: 0.5 of the 3 x 3 range beyond it gave halos 1.2 to 1.3 times
/// the camera JPEG's (69 to 78 levels against 55 to 60; the develop before had 38 to 42); within the 5 x 5 range they
/// are 51 to 56, below the camera's, with the finest detail at 0.85 to 0.90 of the camera's instead of 0.97 to 1.04.
const CLAMP_RADIUS: usize = 2;
/// Strong edges: where the 9 x 9 neighbourhood spans from `STRONG_EDGE_FROM` to `STRONG_EDGE_TO` (display units, 77 to
/// 179 levels) and above, the clamp narrows towards the 3 x 3 range and the restoration is cut by up to
/// `STRONG_EDGE_CUT`. Read wider than the clamp, so the foot of the edge, where deconvolution rings, counts too. On real
/// texture (local detail from `TEXTURE_FROM` to `TEXTURE_TO` times the noise and above, away from strong edges) the
/// restoration is pushed up to 1 + the camera's texture boost times (`capture_texture_boost`). Chosen with
/// examples/camera_match_report.rs on the CC0 Z 8 samples and owner Z 8 frames (capture blur 0.9 px, push 2): halos 52
/// to 56 levels against the camera's 54 to 57 (60 to 63 before), finest detail 1.00 to 1.09 of the camera's (0.86 to
/// 0.93 before); feathers 1.06 to 1.14 (0.87 to 0.89). A cut alone brought halos to 52 but the finest detail down to
/// 0.70; a push alone brought detail to 1.06 and halos to 69. Without a push (cameras not measured) the cut takes a
/// little detail with the halos: Canon EOS R5 0.94 to 0.91 (halos 26 to 21, camera 23), Pentax K-3 III 1.19 to 1.10.
const STRONG_EDGE_FROM: f32 = 0.30;
const STRONG_EDGE_TO: f32 = 0.70;
const STRONG_EDGE_CUT: f32 = 0.5;
/// The strong-edge measure reads a (2r + 1) x (2r + 1) neighbourhood: 9 x 9.
const STRONG_EDGE_RADIUS: usize = 4;
const TEXTURE_FROM: f32 = 2.0;
const TEXTURE_TO: f32 = 4.0;
/// The texture push once used on Nikon Z bodies (see `capture_texture_boost`). No camera gets it now; the tests keep it
/// to exercise the push itself.
#[cfg(test)]
const NIKON_Z_TEXTURE_BOOST: f32 = 2.0;
const NIKON_Z_CAPTURE_SIGMA: f32 = 0.9;
/// The Nikon Z5 II (24 MP, larger pixels than the Z 8's): its lens blur is narrower in pixels. Chosen with the raw-gate
/// flat-in-texture measure on the CC0 Z5 II HE* sample: at 0.9 px the deconvolution overshot and texture looked painted
/// (flat share 0.0055); at 0.6 px it is 0.0046, as with no sharpening (0.0047), with detail 1.09 of the camera JPEG's.
const NIKON_Z5_2_CAPTURE_SIGMA: f32 = 0.6;
/// Brightness bins for the noise profile.
const NOISE_BINS: usize = 16;

/// The capture blur's Gaussian sigma in pixels at full size, by camera. Current mirrorless sensors with or without a
/// weak anti-aliasing filter sit around 1.0 to 1.2 px after demosaicing; older DSLRs with stronger filters a little more.
pub fn capture_sigma(make: &str, model: &str) -> f32 {
    let make = make.to_ascii_lowercase();
    let model = model.to_ascii_lowercase();
    // Chosen against the camera's own JPEG with examples/camera_match_report.rs on CC0 samples (Nikon Z 8, Canon EOS R5)
    // and owner Z 8 frames; every other camera uses the default until it has been measured. On Nikon Z bodies the
    // deconvolution undoes a little less blur than the 1.1 px measured: with the texture push (`capture_texture_boost`)
    // the narrower blur restores the finest detail with less overshoot at strong edges.
    if make.contains("canon") && model.contains("eos r") { CANON_R_CAPTURE_SIGMA } // anti-aliasing filter
    else if nikon_z(&make, &model) && model.contains("z5_2") { NIKON_Z5_2_CAPTURE_SIGMA }
    else if nikon_z(&make, &model) { NIKON_Z_CAPTURE_SIGMA }
    else { DEFAULT_CAPTURE_SIGMA }
}

fn nikon_z(make: &str, model: &str) -> bool {
    make.contains("nikon") && (model.contains("nikon z") || model.starts_with("z "))
}

/// How much further capture sharpening pushes fine texture, away from strong edges, by camera (0 = no further than
/// the deconvolution). Measured together with the capture blur, so only where both were: on Nikon Z bodies, the narrower
/// blur (0.9 px) with a push of 2 matched the camera JPEG's finest detail (1.00 to 1.09) with halos at or under the
/// camera's. On the Canon EOS R5 (1.2 px) the same push made fabric crunchy and its noise 1.4 times the camera's, and the
/// Pentax K-3 III was already crisper than its camera JPEG; they, and cameras not yet measured, get none.
///
/// From look 12 no camera gets a push. On Nikon Z bodies it was 2 (fine texture restored three times over), chosen to
/// match the camera JPEG's finest-detail figure. But a change that large nearly always reaches the limit the halo clamp
/// sets (`soft_limit`), so each pixel lands near the lightest or darkest value of its 5 x 5 neighbourhood: texture
/// turns into two-level patches with crisp outlines. Seen by eye at 100% on the owner's Z5 II kingfisher (ISO 1250,
/// feathers drawn as hatched strokes) and on the CC0 Z 8 sample's willow leaves; the raw-gate's flat-in-texture share
/// was 2 to 11 times the camera JPEG's with the push. The deconvolution alone restores the lens blur without it.
pub fn capture_texture_boost(_make: &str, _model: &str) -> f32 {
    0.0
}

/// How capture sharpening restores a picture: the blur it undoes (Gaussian sigma, px) and the texture push.
#[derive(Clone, Copy, Debug)]
struct Capture {
    sigma: f32,
    texture_boost: f32,
    /// The colour noise reduction's planes are this many pixels of the picture across: 2 at full size (half-resolution
    /// planes), 1 for the half-size develop, whose pixels already are 2 x 2 sensor blocks. So both smooth colour over the
    /// same area of the scene, read the same (binned) noise, and agree with each other. Halving again for the half-size
    /// develop smoothed colour over twice the area: hues of neighbouring leaves ran together (ΔE 1.7 on 8 x 8 blocks
    /// against the full develop shrunk, on the Nikon Z 8 and Sony A7 IV samples; 0.9 without colour noise reduction).
    colour_step: usize,
}

/// The capture blur sigma for cameras not yet measured.
const DEFAULT_CAPTURE_SIGMA: f32 = 1.1;
/// Canon EOS R bodies (anti-aliasing filter): a little wider.
const CANON_R_CAPTURE_SIGMA: f32 = 1.2;

struct CaptureSharpening {
    w: usize,
    h: usize,
    /// Tile width (CAPTURE_TILE; tests set it to the whole frame to check the tiles join without seams).
    tile_size: usize,
    kernel: Vec<f32>,
    smooth_kernel: Vec<f32>,
    /// Noise on the detail measure, per brightness bin (display units).
    noise: [f32; NOISE_BINS],
    /// For luminance noise reduction: the noise of the finest band and of the next (sigma 1 to 2 px), on the RMS over
    /// the wider window the noise reduction reads (`DENOISE_RADIUS`).
    noise1: [f32; NOISE_BINS],
    noise2: [f32; NOISE_BINS],
    /// Blur from sigma 1 to sigma 2 (the second band's lower edge).
    band2_kernel: Vec<f32>,
    amount: f32,
    /// How much further fine texture is restored (`capture_texture_boost`).
    texture_boost: f32,
    flat: f32,
    /// Luminance noise reduction strength (`Look::luma_denoise`).
    denoise: f32,
    to_linear: Vec<f32>,
    tables: &'static SrgbTables,
}

fn gaussian_kernel(sigma: f32) -> Vec<f32> {
    let r = (2.5 * sigma).ceil().max(1.0) as i32;
    let mut k: Vec<f32> = (-r..=r).map(|i| (-(i * i) as f32 / (2.0 * sigma * sigma)).exp()).collect();
    let total: f32 = k.iter().sum();
    k.iter_mut().for_each(|v| *v /= total);
    k
}

/// Separable blur of a w x h plane with edges held.
fn blur_plane(src: &[f32], w: usize, h: usize, k: &[f32], tmp: &mut Vec<f32>, out: &mut Vec<f32>) {
    let r = k.len() / 2;
    tmp.clear();
    tmp.resize(src.len(), 0.0);
    out.clear();
    out.resize(src.len(), 0.0);
    // Across: the interior as whole-row multiply-adds (the compiler vectorises them), the few edge pixels held.
    for y in 0..h {
        let row = &src[y * w..(y + 1) * w];
        let dst = &mut tmp[y * w..(y + 1) * w];
        let edge = |x: usize| -> f32 {
            k.iter().enumerate().map(|(i, kv)| row[(x as isize + i as isize - r as isize).clamp(0, w as isize - 1) as usize] * kv).sum()
        };
        if w > 2 * r {
            for (i, &kv) in k.iter().enumerate() {
                let src_part = &row[i..i + w - 2 * r];
                for (d, s) in dst[r..w - r].iter_mut().zip(src_part) { *d += kv * s; }
            }
            for x in (0..r).chain(w - r..w) { dst[x] = edge(x); }
        } else {
            for x in 0..w { dst[x] = edge(x); }
        }
    }
    // Down: whole rows at a time, rows beyond the edges held.
    for y in 0..h {
        let dst = &mut out[y * w..(y + 1) * w];
        for (i, &kv) in k.iter().enumerate() {
            let yy = (y as isize + i as isize - r as isize).clamp(0, h as isize - 1) as usize;
            for (d, s) in dst.iter_mut().zip(&tmp[yy * w..(yy + 1) * w]) { *d += kv * s; }
        }
    }
}

/// One row of `blur_plane`'s pass across: the same sums in the same order.
#[inline]
fn blur_row(row: &[f32], k: &[f32], dst: &mut [f32]) {
    let (w, r) = (row.len(), k.len() / 2);
    dst.fill(0.0);
    let edge = |x: usize| -> f32 {
        k.iter().enumerate().map(|(i, kv)| row[(x as isize + i as isize - r as isize).clamp(0, w as isize - 1) as usize] * kv).sum()
    };
    if w > 2 * r {
        for (i, &kv) in k.iter().enumerate() {
            for (d, s) in dst[r..w - r].iter_mut().zip(&row[i..i + w - 2 * r]) { *d += kv * s; }
        }
        for x in (0..r).chain(w - r..w) { dst[x] = edge(x); }
    } else {
        for x in 0..w { dst[x] = edge(x); }
    }
}

/// Damped Richardson-Lucy deconvolution of `obs` (w x h) by the Gaussian `k`, edges held: per iteration
/// `est *= clamp(blur(obs / max(blur(est), 1e-6)))` with `blur_plane`.
///
/// Worked row by row: each iteration streams down the picture once, keeping only the last 2r + 1 rows blurred across
/// (of the estimate, then of the ratio) in two small ring buffers, and writes the new estimate beside the old one. The
/// sums are `blur_plane`'s, in the same order, so the result is the same to the last bit (tested against the plane-by-plane
/// version); it only stops the eight passes over whole scratch planes per iteration that made it memory-bound (about a
/// quarter of a 45 MP Z 8 develop, 1 Dec 2026).
fn richardson_lucy(obs: &[f32], w: usize, h: usize, k: &[f32], iterations: usize) -> Vec<f32> {
    let r = k.len() / 2;
    let span = 2 * r + 1;
    let mut est = obs.to_vec();
    let mut next = vec![0f32; obs.len()];
    let (mut across_est, mut across_ratio) = (vec![0f32; span * w], vec![0f32; span * w]);
    let (mut column, mut ratio) = (vec![0f32; w], vec![0f32; w]);
    // Down: `column` = the kernel over rows `y - r ..= y + r` (held at the edges) of a ring of rows blurred across.
    let down = |ring: &[f32], y: usize, column: &mut [f32]| {
        column.fill(0.0);
        for (i, &kv) in k.iter().enumerate() {
            let yy = (y as isize + i as isize - r as isize).clamp(0, h as isize - 1) as usize;
            for (d, s) in column.iter_mut().zip(&ring[(yy % span) * w..(yy % span + 1) * w]) { *d += kv * s; }
        }
    };
    for _ in 0..iterations {
        let (mut done_est, mut done_ratio) = (0usize, 0usize);
        for y in 0..h {
            // The ratio rows this row's second blur reads, each from the estimate's rows its first blur reads.
            while done_ratio <= (y + r).min(h - 1) {
                let j = done_ratio;
                while done_est <= (j + r).min(h - 1) {
                    let slot = done_est % span;
                    blur_row(&est[done_est * w..(done_est + 1) * w], k, &mut across_est[slot * w..(slot + 1) * w]);
                    done_est += 1;
                }
                down(&across_est, j, &mut column);
                for ((q, o), b) in ratio.iter_mut().zip(&obs[j * w..(j + 1) * w]).zip(&column) { *q = o / b.max(1e-6); }
                let slot = j % span;
                blur_row(&ratio, k, &mut across_ratio[slot * w..(slot + 1) * w]);
                done_ratio += 1;
            }
            down(&across_ratio, y, &mut column);
            for ((n, e), b) in next[y * w..(y + 1) * w].iter_mut().zip(&est[y * w..(y + 1) * w]).zip(&column) {
                *n = e * b.clamp(1.0 / RL_MAX_STEP, RL_MAX_STEP);
            }
        }
        std::mem::swap(&mut est, &mut next);
    }
    est
}

/// Local detail: root mean square of (luminance - its sigma-1 blur) over a 5 x 5 window, for each pixel of a region.
fn local_detail(l: &[f32], smooth: &[f32], w: usize, h: usize) -> Vec<f32> {
    local_rms(l, smooth, w, h, 2)
}

/// Root mean square of (a - b) over a (2r + 1) x (2r + 1) window, for each pixel of a region (edges clamped).
fn local_rms(a: &[f32], b: &[f32], w: usize, h: usize, r: usize) -> Vec<f32> {
    let sq: Vec<f32> = a.iter().zip(b).map(|(a, b)| (a - b) * (a - b)).collect();
    let mut tmp = vec![0f32; sq.len()];
    for (row, dst) in sq.chunks_exact(w).zip(tmp.chunks_exact_mut(w)) { window_mean_row(row, dst, r); }
    let mut out = vec![0f32; sq.len()];
    for y in 0..h {
        let (a, b) = (y.saturating_sub(r), (y + r).min(h - 1));
        let dst = &mut out[y * w..(y + 1) * w];
        for yy in a..=b {
            for (d, s) in dst.iter_mut().zip(&tmp[yy * w..(yy + 1) * w]) { *d += s; }
        }
        let n = (b - a + 1) as f32;
        dst.iter_mut().for_each(|d| *d = (*d / n).sqrt());
    }
    out
}

/// The least and greatest value of each pixel's 3 x 3, 5 x 5 and 9 x 9 neighbourhoods (edges clamped), as capture
/// sharpening reads them: `[(lo, hi); 3]` for radius 1, 2 and 4. Exactly a scan of every neighbour at each radius
/// (tested), built up from each other: a window of radius 2r is the two of radius r centred r either side of it, and with
/// the ends clamped those two still cover exactly the clamped window. Two comparisons per pixel per step, on whole rows (they
/// vectorise), instead of a Van Herk / Gil-Werman pass with four scratch planes for each radius (that took about 5% of
/// a 45 MP Z 8 develop, 1 Dec 2026). Min and max are exact, so this is value for value a scan of every neighbour.
fn local_ranges(l: &[f32], w: usize, h: usize) -> [(Vec<f32>, Vec<f32>); 3] {
    // `pair(src, o)`: each value the min (or max) of the values `o` either side of it, ends clamped. Across rows when
    // `step` is 1, down columns when it is the row length.
    fn pair(src: &[f32], w: usize, h: usize, o: usize, across: bool, pick: impl Fn(f32, f32) -> f32 + Copy) -> Vec<f32> {
        let mut out = vec![0f32; src.len()];
        if across {
            for (row, dst) in src.chunks_exact(w).zip(out.chunks_exact_mut(w)) {
                let edge = |x: usize| pick(row[x.saturating_sub(o)], row[(x + o).min(w - 1)]);
                if w > 2 * o {
                    for ((d, &p), &q) in dst[o..w - o].iter_mut().zip(&row[..w - 2 * o]).zip(&row[2 * o..]) { *d = pick(p, q); }
                    for x in (0..o).chain(w - o..w) { dst[x] = edge(x); }
                } else {
                    for (x, d) in dst.iter_mut().enumerate() { *d = edge(x); }
                }
            }
        } else {
            for y in 0..h {
                let (a, b) = (&src[y.saturating_sub(o) * w..][..w], &src[(y + o).min(h - 1) * w..][..w]);
                for ((d, &p), &q) in out[y * w..(y + 1) * w].iter_mut().zip(a).zip(b) { *d = pick(p, q); }
            }
        }
        out
    }
    fn with(mut a: Vec<f32>, b: &[f32], pick: impl Fn(f32, f32) -> f32) -> Vec<f32> {
        for (x, &y) in a.iter_mut().zip(b) { *x = pick(*x, y); }
        a
    }
    // Generic, not a function pointer, so `pick` is inlined and the loops vectorise.
    fn one(l: &[f32], w: usize, h: usize, pick: impl Fn(f32, f32) -> f32 + Copy) -> [Vec<f32>; 3] {
        // Across: radius 1, 2 and 4.
        let h1 = with(pair(l, w, h, 1, true, pick), l, pick);
        let h2 = pair(&h1, w, h, 1, true, pick);
        let h4 = pair(&h2, w, h, 2, true, pick);
        // Down, each to its own radius.
        let v1 = with(pair(&h1, w, h, 1, false, pick), &h1, pick);
        let a2 = with(pair(&h2, w, h, 1, false, pick), &h2, pick);
        let v2 = pair(&a2, w, h, 1, false, pick);
        let a4 = with(pair(&h4, w, h, 1, false, pick), &h4, pick);
        let b4 = pair(&a4, w, h, 1, false, pick);
        let v4 = pair(&b4, w, h, 2, false, pick);
        [v1, v2, v4]
    }
    if w == 0 || h == 0 { return std::array::from_fn(|_| (Vec::new(), Vec::new())); }
    let [lo1, lo2, lo4] = one(l, w, h, f32::min);
    let [hi1, hi2, hi4] = one(l, w, h, f32::max);
    [(lo1, hi1), (lo2, hi2), (lo4, hi4)]
}

/// 0 at or below `from`, 1 at or above `to`, smooth in between.
fn smoothstep(from: f32, to: f32, v: f32) -> f32 {
    let t = ((v - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn bin_of(l: f32) -> usize { ((l.clamp(0.0, 1.0) * NOISE_BINS as f32) as usize).min(NOISE_BINS - 1) }

impl CaptureSharpening {
    fn new(luma: &[f32], w: usize, h: usize, look: &Look, capture: Capture, noise: Option<[[f32; NOISE_BINS]; 3]>) -> Self {
        let to_linear: Vec<f32> = (0..65536).map(|v| srgb_to_linear(v as f32 / 65535.0)).collect();
        let mut this = Self { w, h, tile_size: CAPTURE_TILE, kernel: gaussian_kernel(capture.sigma.max(0.3)), smooth_kernel: gaussian_kernel(1.0), noise: [0.0; NOISE_BINS],
            noise1: [0.0; NOISE_BINS], noise2: [0.0; NOISE_BINS], band2_kernel: gaussian_kernel(3f32.sqrt()),
            amount: look.sharpen.max(0.0), texture_boost: capture.texture_boost.max(0.0), flat: look.flat_smoothing.clamp(0.0, 1.0), denoise: look.luma_denoise.clamp(0.0, 1.0), to_linear, tables: srgb_tables() };
        [this.noise, this.noise1, this.noise2] = match noise { Some(n) => n, None => this.noise_profile(luma) };
        this
    }

    /// The photo's noise on the local-detail measure, per brightness: the 20th percentile of the measure among a sample
    /// of tiles (noise-only areas sit at the bottom of it), steadied across bins and never far above the whole photo's.
    /// For the finest band (luminance minus its sigma-1 blur) and the next (sigma 1 minus sigma 2).
    fn noise_profile(&self, luma: &[f32]) -> [[f32; NOISE_BINS]; 3] {
        let (w, h) = (self.w, self.h);
        let tiles: Vec<(usize, usize, usize, usize, Vec<f32>)> = capture_noise_tiles(w, h).into_iter().map(|(x0, y0, tw, th)| {
            let mut l = Vec::with_capacity(tw * th);
            for y in y0..y0 + th { l.extend_from_slice(&luma[y * w + x0..y * w + x0 + tw]); }
            (x0, y0, tw, th, l)
        }).collect();
        self.noise_profile_of_tiles(&tiles)
    }

    /// `noise_profile` from the tiles' own luminance (`capture_noise_tiles`): each tile is read on its own, so the tiles
    /// can come from anywhere that has those pixels (a region develop of each, `develop::frame_noise`).
    fn noise_profile_of_tiles(&self, tiles: &[(usize, usize, usize, usize, Vec<f32>)]) -> [[f32; NOISE_BINS]; 3] {
        let with_band2 = self.denoise > 0.0;
        let samples: Vec<(usize, f32, f32, f32)> = tiles.par_iter().flat_map_iter(|(_, _, tw, th, l)| {
            let (tw, th) = (*tw, *th);
            let (mut tmp, mut smooth, mut smooth2) = (Vec::new(), Vec::new(), Vec::new());
            blur_plane(&l, tw, th, &self.smooth_kernel, &mut tmp, &mut smooth);
            let d = local_detail(&l, &smooth, tw, th);
            let (d1, d2) = if with_band2 {
                blur_plane(&smooth, tw, th, &self.band2_kernel, &mut tmp, &mut smooth2);
                (local_rms(&l, &smooth, tw, th, DENOISE_RADIUS), local_rms(&smooth, &smooth2, tw, th, DENOISE_RADIUS))
            } else { (vec![0.0; d.len()], vec![0.0; d.len()]) };
            let mut out = Vec::new();
            for y in (3..th.saturating_sub(3)).step_by(2) { for x in (3..tw.saturating_sub(3)).step_by(2) { let i = y * tw + x; out.push((bin_of(l[i]), d[i], d1[i], d2[i])); } }
            out.into_iter()
        }).collect();
        let percentile = |mut v: Vec<f32>| -> Option<f32> {
            if v.len() < 200 { return None; }
            let k = v.len() / 5;
            Some(*v.select_nth_unstable_by(k, |a, b| a.total_cmp(b)).1)
        };
        let profile = |read: fn(&(usize, f32, f32, f32)) -> f32| -> [f32; NOISE_BINS] {
            let global = percentile(samples.iter().map(read).collect()).unwrap_or(0.0).max(1e-5);
            let mut bins = [None; NOISE_BINS];
            for (b, slot) in bins.iter_mut().enumerate() {
                *slot = percentile(samples.iter().filter(|s| s.0 == b).map(read).collect());
            }
            let mut out = [global; NOISE_BINS];
            for b in 0..NOISE_BINS {
                // Bins with too few samples take the nearest measured one.
                let nearest = (0..NOISE_BINS).filter(|&k| bins[k].is_some()).min_by_key(|&k| (k as i32 - b as i32).abs());
                let v = nearest.and_then(|k| bins[k]).unwrap_or(global);
                // A bin that is all texture (foliage at one brightness) reads high; never far above the whole photo's.
                out[b] = v.clamp(global * 0.5, global * 1.5).max(1e-5);
            }
            out
        };
        let off = [1e-5; NOISE_BINS];
        [profile(|s| s.1), if with_band2 { profile(|s| s.2) } else { off }, if with_band2 { profile(|s| s.3) } else { off }]
    }

    /// The luminance change for every pixel of rows top..top + rows (display units), tile by tile.
    fn band(&self, luma: &[f32], top: usize, rows: usize) -> Vec<f32> {
        let w = self.w;
        let tiles: Vec<(usize, Vec<f32>)> = (0..w).step_by(self.tile_size).collect::<Vec<_>>().into_par_iter()
            .map(|x0| (x0, self.tile(luma, x0, top, self.tile_size.min(w - x0), rows))).collect();
        let mut out = vec![0f32; w * rows];
        for (x0, d) in tiles {
            let tw = self.tile_size.min(w - x0);
            for y in 0..rows { out[y * w + x0..y * w + x0 + tw].copy_from_slice(&d[y * tw..(y + 1) * tw]); }
        }
        out
    }

    fn tile(&self, luma: &[f32], x0: usize, y0: usize, tw: usize, th: usize) -> Vec<f32> {
        let (w, h) = (self.w, self.h);
        let (rx0, ry0) = (x0.saturating_sub(CAPTURE_MARGIN), y0.saturating_sub(CAPTURE_MARGIN));
        let (rx1, ry1) = ((x0 + tw + CAPTURE_MARGIN).min(w), (y0 + th + CAPTURE_MARGIN).min(h));
        let (rw, rh) = (rx1 - rx0, ry1 - ry0);
        let mut l = Vec::with_capacity(rw * rh);
        for y in ry0..ry1 { l.extend_from_slice(&luma[y * w + rx0..y * w + rx1]); }
        let (mut tmp, mut smooth) = (Vec::new(), Vec::new());
        blur_plane(&l, rw, rh, &self.smooth_kernel, &mut tmp, &mut smooth);
        let detail = local_detail(&l, &smooth, rw, rh);
        // Luminance noise reduction first, so sharpening starts from the cleaner picture (as a camera does).
        let original = l;
        let l = if self.denoise > 0.0 { crate::stage_timing::time(" ·luma denoise", || self.denoise_region(&original, &smooth, rw, rh)) } else { original.clone() };
        // Damped Richardson-Lucy on scene-linear luminance (display luminance through the inverse sRGB curve).
        // Skipped where nothing in the tile stands above the noise (skies, out-of-focus backgrounds): the result is the same.
        let any_detail = (0..th).any(|y| (0..tw).any(|x| { let i = (y + y0 - ry0) * rw + x + x0 - rx0; detail[i] / self.noise[bin_of(original[i])] > GATE_FROM }));
        // How near a strong edge each pixel is: the range of its 9 x 9 neighbourhood. Read wider than the clamp, so the
        // foot of a strong edge, where deconvolution rings, counts as part of the edge and is not pushed as texture.
        // The clamp's ranges: 5 x 5, and 3 x 3 for strong edges.
        let ranges = (self.amount > 0.0 && any_detail).then(|| crate::stage_timing::time(" ·minmax", || {
            const _: () = assert!(STRONG_EDGE_RADIUS == 4 && CLAMP_RADIUS == 2, "local_ranges reads radius 1, 2 and 4");
            let [r1, r2, (lo9, hi9)] = local_ranges(&l, rw, rh);
            let span: Vec<f32> = hi9.iter().zip(&lo9).map(|(h, l)| h - l).collect();
            (span, r2, r1)
        }));
        let est = if self.amount > 0.0 && any_detail { crate::stage_timing::time(" ·rl", || {
            let obs: Vec<f32> = l.iter().map(|&v| self.to_linear[(v.clamp(0.0, 1.0) * 65535.0 + 0.5) as usize]+ RL_OFFSET).collect();
            Some(richardson_lucy(&obs, rw, rh, &self.kernel, RL_ITERATIONS))
        }) } else { None };
        let mut out = vec![0f32; tw * th];
        for y in 0..th {
            for x in 0..tw {
                let (lx, ly) = (x + x0 - rx0, y + y0 - ry0);
                let i = ly * rw + lx;
                let v = l[i];
                let noise = self.noise[bin_of(original[i])];
                let ratio = detail[i] / noise;
                let gate = smoothstep(GATE_FROM, GATE_TO, ratio);
                let mut target = v;
                if let Some(est) = &est {
                    let sharp = encode_srgb(&self.tables.encode, est[i] - RL_OFFSET);
                    // No halos: never beyond the range the 5 x 5 neighbourhood already had before sharpening, narrowing
                    // to the 3 x 3 range at strong edges.
                    let (span, (lo5, hi5), (lo3, hi3)) = ranges.as_ref().expect("computed with the estimate");
                    let strong = smoothstep(STRONG_EDGE_FROM, STRONG_EDGE_TO, span[i]);
                    let (lo, hi) = (lo5[i] + (lo3[i] - lo5[i]) * strong, hi5[i] + (hi3[i] - hi5[i]) * strong);
                    let texture = smoothstep(TEXTURE_FROM, TEXTURE_TO, ratio) * (1.0 - strong);
                    let amount = self.amount * (1.0 + self.texture_boost * texture) * (1.0 - STRONG_EDGE_CUT * strong);
                    let d = (sharp - v) * amount;
                    target = v + soft_limit(d, (hi - v).max(0.0), (v - lo).max(0.0)) * gate;
                }
                // Where there is only noise, smooth it a little, as the camera's JPEG does.
                target += (smooth[i] - v) * self.flat * (1.0 - gate);
                out[y * tw + x] = target - original[i];
            }
        }
        out
    }

    /// Luminance noise reduction on a region (see Luminance noise reduction above): the two finest bands shrunk by how
    /// far their local energy stands above the measured noise, never below a floor that leaves the camera's grain.
    fn denoise_region(&self, l: &[f32], smooth: &[f32], rw: usize, rh: usize) -> Vec<f32> {
        let (mut tmp, mut smooth2) = (Vec::new(), Vec::new());
        blur_plane(smooth, rw, rh, &self.band2_kernel, &mut tmp, &mut smooth2);
        let (detail1, detail2) = (local_rms(l, smooth, rw, rh, DENOISE_RADIUS), local_rms(smooth, &smooth2, rw, rh, DENOISE_RADIUS));
        (0..l.len()).map(|i| {
            let b = bin_of(l[i]);
            let floor = grain_floor(self.noise1[b]);
            let (k1, k2) = (band_keep(detail1[i], self.noise1[b], floor), band_keep(detail2[i], self.noise2[b], floor));
            let clean = smooth2[i] + k2 * (smooth[i] - smooth2[i]) + k1 * (l[i] - smooth[i]);
            l[i] + (clean - l[i]) * self.denoise
        }).collect()
    }
}

// ---- Luminance noise reduction ----------------------------------------------------------------------------------
//
// The camera's JPEG is far cleaner than an untreated develop in smooth areas: on the CC0 samples its flattest crops held
// 1.5 to 2.3 times less fine luminance noise than Kestrel's (Nikon Z 8 HE* and lossless, ISO 64) and 5 to 6 times less
// (Pentax K-3 III, Canon EOS R5, ISO 100), while its textured areas kept their texture. The As shot develop (`Look::luma_denoise`) does the same,
// classically, before capture sharpening: per pixel, each of the two finest bands (luminance minus its sigma-1 blur, and
// sigma 1 minus sigma 2) is kept in the share its local energy (7 x 7 RMS) stands above that band's noise, measured on
// this photo per brightness (Wiener-style shrinkage). A flat area, all noise, loses most of it; feathers, leaves and
// edges, well above the noise, are kept. Nothing is averaged across an edge (a band is only scaled where it is), so no
// halos and no flat painterly patches. A floor keeps a little of each band, the camera's fine grain, as a target level
// over the noise: a clean low-ISO photo keeps a larger share of its (small) noise and a noisy one a smaller share, as
// the camera's JPEG does (its noise stays nearly level as ISO rises). Kestrel's own look (no camera JPEG) leaves the
// noise to own denoise, whose blind noise model reads it unchanged.

/// A band is taken out where its local energy is under this many times the noise energy, and kept in proportion (as
/// the square root of the Wiener share) above it. Chosen with examples/camera_match_report.rs on the CC0 samples and on
/// Z 8 frames from ISO 64 to 2000: flat-area noise within 1.2 times the camera JPEG's, finest detail 0.84 to 0.89 of it.
const DENOISE_THRESHOLD: f32 = 1.5;
const DENOISE_SHAPE: f32 = 0.5;
/// The local energy is read over a (2r + 1) x (2r + 1) window: 7 x 7. 9 x 9 and 13 x 13 decided more steadily but
/// took out more low-contrast texture (finest detail 0.79 to 0.84); 5 x 5 left more noise on skies (1.86 of the camera's).
const DENOISE_RADIUS: usize = 3;
/// The fine grain left on flat areas, display units on the finest band's measure (about 0.13 levels), and the least
/// share of a band ever kept there.
const DENOISE_GRAIN: f32 = 0.0005;
const DENOISE_MIN_KEEP: f32 = 0.15;

/// The share of each band kept on a flat area, from the finest band's noise level: the grain left there.
fn grain_floor(noise: f32) -> f32 {
    (DENOISE_GRAIN / noise).clamp(DENOISE_MIN_KEEP, 1.0)
}

/// The share of a band to keep, from its local RMS `energy` and its noise level `noise` (both RMS, display units).
fn band_keep(energy: f32, noise: f32, floor: f32) -> f32 {
    let kept = (1.0 - DENOISE_THRESHOLD * noise * noise / (energy * energy).max(1e-12)).max(0.0);
    // The square root itself where the shape is one half (no `powf` per pixel).
    let kept = if DENOISE_SHAPE == 0.5 { kept.sqrt() } else { kept.powf(DENOISE_SHAPE) };
    floor + (1.0 - floor) * kept
}

/// Quantise 16-bit display pixels to 8 bits with a small, fixed (deterministic) dither, so smooth skies don't band.
pub fn to_rgb8_dithered(image: &ImageBuffer<Rgb<u16>, Vec<u16>>) -> RgbImage {
    let (w, h) = image.dimensions();
    let mut out = vec![0u8; (w * h * 3) as usize];
    out.par_chunks_mut(w as usize * 3).zip(image.as_raw().par_chunks(w as usize * 3)).enumerate().for_each(|(y, (dst, src))| {
        for x in 0..w as usize {
            // Interleaved gradient noise: cheap, well spread, the same every run.
            let n = (52.982_918 * ((0.067_110_56 * x as f32 + 0.005_837_15 * y as f32).fract())).fract() - 0.5;
            for c in 0..3 {
                dst[x * 3 + c] = ((src[x * 3 + c] as f32 / 257.0) + n).round().clamp(0.0, 255.0) as u8;
            }
        }
    });
    RgbImage::from_raw(w, h, out).expect("buffer matches its dimensions")
}

/// Any picture to 8-bit RGB for display, preview or export. Pictures wider than 8 bits are dithered (never truncated),
/// so a smooth gradient does not band; 8-bit pictures convert exactly as before.
pub fn dynamic_to_rgb8_dithered(image: &DynamicImage) -> RgbImage {
    match image {
        DynamicImage::ImageRgb8(_) | DynamicImage::ImageLuma8(_) | DynamicImage::ImageLumaA8(_) | DynamicImage::ImageRgba8(_) => image.to_rgb8(),
        _ => to_rgb8_dithered(&image.to_rgb16()),
    }
}

/// Convenience for callers that want a `DynamicImage`.
pub fn develop_display(raw: &RawImage) -> Result<Option<DynamicImage>, String> {
    Ok(develop_display_rgb16(raw, &Look::default())?.map(DynamicImage::ImageRgb16))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Scan every neighbour: `local_ranges` must match it exactly.
    fn local_min_max_scan(l: &[f32], w: usize, h: usize, r: usize) -> (Vec<f32>, Vec<f32>) {
        let (mut lo, mut hi) = (vec![0f32; l.len()], vec![0f32; l.len()]);
        for y in 0..h {
            for x in 0..w {
                let (mut a, mut b) = (f32::MAX, f32::MIN);
                for yy in y.saturating_sub(r)..=(y + r).min(h - 1) {
                    for xx in x.saturating_sub(r)..=(x + r).min(w - 1) { a = a.min(l[yy * w + xx]); b = b.max(l[yy * w + xx]); }
                }
                lo[y * w + x] = a; hi[y * w + x] = b;
            }
        }
        (lo, hi)
    }

    #[test]
    fn streamed_richardson_lucy_is_the_plane_by_plane_one_exactly() {
        let mut seed = 99u32;
        for &(w, h, sigma) in &[(320usize, 320usize, 0.9f32), (37, 5, 1.1), (5, 37, 1.2), (3, 3, 0.9), (64, 300, 0.6), (1, 9, 0.9)] {
            let obs: Vec<f32> = (0..w * h).map(|i| { seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345); 0.002 + ((i % 13) as f32 / 13.0) * 0.5 + (seed >> 8) as f32 / 16_777_216.0 * 0.1 }).collect();
            let k = gaussian_kernel(sigma);
            // The previous version, plane by plane.
            let mut est = obs.clone();
            let (mut tmp, mut blurred, mut ratio, mut back) = (Vec::new(), Vec::new(), vec![0f32; obs.len()], Vec::new());
            for _ in 0..RL_ITERATIONS {
                blur_plane(&est, w, h, &k, &mut tmp, &mut blurred);
                for i in 0..obs.len() { ratio[i] = obs[i] / blurred[i].max(1e-6); }
                blur_plane(&ratio, w, h, &k, &mut tmp, &mut back);
                for i in 0..obs.len() { est[i] *= back[i].clamp(1.0 / RL_MAX_STEP, RL_MAX_STEP); }
            }
            assert!(richardson_lucy(&obs, w, h, &k, RL_ITERATIONS) == est, "{w} x {h}, sigma {sigma}");
        }
    }

    #[test]
    fn local_ranges_match_a_full_scan_at_every_size() {
        let mut seed = 12345u32;
        for &(w, h) in &[(1, 1), (1, 7), (7, 1), (2, 3), (5, 5), (9, 4), (17, 13), (64, 33), (3, 40), (320, 288)] {
            let l: Vec<f32> = (0..w * h).map(|_| { seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345); (seed >> 8) as f32 / 16_777_216.0 }).collect();
            let ranges = local_ranges(&l, w, h);
            for (k, r) in [1, 2, 4].into_iter().enumerate() {
                assert!(ranges[k] == local_min_max_scan(&l, w, h, r), "{w} x {h}, radius {r}");
            }
        }
    }

    /// Capture sharpening as on a Nikon Z body, with the 1.1 px blur the test scenes are made with.
    const TEST_CAPTURE: Capture = Capture { sigma: 1.1, texture_boost: NIKON_Z_TEXTURE_BOOST, colour_step: 2 };

        #[test]
    fn as_shot_white_reads_daylight_and_tungsten_from_xyz() {
        // With an identity "camera" (camera RGB = XYZ), the neutral is the illuminant's own XYZ.
        let identity = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        let d65 = super::as_shot_from(&identity, [0.95047, 1.0, 1.08883]).unwrap();
        assert!((d65.0 - 6504.0).abs() < 60.0, "D65 gave {}", d65.0);
        assert!(d65.1.abs() < 0.004, "D65 Duv {}", d65.1);
        let a = super::as_shot_from(&identity, [1.09850, 1.0, 0.35585]).unwrap();
        assert!((a.0 - 2856.0).abs() < 40.0, "illuminant A gave {}", a.0);
        // A green-tinted white sits above the locus.
        let green = super::as_shot_from(&identity, [0.90, 1.0, 1.0]).unwrap();
        assert!(green.1 > 0.0);
        // Impossible whites give no number at all, never a guess.
        assert!(super::as_shot_from(&identity, [0.0, 0.0, 1.0]).is_none());
        assert!(super::as_shot_from(&[0.0; 9], [1.0, 1.0, 1.0]).is_none());
    }

    #[test]
    fn invalid_white_balance_fails_closed_without_nonfinite_pixels() {
        assert_eq!(validated_wb([f32::NAN; 4]).unwrap(), [1.0; 3]);
        for wb in [
            [f32::INFINITY, 1.0, 1.0, 1.0],
            [1.0, f32::INFINITY, 1.0, 1.0],
            [1.0, 1.0, f32::NEG_INFINITY, 1.0],
            [1.0, 0.0, 1.0, 1.0],
            [f32::NAN, 1.0, 1.0, 1.0],
            [f32::MAX, f32::MIN_POSITIVE, 1.0, 1.0],
        ] {
            assert!(validated_wb(wb).is_err(), "{wb:?}");
        }
        assert_eq!(validated_wb([2.0, 1.0, 1.5, 1.0]).unwrap(), [2.0, 1.0, 1.5]);
    }

    #[test]
    fn the_nine_value_median_is_the_sorted_middle() {
        let mut seed = 0x1234_5678_u32;
        for _ in 0..20000 {
            let v: [f32; 9] = std::array::from_fn(|_| { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; (seed % 7) as f32 - 3.0 + (seed % 1000) as f32 * 1e-3 });
            let mut sorted = v;
            sorted.sort_by(f32::total_cmp);
            assert_eq!(median9(v), sorted[4], "{v:?}");
        }
    }

    #[test]
    fn camera_colour_matrix_must_be_finite_and_invertible() {
        let identity = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        assert!(validated_matrix(&identity).is_ok());
        assert!(validated_matrix(&identity[..8]).is_err());
        let mut invalid = identity;
        invalid[2] = f32::INFINITY;
        assert!(validated_matrix(&invalid).is_err());
        invalid = identity;
        invalid[2] = f32::NAN;
        assert!(validated_matrix(&invalid).is_err());
        assert!(validated_matrix(&[1.0; 9]).is_err());
        assert!(validated_matrix(&[0.0; 9]).is_err());
        // Determinant is nonzero and exceeds the former absolute threshold,
        // but the inverse amplifies small colour errors by many orders.
        assert!(validated_matrix(&[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0e-8]).is_err());
        assert!(validated_matrix(&[1.0e20, 0.0, 0.0, 0.0, 1.0e20, 0.0, 0.0, 0.0, 1.0e20]).is_err());
        assert!(validated_matrix(&[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0e-3]).is_ok());

    }


    /// A synthetic Bayer frame with texture, a default crop at odd offsets and a portrait orientation, as rawler reads
    /// it from a DNG. Sizes are deliberately not multiples of the strip height.
    #[cfg(feature = "nikon-he")]
    fn synthetic_raw(width: usize, height: usize) -> RawImage {
        let mut seed = 0x2545_f491_u32;
        let pixels = (0..width * height).map(|i| {
            seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5;
            let (x, y) = (i % width, i / width);
            (1008 + ((x * 37 + y * 11) % 9000) + (seed % 400) as usize) as u16
        }).collect();
        let decoded = ticoraw::DecodedRaw {
            make: "NIKON CORPORATION".into(), model: "NIKON Z 8".into(),
            image: ticoraw::CfaImage { width, height, pixels },
            color: ticoraw::ColorInfo { cfa_pattern: [0, 1, 1, 2], black_level: [1008, 1010, 1009, 1007], white_level: 15520,
                color_matrix: Some([(9000, 10000), (-2000, 10000), (-500, 10000), (-4000, 10000), (12000, 10000), (1500, 10000), (-800, 10000), (2200, 10000), (6000, 10000)]),
                as_shot_neutral: Some([(1, 2), (1, 1), (2, 3)]) },
            orientation: 6,
            crop: Some(ticoraw::Crop { x: 6, y: 5, width: width - 13, height: height - 11 }),
            baseline_exposure: None,
        };
        let dng = ticoraw::dng::encode_uncompressed_dng(&decoded).unwrap();
        crate::nikon_he::decode_sensor(&dng).unwrap().0
    }

    #[cfg(feature = "nikon-he")]
    #[test]
    fn strips_give_exactly_the_whole_frame_result() {
        for (w, h) in [(96, 64), (640, 531), (1000, 2 * STRIP_ROWS + 37)] {
            let raw = synthetic_raw(w, h);
            assert!(strip_plan(&raw).is_some(), "{w}x{h}: a Bayer frame takes the strip path");
            let whole = develop_display_rgb16_whole(&raw, &Look::default()).unwrap().unwrap();
            let strips = develop_display_rgb16(&raw, &Look::default()).unwrap().unwrap();
            assert_eq!(strips.dimensions(), whole.dimensions(), "{w}x{h}: size");
            let differing = strips.as_raw().iter().zip(whole.as_raw()).filter(|(a, b)| a != b).count();
            assert_eq!(differing, 0, "{w}x{h}: {differing} samples differ");
        }
    }

    #[cfg(feature = "nikon-he")]
    #[test]
    fn strips_give_exactly_the_whole_frame_result_with_lens_geometry_before_sharpening() {
        // Distortion and lateral colour now run on the assembled picture before refining (sharpening), so they see the
        // whole frame however it was developed; strips and the whole frame must still agree to the last bit.
        let warp = crate::lens_correction::Warp { planes: vec![[1.004, -0.03, 0.0, 0.0, 0.0, 0.0], [1.0, -0.03, 0.0, 0.0, 0.0, 0.0], [0.996, -0.03, 0.0, 0.0, 0.0, 0.0]], cx: 0.5, cy: 0.5 };
        for (w, h) in [(640, 531), (1000, 2 * STRIP_ROWS + 37)] {
            let raw = synthetic_raw(w, h);
            let geometry = |picture: &mut ImageBuffer<Rgb<u16>, Vec<u16>>| {
                let (pw, ph) = (picture.width() as f64, picture.height() as f64);
                crate::lens_correction::apply_warp(&warp, picture, (0.0, 0.0), 1.0, (pw, ph));
            };
            let strips = develop_display_rgb16_with(&raw, &Look::default(), false, |p, _| geometry(p)).unwrap().unwrap();
            let (mut whole, _) = develop_unrefined(&raw, &Look::default(), false, true).unwrap().unwrap();
            geometry(&mut whole);
            let (ww, wh) = (whole.width() as usize, whole.height() as usize);
            refine(&mut whole, ww, wh, &Look::default(), capture_for(&raw, &Look::default(), false));
            assert_eq!(strips.dimensions(), whole.dimensions(), "{w}x{h}: size");
            let differing = strips.as_raw().iter().zip(whole.as_raw()).filter(|(a, b)| a != b).count();
            assert_eq!(differing, 0, "{w}x{h}: {differing} samples differ");
            // And the geometry really ran before refining: the same develop without it differs.
            let plain = develop_display_rgb16(&raw, &Look::default()).unwrap().unwrap();
            assert!(plain.as_raw() != strips.as_raw(), "{w}x{h}: the warp changed the picture");
        }
    }

    /// The full develop shrunk by half, averaging each 2 x 2 block (for comparing with the half-size develop).
    #[cfg(feature = "nikon-he")]
    fn halved(image: &ImageBuffer<Rgb<u16>, Vec<u16>>) -> Vec<f32> {
        let (w, h) = (image.width() as usize / 2, image.height() as usize / 2);
        let mut out = vec![0f32; w * h * 3];
        for y in 0..h { for x in 0..w { for c in 0..3 {
            let at = |dx: usize, dy: usize| image.as_raw()[((2 * y + dy) * image.width() as usize + 2 * x + dx) * 3 + c] as f32;
            out[(y * w + x) * 3 + c] = (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4.0;
        }}}
        out
    }

    #[cfg(feature = "nikon-he")]
    #[test]
    fn the_half_size_develop_is_the_same_picture_at_half_the_size() {
        for (w, h) in [(96, 64), (640, 531)] {
            let raw = synthetic_raw(w, h);
            let full = develop_display_rgb16(&raw, &Look::default()).unwrap().unwrap();
            let half = develop_display_rgb16_half(&raw, &Look::default()).unwrap().unwrap();
            assert_eq!(half.dimensions(), (full.width() / 2, full.height() / 2), "{w}x{h}: half the width and height");
            let reference = halved(&full);
            // Same colour and tone: each channel's average within 1% of full scale; most pixels close.
            for c in 0..3 {
                let mean = |v: &[f32]| v.iter().skip(c).step_by(3).sum::<f32>() / (v.len() / 3) as f32;
                let got: Vec<f32> = half.as_raw().iter().map(|&v| v as f32).collect();
                let diff = (mean(&got) - mean(&reference)).abs() / 65535.0;
                assert!(diff < 0.01, "{w}x{h} channel {c}: average differs by {diff}");
            }
            let close = half.as_raw().iter().zip(&reference).filter(|(a, b)| (**a as f32 - **b).abs() < 0.06 * 65535.0).count();
            assert!(close as f32 > 0.9 * reference.len() as f32, "{w}x{h}: only {close} of {} samples close", reference.len());
        }
    }


    /// Optional, real files: KESTREL_RAW_SAMPLES=<folder>. Every RAW that decodes must develop identically in strips.
    #[test]
    fn real_files_develop_identically_in_strips() {
        let Some(folder) = std::env::var_os("KESTREL_RAW_SAMPLES") else { return };
        let mut checked = 0;
        for entry in std::fs::read_dir(folder).expect("samples folder").flatten() {
            let Ok(bytes) = std::fs::read(entry.path()) else { continue };
            let Ok((raw, _)) = crate::nikon_he::decode_sensor(&bytes) else { continue };
            if strip_plan(&raw).is_none() { continue }
            let whole = develop_display_rgb16_whole(&raw, &Look::default()).unwrap().unwrap();
            let strips = develop_display_rgb16(&raw, &Look::default()).unwrap().unwrap();
            assert_eq!(strips.dimensions(), whole.dimensions(), "{}", entry.path().display());
            assert!(strips.as_raw() == whole.as_raw(), "{}: strip develop differs", entry.path().display());
            checked += 1;
        }
        eprintln!("RAW files developed identically in strips: {checked}");
    }

    #[test]
    fn colours_outside_srgb_are_compressed_smoothly_keeping_luminance_and_hue() {
        let luminance = |c: [f32; 3]| R709 * c[0] + G709 * c[1] + B709 * c[2];
        // A saturated yellow with blue below zero (the K-3 III sample's sticker): it used to be cut to blue 0, as every
        // more saturated yellow was, so gradations and noise inside it collapsed onto one edge.
        let mut last_blue = -1.0f32;
        for k in 0..=20 {
            let blue = 0.05 - 0.01 * k as f32;
            let c = [0.95, 0.75, blue];
            let y = luminance(c);
            let out = compress_gamut(c, y);
            assert!(out.iter().all(|&v| v >= 0.0), "inside sRGB: {out:?}");
            assert!((luminance(out) - y).abs() < 1e-4, "luminance kept: {out:?}");
            // Hue: the channels' differences from luminance keep their proportions.
            let (d0, d1) = (c[0] - y, c[1] - y);
            let (e0, e1) = (out[0] - y, out[1] - y);
            assert!((d0 / d1 - e0 / e1).abs() < 1e-3, "hue kept: {c:?} -> {out:?}");
            if blue < 0.0 { assert!(out[2] > 0.0, "a yellow beyond the edge keeps a little blue: {out:?}"); }
            // Ever more saturated input never comes out less saturated (no fold-back).
            assert!(out[2] <= last_blue + 1e-6 || last_blue < 0.0, "monotonic: blue {} after {}", out[2], last_blue);
            last_blue = out[2];
        }
        // Colours well inside sRGB are left exactly as they are.
        for c in [[0.5, 0.4, 0.3], [0.2, 0.6, 0.3], [0.45, 0.45, 0.45]] {
            assert_eq!(compress_gamut(c, luminance(c)), c);
        }
    }

    #[test]
    fn shoulder_is_continuous_monotonic_and_never_reaches_a_wall() {
        let look = Look::default();
        let mut last = 0.0;
        for i in 1..=4000 {
            let v = i as f32 / 500.0; // scene light up to 8x diffuse white
            let out = tone([v, v, v], &look, srgb_tables())[0];
            assert!(out >= last - 1e-6, "monotonic at {v}");
            assert!(out < 1.0, "a bright value is compressed, not clipped, at {v}");
            last = out;
        }
        // Midtones are untouched by the shoulder.
        let mid = tone([0.18, 0.18, 0.18], &look, srgb_tables())[0];
        assert!((mid - 0.18).abs() < 1e-4);
    }

    #[test]
    fn tone_keeps_hue_below_the_shoulder_and_moves_bright_colour_towards_white() {
        let look = Look::default();
        let orange = [0.30, 0.12, 0.03];
        let out = tone(orange, &look, srgb_tables());
        assert!((out[1] / out[0] - orange[1] / orange[0]).abs() < 1e-4, "ratios kept below the shoulder");
        let hot = tone([3.0, 1.2, 0.3], &look, srgb_tables());
        assert!(hot[2] / hot[0] > 0.1, "a very bright orange gains some white instead of a flat channel clip");
        assert!(hot[0] < 1.0);
    }

    #[test]
    fn clipped_sensor_channels_are_rebuilt_not_left_magenta() {
        // Green clipped at 1.0 while red and blue (with WB gains 2.0 and 1.5) read higher: classic magenta highlight.
        let clip = [2.0, 1.0, 1.5];
        let blown = [2.0, 1.0, 1.5];
        let rebuilt = reconstruct_highlights(blown, clip, 1.0);
        assert!((rebuilt[0] - rebuilt[1]).abs() < 1e-5 && (rebuilt[1] - rebuilt[2]).abs() < 1e-5, "neutral, not magenta");
        let safe = [0.5, 0.4, 0.3];
        assert_eq!(reconstruct_highlights(safe, clip, 1.0), safe, "unclipped pixels are untouched");
    }

    #[test]
    fn partial_sensor_clipping_does_not_flatten_a_highlight_ramp() {
        let clip = [1.55, 1.0, 1.54];
        let look = with_highlight_headroom(&Look::for_camera_look(), 1.0);
        let gain = 2f32.powf(look.baseline_ev);
        let display = |blue| {
            let c = reconstruct_highlights([clip[0], clip[1], blue], clip, 1.0);
            let linear = tone(c.map(|v| v * gain), &look, srgb_tables());
            (encode_srgb(&srgb_tables().encode, linear[0]) * 65535.0).round() as u16
        };
        // Two channels are already saturated. The third still sees increasing light.
        let ramp: Vec<_> = (0..=32).map(|i| display(0.52 + i as f32 * 0.01)).collect();
        assert!(ramp.windows(2).all(|pair| pair[0] < pair[1]), "{ramp:?}");
        assert!(ramp[32] - ramp[0] > 500, "the roll-off leaves usable room for the gradient: {ramp:?}");
    }

    fn test_transform(ev_push: f32) -> PixelTransform {
        let look = Look::default();
        let look = Look { baseline_ev: look.baseline_ev + ev_push, ..look };
        PixelTransform { wb: [2.0, 1.0, 1.5], cam2rgb: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], gain: 2f32.powf(look.baseline_ev), look, headroom: 0.0, tables: srgb_tables() }
    }

    fn run_row(t: &PixelTransform, row: &[[f32; 3]]) -> Vec<u16> {
        let mut out = vec![0u16; row.len() * 3];
        t.row(row, &mut out);
        out
    }

    #[test]
    fn exposure_push_up_to_one_ev_adds_no_new_pure_white_near_clip() {
        // Neutral sensor values approaching (not reaching) saturation, after WB neutral (raw = 1/wb * level).
        let wb = [2.0f32, 1.0, 1.5];
        let row: Vec<[f32; 3]> = (0..=40).map(|i| { let l = 0.30 + 0.0175 * i as f32; [l / wb[0], l / wb[1], l / wb[2]] }).collect();
        for push in [0.0, 0.25, 0.5, 0.75, 1.0] {
            let out = run_row(&test_transform(push), &row);
            assert!(out.iter().all(|&v| v < 65535), "push {push}: a highlight became pure white: {:?}", &out[out.len() - 6..]);
        }
    }

    #[test]
    fn tones_stay_monotonic_through_the_shoulder() {
        let wb = [2.0f32, 1.0, 1.5];
        let row: Vec<[f32; 3]> = (0..=400).map(|i| { let l = 0.0025 * i as f32; [l / wb[0], l / wb[1], l / wb[2]] }).collect();
        for push in [0.0, 1.0] {
            let out = run_row(&test_transform(push), &row);
            let g: Vec<u16> = out.chunks_exact(3).map(|p| p[1]).collect();
            assert!(g.windows(2).all(|w| w[0] <= w[1]), "push {push}: tone reversed");
        }
    }

    #[test]
    fn partially_clipped_neutral_is_rebuilt_neutral_from_its_neighbours() {
        let wb = [2.0f32, 1.0, 1.5];
        let clip = wb;
        // Neutral neighbours at 80% of saturation; the centre pixel saw more light, green saturated, red and blue not.
        let n = 0.8f32;
        let mut row = vec![[n / wb[0], n / wb[1], n / wb[2]]; 9];
        // Scene level 1.3 after WB: green reads its saturation 1.0, red and blue still record 1.3.
        row[4] = [1.3 / wb[0], 1.0, 1.3 / wb[2]];
        let rebuilt = rebuild_from_neighbours(&row, 4, wb, clip).expect("one channel clipped, donors near");
        let (r, g, b) = (rebuilt[0], rebuilt[1], rebuilt[2]);
        assert!((r - g).abs() / r < 1e-4 && (g - b).abs() / g < 1e-4, "neutral stays neutral: {rebuilt:?}");
        assert!((g - 1.3).abs() < 1e-3, "the clipped channel is rebuilt above saturation, not flattened: {g}");
        // Fully clipped stays to the honest white path; nothing clipped is left alone.
        let all = [1.0, 1.0, 1.0];
        row[4] = all;
        assert_eq!(rebuild_from_neighbours(&row, 4, wb, clip), None);
        assert_eq!(rebuild_from_neighbours(&row, 0, wb, clip), None);
        // A partially clipped pixel with no donor nearby falls back to the existing neutral estimate.
        let lonely = [[0.97f32, 1.0, 0.97]; 30];
        assert_eq!(rebuild_from_neighbours(&lonely, 15, wb, clip), None);
    }

    #[test]
    fn mixed_clipped_cores_and_fringes_fade_out_the_neighbour_estimate() {
        let wb = [2.0, 1.0, 1.5];
        let mut row = [[0.4, 0.8, 0.8 / 1.5]; 9];
        row[4] = [1.0, 1.0, 0.60];
        let balanced = [2.0, 1.0, 0.60 * 1.5];
        let rebuilt = rebuild_from_neighbours(&row, 4, wb, wb).unwrap();
        assert_eq!(highlight_colour(&row, 4, wb, wb, 0.0), rebuilt, "isolated clipping keeps the ratio path");
        let guarded = reconstruct_highlights(balanced, wb, 1.0);
        assert_ne!(rebuilt, guarded);
        assert_eq!(highlight_colour(&row, 4, wb, wb, 1.0), guarded, "mixed clipping keeps the smoother transition");
        let safe_mid = reconstruct_highlights(balanced, wb, 0.5);
        let mixed = highlight_colour(&row, 4, wb, wb, 0.5);
        for i in 0..3 {
            assert!((mixed[i] - (rebuilt[i] + safe_mid[i]) / 2.0).abs() < 1e-6);
        }
        assert_eq!(highlight_colour(&row, 0, wb, wb, 1.0), std::array::from_fn(|i| row[0][i] * wb[i]));
    }

    #[test]
    fn midtones_are_unchanged_by_highlight_rebuild() {
        let t = test_transform(0.0);
        let row: Vec<[f32; 3]> = (0..64).map(|i| [0.05 + 0.004 * i as f32, 0.08 + 0.003 * i as f32, 0.06 + 0.002 * i as f32]).collect();
        // The rebuild only acts on clipped channels, so every midtone pixel takes the unchanged path.
        for x in 0..row.len() {
            assert_eq!(rebuild_from_neighbours(&row, x, t.wb, t.wb), None);
            let balanced = [row[x][0] * t.wb[0], row[x][1] * t.wb[1], row[x][2] * t.wb[2]];
            assert_eq!(reconstruct_highlights(balanced, t.wb, 0.0), balanced);
        }
    }

    #[test]
    fn extra_headroom_needs_both_a_clipped_core_and_partial_clipping() {
        assert_eq!(headroom_for_coverage(0, 800, 10_000), 0.0);
        assert_eq!(headroom_for_coverage(800, 0, 10_000), 0.0);
        assert_eq!(headroom_for_coverage(50, 400, 10_000), 0.0);
        let transition = headroom_for_coverage(125, 400, 10_000);
        assert!(transition > 0.0 && transition < 1.0);
        assert_eq!(headroom_for_coverage(400, 400, 10_000), 1.0);
    }

    fn noisy_patch(w: usize, h: usize, edge: bool) -> Vec<u16> {
        // Deterministic speckle in chroma only, around a mid grey (optionally with a sharp vertical luminance edge).
        let mut v = vec![0u16; w * h * 3];
        for y in 0..h { for x in 0..w {
            let base = if edge && x >= w / 2 { 0.75 } else { 0.35 };
            let n = (((x * 7919 + y * 104729) % 97) as f32 / 97.0 - 0.5) * 0.08;
            let p = [base + n, base - n * 0.5, base - n];
            for c in 0..3 { v[(y * w + x) * 3 + c] = (p[c].clamp(0.0, 1.0) * 65535.0) as u16; }
        }}
        v
    }

    fn chroma_spread(v: &[u16]) -> f32 {
        let mut s = 0f32;
        for p in v.chunks_exact(3) { s += ((p[0] as f32 - p[2] as f32) / 65535.0).abs(); }
        s / (v.len() / 3) as f32
    }

    #[test]
    fn colour_speckle_is_reduced_and_a_luminance_edge_survives() {
        let (w, h) = (64, 48);
        let look = Look { sharpen: 0.0, ..Look::default() };
        let mut v = noisy_patch(w, h, true);
        let before = chroma_spread(&v);
        refine(&mut v, w, h, &look, TEST_CAPTURE);
        assert!(chroma_spread(&v) < before * 0.5, "colour noise at least halved");
        let left = v[(20 * w + 10) * 3 + 1] as f32 / 65535.0;
        let right = v[(20 * w + 54) * 3 + 1] as f32 / 65535.0;
        assert!(right - left > 0.35, "the edge between dark and light stays sharp: {left} vs {right}");
    }

    #[test]
    fn high_iso_colour_noise_with_luminance_noise_is_smoothed_too() {
        // Like ISO 10000: strong colour speckle AND luminance grain. A fixed smoothing level read the grain as detail.
        let (w, h) = (96, 64);
        let mut v = vec![0u16; w * h * 3];
        for y in 0..h { for x in 0..w {
            let hash = |k: usize| ((x * 7919 + y * 104729 + k * 15485863) % 101) as f32 / 101.0 - 0.5;
            // Demosaicing ties colour noise to the grain, which is what let it through the guide as if it were detail.
            let grain = hash(1) * 0.12;
            let colour = grain * 0.8 + hash(2) * 0.06;
            let p = [0.5 + grain + colour, 0.5 + grain - colour * 0.5, 0.5 + grain - colour];
            for c in 0..3 { v[(y * w + x) * 3 + c] = (p[c].clamp(0.0, 1.0) * 65535.0) as u16; }
        }}
        let before = chroma_spread(&v);
        refine(&mut v, w, h, &Look { sharpen: 0.0, ..Look::default() }, TEST_CAPTURE);
        assert!(chroma_spread(&v) < before * 0.15, "colour noise cut to under 15% (a fixed level left 27%): {} -> {}", before, chroma_spread(&v));
    }

    #[test]
    fn a_clean_photo_is_measured_as_clean() {
        let plane: Vec<f32> = (0..64 * 64).map(|i| 0.1 + 0.8 * (i % 64) as f32 / 64.0).collect();
        let profile = flat_noise_profile(&plane, 64, 64).unwrap();
        assert!(profile.iter().all(|&v| v < 0.001), "a smooth gradient has no noise: {profile:?}");
    }

    /// Deterministic standard normal values (Box-Muller on a xorshift).
    fn gaussian(seed: &mut u32) -> f32 {
        let mut next = || { *seed ^= *seed << 13; *seed ^= *seed >> 17; *seed ^= *seed << 5; (*seed as f32 + 1.0) / (u32::MAX as f32 + 2.0) };
        let (u, v) = (next(), next());
        (-2.0 * u.ln()).sqrt() * (std::f32::consts::TAU * v).cos()
    }

    #[test]
    fn the_flat_block_noise_reading_is_the_true_noise_on_pure_noise() {
        let (w, h) = (400, 300);
        let mut seed = 0x1234_5678;
        for sigma in [0.002f32, 0.01, 0.03] {
            let plane: Vec<f32> = (0..w * h).map(|_| 0.45 + sigma * gaussian(&mut seed)).collect();
            let read = profile_typical(&flat_noise_profile(&plane, w, h).unwrap());
            assert!((read / sigma - 1.0).abs() < 0.08, "sigma {sigma}: read {read} ({:.3} of the truth)", read / sigma);
        }
    }

    /// A low-ISO landscape at half resolution: a flat bright sky (top quarter) over leaves, each leaf an 8 px patch
    /// of its own brightness (strong texture) and its own colour (yellow-green or blue-green, independent of brightness),
    /// with a little noise everywhere. Returns (luma plane, display RGB 16-bit at full size 2w x 2h, leaf chroma Cb-Cr).
    fn leaves_under_sky(w: usize, h: usize, noise: f32) -> (Vec<f32>, Vec<u16>) {
        let mut seed = 0x0bad_5eed;
        let leaf = |x: usize, y: usize, k: u32| -> f32 {
            // A hash of the leaf cell (irregular 8 px cells) to 0..1.
            let (cx, cy) = ((x + (y / 8) * 3) / 8, y / 8);
            let mut s = (cx as u32).wrapping_mul(0x9E37_79B1) ^ (cy as u32).wrapping_mul(0x85EB_CA77) ^ k.wrapping_mul(0xC2B2_AE3D);
            s ^= s >> 15; s = s.wrapping_mul(0x2C1B_3C6D); s ^= s >> 12;
            (s % 1000) as f32 / 1000.0
        };
        let (fw, fh) = (2 * w, 2 * h);
        let mut rgb = vec![0u16; fw * fh * 3];
        for y in 0..fh { for x in 0..fw {
            let p = if y < fh / 4 { [0.80, 0.86, 0.93] } else {
                let l = 0.15 + 0.35 * leaf(x, y, 1);
                let warm = if leaf(x, y, 2) > 0.5 { 1.0 } else { -1.0 };
                // Yellow-green or blue-green at the same brightness.
                [l * (0.75 + 0.2 * warm), l * 1.25, l * (0.45 - 0.25 * warm)]
            };
            for c in 0..3 { rgb[(y * fw + x) * 3 + c] = ((p[c] + noise * gaussian(&mut seed)).clamp(0.0, 1.0) * 65535.0) as u16; }
        }}
        let luma: Vec<f32> = (0..w * h).map(|i| {
            let (x, y) = (i % w, i / w);
            let at = |dx: usize, dy: usize| { let j = ((2 * y + dy) * fw + 2 * x + dx) * 3; (0..3).map(|c| [R709, G709, B709][c] * rgb[j + c] as f32 / 65535.0).sum::<f32>() };
            (at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4.0
        }).collect();
        (luma, rgb)
    }

    /// Flat grey with high-ISO noise: luminance grain (`grain`, per channel) and colour blotches several pixels
    /// across (white noise blurred by sigma `size` px, RMS `colour` on each colour difference), 16-bit RGB.
    fn blotchy_grey(w: usize, h: usize, grain: f32, colour: f32, size: f32) -> Vec<u16> {
        let mut seed = 0x5eed_b10bu32;
        let field = |seed: &mut u32| -> Vec<f32> {
            let white: Vec<f32> = (0..w * h).map(|_| gaussian(seed)).collect();
            let (mut tmp, mut out) = (Vec::new(), Vec::new());
            blur_plane(&white, w, h, &gaussian_kernel(size), &mut tmp, &mut out);
            let rms = (out.iter().map(|v| v * v).sum::<f32>() / out.len() as f32).sqrt();
            out.iter().map(|v| v * colour / rms).collect()
        };
        let (cb, cr) = (field(&mut seed), field(&mut seed));
        (0..w * h).flat_map(|i| {
            let l = 0.45 + grain * gaussian(&mut seed);
            let (r, b) = (l + cr[i], l + cb[i]);
            let g = (l - R709 * r - B709 * b) / G709;
            [r, g, b].map(|v| (v.clamp(0.0, 1.0) * 65535.0) as u16)
        }).collect()
    }

    /// RMS of the colour differences (red and blue minus luminance) after a sigma-1 blur: blotches, not speckle.
    fn blotch_rms(v: &[u16], w: usize, h: usize) -> f32 {
        let mut total = 0f32;
        for c in [0, 2] {
            let d: Vec<f32> = v.chunks_exact(3).map(|p| {
                let p = [p[0], p[1], p[2]].map(|x| x as f32 / 65535.0);
                p[c] - (R709 * p[0] + G709 * p[1] + B709 * p[2])
            }).collect();
            let (mut tmp, mut s) = (Vec::new(), Vec::new());
            blur_plane(&d, w, h, &gaussian_kernel(1.0), &mut tmp, &mut s);
            let m = s.iter().sum::<f32>() / s.len() as f32;
            total += s.iter().map(|x| (x - m) * (x - m)).sum::<f32>() / s.len() as f32;
        }
        (total / 2.0).sqrt()
    }

    #[test]
    fn high_iso_colour_blotches_are_removed_not_kept_as_colour_detail() {
        // ISO 2000-like: luminance grain and colour noise in blotches about 6 px across, on a flat sky. Neighbouring
        // samples of a blotch are nearly equal, so the fine colour noise reading saw a fraction of it and the blotches
        // were put back as colour detail (77% of them remained; now about 36%).
        let (w, h) = (256, 192);
        let original = blotchy_grey(w, h, 0.02, 0.02, 2.5);
        let mut refined = original.clone();
        refine(&mut refined, w, h, &Look { sharpen: 0.0, ..Look::for_camera_look() }, TEST_CAPTURE);
        let (before, after) = (blotch_rms(&original, w, h), blotch_rms(&refined, w, h));
        assert!(after < 0.45 * before, "colour blotches cut to under 45%: {before:.4} -> {after:.4} ({:.2})", after / before);
    }

    #[test]
    fn leaf_texture_is_not_read_as_noise() {
        // The old whole-frame median read the leaves (here 0.07, as the Z 8 sample's 0.016 to 0.019 at ISO 64) and
        // smoothed the colour as for ISO 10000. Flat blocks read the noise.
        let (w, h) = (320, 240);
        let (luma, _) = leaves_under_sky(w, h, 0.002);
        let profile = flat_noise_profile(&luma, w, h).unwrap();
        // The half-resolution luma noise: four samples averaged, three channels weighted.
        let truth = 0.002 * (R709 * R709 + G709 * G709 + B709 * B709).sqrt() / 2.0;
        assert!(profile_typical(&profile) < 3.0 * truth + 0.0005, "read {profile:?}, true noise {truth}");
        assert!(profile_typical(&profile) < FINE_CHROMA_NOISE, "a clean photo gets the fine window");
    }

    #[test]
    fn leaf_colours_are_not_smoothed_into_each_other_on_a_clean_photo() {
        // Yellow-green and blue-green leaves side by side at the same brightness: on a clean photo each keeps its own
        // colour. With the texture read as noise the colours were averaged over a 34 px window (painterly foliage).
        let (w, h) = (320, 240);
        let (_, original) = leaves_under_sky(w, h, 0.002);
        let mut refined = original.clone();
        refine(&mut refined, 2 * w, 2 * h, &Look { sharpen: 0.0, ..Look::default() }, TEST_CAPTURE);
        // Mean change of the warm-cool colour (red minus blue) averaged over 5 x 5 pixels (so a softer edge between two
        // leaves, as in any JPEG's half-size colour, doesn't count; mixing leaves over a wider window does), against the
        // colour difference between leaves.
        let (fw, fh) = (2 * w, 2 * h);
        let rb5 = |v: &[u16], x: usize, y: usize| -> f64 {
            let mut s = 0f64;
            for yy in y - 2..=y + 2 { for xx in x - 2..=x + 2 { s += (v[(yy * fw + xx) * 3] as f64 - v[(yy * fw + xx) * 3 + 2] as f64) / 65535.0; } }
            s / 25.0
        };
        let (mut change, mut contrast, mut n) = (0f64, 0f64, 0f64);
        for y in (fh / 4 + 16..fh - 16).step_by(2) { for x in (16..fw - 16).step_by(2) {
            let (a, b) = (rb5(&original, x, y), rb5(&refined, x, y));
            change += (b - a).abs();
            contrast += a.abs();
            n += 1.0;
        }}
        let (change, contrast) = (change / n, contrast / n);
        assert!(change < 0.2 * contrast, "leaf colours kept: changed by {change:.4} against {contrast:.4}");
    }

    #[test]
    fn sharpening_never_amplifies_noise_on_a_flat_patch() {
        let (w, h) = (64, 48);
        let look = Look { chroma_denoise: 0.0, ..Look::default() };
        let mut v = noisy_patch(w, h, false);
        let before: Vec<u16> = v.clone();
        refine(&mut v, w, h, &look, TEST_CAPTURE);
        let luma = |p: &[u16]| 0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32;
        let spread = |x: &[u16]| { let l: Vec<f32> = x.chunks_exact(3).map(luma).collect(); let m = l.iter().sum::<f32>() / l.len() as f32; l.iter().map(|v| (v - m).abs()).sum::<f32>() / l.len() as f32 };
        assert!(spread(&v) <= spread(&before) * 1.05, "noise is not sharpened");
    }

    /// A sharp scene (bars and fine checks in linear light), blurred like a lens and sensor (Gaussian sigma 1.1 px),
    /// display-encoded, with a little noise: what capture sharpening gets. Returns (sharp, blurred) as 16-bit RGB.
    fn blurred_scene(w: usize, h: usize, noise: f32) -> (Vec<u16>, Vec<u16>) {
        let scene: Vec<f32> = (0..w * h).map(|i| {
            let (x, y) = (i % w, i / w);
            if x < w / 3 { if (x / 3) % 2 == 0 { 0.6 } else { 0.08 } }
            else if x < 2 * w / 3 { if ((x / 3) + (y / 3)) % 2 == 0 { 0.45 } else { 0.12 } }
            else { 0.05 + 0.4 * (((x * 7 + y * 13) % 17) as f32 / 17.0) }
        }).collect();
        let k = gaussian_kernel(1.1);
        let (mut tmp, mut blurred) = (Vec::new(), Vec::new());
        blur_plane(&scene, w, h, &k, &mut tmp, &mut blurred);
        let mut seed = 0x1234_5678u32;
        let encode = |plane: &[f32], noise: f32, seed: &mut u32| -> Vec<u16> {
            plane.iter().flat_map(|&v| {
                *seed ^= *seed << 13; *seed ^= *seed >> 17; *seed ^= *seed << 5;
                let n = ((*seed % 2001) as f32 / 1000.0 - 1.0) * noise;
                let d = (linear_to_srgb(v) + n).clamp(0.0, 1.0);
                [(d * 65535.0) as u16; 3]
            }).collect()
        };
        (encode(&scene, 0.0, &mut seed), encode(&blurred, noise, &mut seed))
    }

    fn fine_energy(v: &[u16], w: usize, h: usize, region: std::ops::Range<usize>) -> f64 {
        let g = |x: usize, y: usize| v[(y * w + x) * 3 + 1] as f64 / 65535.0;
        let (mut s, mut n) = (0f64, 0f64);
        for y in 4..h - 4 { for x in region.clone() {
            let l = 4.0 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1);
            s += l * l; n += 1.0;
        }}
        (s / n).sqrt()
    }

    #[test]
    fn capture_sharpening_restores_detail_the_lens_blur_spread_out() {
        let (w, h) = (300, 120);
        let (sharp, blurred) = blurred_scene(w, h, 0.002);
        let mut refined = blurred.clone();
        refine(&mut refined, w, h, &Look { chroma_denoise: 0.0, ..Look::default() }, TEST_CAPTURE);
        let mut old = blurred.clone();
        refine(&mut old, w, h, &Look { chroma_denoise: 0.0, sharpen: 0.0, flat_smoothing: 0.0, ..Look::default() }, TEST_CAPTURE);
        for (name, region) in [("bars", 6..w / 3 - 4), ("fine checks", w / 3 + 4..2 * w / 3 - 4)] {
            let truth = fine_energy(&sharp, w, h, region.clone());
            let (before, after) = (fine_energy(&blurred, w, h, region.clone()), fine_energy(&refined, w, h, region.clone()));
            assert!(after > before * 1.5, "{name}: fine detail restored ({:.2} -> {:.2} of the sharp scene)", before / truth, after / truth);
            assert!(after < truth * 1.15, "{name}: not pushed far past the real scene ({:.2})", after / truth);
        }
        assert_eq!(old, blurred, "with sharpening and smoothing off (and no colour work), the picture is untouched");
    }

    #[test]
    fn capture_sharpening_bounds_halos_at_a_hard_edge() {
        // A blurred step from dark to light: the sharpened edge may steepen, but may not ring far past either side.
        let (w, h) = (120, 40);
        let scene: Vec<f32> = (0..w * h).map(|i| if i % w < w / 2 { 0.03 } else { 0.5 }).collect();
        let (mut tmp, mut blurred) = (Vec::new(), Vec::new());
        blur_plane(&scene, w, h, &gaussian_kernel(1.1), &mut tmp, &mut blurred);
        let mut v: Vec<u16> = blurred.iter().flat_map(|&l| [(linear_to_srgb(l) * 65535.0) as u16; 3]).collect();
        refine(&mut v, w, h, &Look { chroma_denoise: 0.0, ..Look::default() }, TEST_CAPTURE);
        let (dark, light) = (linear_to_srgb(0.03), linear_to_srgb(0.5));
        let row: Vec<f32> = (0..w).map(|x| v[(20 * w + x) * 3] as f32 / 65535.0).collect();
        let (lo, hi) = (row.iter().copied().fold(1.0, f32::min), row.iter().copied().fold(0.0, f32::max));
        let step = light - dark;
        assert!(hi - light < 0.12 * step && dark - lo < 0.12 * step, "overshoot within 12% of the step: {:.3} / {:.3}", (hi - light) / step, (dark - lo) / step);
        let steepest = row.windows(2).map(|p| (p[1] - p[0]).abs()).fold(0.0, f32::max);
        let original = (0..w - 1).map(|x| (linear_to_srgb(blurred[20 * w + x + 1]) - linear_to_srgb(blurred[20 * w + x])).abs()).fold(0.0, f32::max);
        assert!(steepest > original * 1.2, "the edge is crisper: {steepest:.3} vs {original:.3}");
    }

    #[test]
    fn a_strong_edge_is_restored_less_than_texture() {
        // A blurred step from dark to light (a branch against the sky). Restored as fully as texture, strong edges came
        // out steeper than the camera's (Z 8 halos 60 to 63 levels against the camera's 54 to 57). At a strong edge the
        // clamp narrows to the 3 x 3 range and the restoration is cut.
        let (w, h) = (120, 40);
        let scene: Vec<f32> = (0..w * h).map(|i| if i % w < w / 2 { 0.01 } else { 0.85 }).collect();
        let (mut tmp, mut blurred) = (Vec::new(), Vec::new());
        blur_plane(&scene, w, h, &gaussian_kernel(1.1), &mut tmp, &mut blurred);
        let before: Vec<u16> = blurred.iter().flat_map(|&l| [(linear_to_srgb(l) * 65535.0) as u16; 3]).collect();
        let mut v = before.clone();
        refine(&mut v, w, h, &Look { chroma_denoise: 0.0, ..Look::default() }, TEST_CAPTURE);
        let g = |v: &[u16], x: usize| v[(20 * w + x) * 3 + 1] as i32;
        // The steepest step across the edge, after over before: 1.60 with the uniform restoration, 1.23 now.
        let steepest = |v: &[u16]| (1..w).map(|x| (g(v, x) - g(v, x - 1)).abs()).max().unwrap() as f32;
        let gain = steepest(&v) / steepest(&before);
        assert!(gain > 1.1 && gain < 1.4, "the edge is sharpened, but held back: steepness x {gain:.2}");
        // And nothing rings far beyond the 3 x 3 range it had (4% of the step: a few levels at the edge's foot).
        let step = g(&before, w - 5) - g(&before, 5);
        let beyond = (1..w - 1).map(|x| {
            let (lo, hi) = ((x - 1..=x + 1).map(|xx| g(&before, xx)).min().unwrap(), (x - 1..=x + 1).map(|xx| g(&before, xx)).max().unwrap());
            (lo - g(&v, x)).max(g(&v, x) - hi).max(0)
        }).max().unwrap();
        assert!((beyond as f32) < 0.04 * step as f32, "overshoot beyond the 3 x 3 range: {:.3} of the step", beyond as f32 / step as f32);
    }

    /// Low-contrast fine texture (feather barbs, fur) beside a plain area: cells of 2 to 3 px between two close greys,
    /// blurred like a lens and sensor (sigma 1.1 px), display-encoded, with a little noise. Returns (sharp, blurred).
    fn soft_texture(w: usize, h: usize) -> (Vec<u16>, Vec<u16>) {
        let scene: Vec<f32> = (0..w * h).map(|i| {
            let (x, y) = (i % w, i / w);
            // A plain area on the left (so the noise can be read), irregular cells 2 to 3 px across on the right.
            if x < w / 3 { return 0.23; }
            let (cx, cy) = ((x + (y / 3) % 2) / 2, (y + (x / 2) % 3) / 3);
            if (cx * 7 + cy * 13 + cx * cy * 5) % 11 < 5 { 0.20 } else { 0.26 }
        }).collect();
        let (mut tmp, mut blurred) = (Vec::new(), Vec::new());
        blur_plane(&scene, w, h, &gaussian_kernel(1.1), &mut tmp, &mut blurred);
        let mut seed = 0x7e57_u32;
        let encode = |plane: &[f32], noise: f32, seed: &mut u32| -> Vec<u16> {
            plane.iter().flat_map(|&v| [((linear_to_srgb(v) + noise * gaussian(seed)).clamp(0.0, 1.0) * 65535.0) as u16; 3]).collect()
        };
        (encode(&scene, 0.0, &mut seed), encode(&blurred, 0.001, &mut seed))
    }

    #[test]
    fn fine_low_contrast_texture_is_restored_further_than_strong_edges() {
        // Feather edges came out a touch softer than the camera's (finest detail 0.84 to 0.98 of it): texture well above
        // the noise is now restored further, while strong edges are held back (see above).
        let (w, h) = (200, 120);
        let (sharp, blurred) = soft_texture(w, h);
        let mut refined = blurred.clone();
        refine(&mut refined, w, h, &Look { chroma_denoise: 0.0, ..Look::default() }, TEST_CAPTURE);
        let texture = w / 3 + 6..w - 6;
        let (truth, before, after) = (fine_energy(&sharp, w, h, texture.clone()), fine_energy(&blurred, w, h, texture.clone()), fine_energy(&refined, w, h, texture));
        assert!(after > truth * 0.32, "fine texture restored to {:.2} of the sharp scene (from {:.2}; 0.25 with the uniform restoration)", after / truth, before / truth);
        assert!(after < truth * 1.15, "not pushed far past the real scene ({:.2})", after / truth);
    }

    #[test]
    fn noise_only_areas_are_never_sharpened_and_left_as_they_are_by_default() {
        // Flat grey with luminance noise only (an out-of-focus wall). By default its noise is kept as it was, so own
        // denoise's blind noise model reads the real noise there; with flat-area smoothing turned on, less noise.
        let (w, h) = (200, 160);
        let mut seed = 0xdead_beefu32;
        let v: Vec<u16> = (0..w * h).flat_map(|_| {
            seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5;
            let d = 0.45 + ((seed % 2001) as f32 / 1000.0 - 1.0) * 0.02;
            [(d * 65535.0) as u16; 3]
        }).collect();
        let spread = |v: &[u16]| { let l: Vec<f32> = v.chunks_exact(3).map(|p| p[1] as f32).collect(); let m = l.iter().sum::<f32>() / l.len() as f32; (l.iter().map(|x| (x - m) * (x - m)).sum::<f32>() / l.len() as f32).sqrt() };
        let mut default = v.clone();
        refine(&mut default, w, h, &Look { chroma_denoise: 0.0, ..Look::default() }, TEST_CAPTURE);
        let (before, after) = (spread(&v), spread(&default));
        assert!(after >= before * 0.97 && after <= before * 1.05, "noise alone is neither smoothed nor sharpened by default: {before:.0} -> {after:.0}");
        let mut smoothed = v.clone();
        refine(&mut smoothed, w, h, &Look { chroma_denoise: 0.0, flat_smoothing: 0.85, ..Look::default() }, TEST_CAPTURE);
        assert!(spread(&smoothed) < spread(&v) * 0.8, "with flat-area smoothing on: {:.0} -> {:.0}", spread(&v), spread(&smoothed));
    }

    #[test]
    fn sharpened_values_never_leave_their_neighbourhoods_range() {
        // The halo clamp: every sharpened value lies within the 5 x 5 range of the picture before sharpening.
        let (w, h) = (300, 120);
        let (_, blurred) = blurred_scene(w, h, 0.002);
        let mut refined = blurred.clone();
        refine(&mut refined, w, h, &Look { chroma_denoise: 0.0, ..Look::default() }, TEST_CAPTURE);
        let g = |v: &[u16], x: usize, y: usize| v[(y * w + x) * 3 + 1] as i32;
        let mut changed = 0;
        for y in 0..h { for x in 0..w {
            let (mut lo, mut hi) = (i32::MAX, i32::MIN);
            for yy in y.saturating_sub(2)..=(y + 2).min(h - 1) { for xx in x.saturating_sub(2)..=(x + 2).min(w - 1) { lo = lo.min(g(&blurred, xx, yy)); hi = hi.max(g(&blurred, xx, yy)); } }
            let s = g(&refined, x, y);
            assert!(s >= lo - 1 && s <= hi + 1, "({x}, {y}): {s} outside {lo}..{hi}");
            if s != g(&blurred, x, y) { changed += 1; }
        }}
        assert!(changed > w * h / 4, "and it did sharpen ({changed} pixels changed)");
    }

    #[test]
    fn capture_sharpening_tiles_join_without_seams() {
        // Tiles read a margin around themselves; the result must match one tile covering everything to well under a
        // level (8-bit), so no grid shows.
        let (w, h) = (700, 530);
        let (_, blurred) = blurred_scene(w, h, 0.004);
        let luma: Vec<f32> = blurred.chunks_exact(3).map(|p| p[1] as f32 / 65535.0).collect();
        let look = Look::default();
        let tiled = CaptureSharpening::new(&luma, w, h, &look, TEST_CAPTURE, None);
        let mut whole = CaptureSharpening::new(&luma, w, h, &look, TEST_CAPTURE, None);
        whole.tile_size = w;
        let one = whole.tile(&luma, 0, 0, w, h);
        let mut worst = 0f32;
        for top in (0..h).step_by(CAPTURE_TILE) {
            let rows = CAPTURE_TILE.min(h - top);
            let band = tiled.band(&luma, top, rows);
            for y in 0..rows { for x in 0..w { worst = worst.max((band[y * w + x] - one[(top + y) * w + x]).abs()); } }
        }
        assert!(worst * 255.0 < 0.5, "tiles differ from the whole by at most {:.3} levels", worst * 255.0);
    }

    /// Flat grey with Gaussian luminance noise of this sigma (display units), 16-bit RGB.
    fn noisy_grey(w: usize, h: usize, sigma: f32, seed: u32) -> Vec<u16> {
        let mut seed = seed;
        (0..w * h).flat_map(|_| [((0.45 + sigma * gaussian(&mut seed)).clamp(0.0, 1.0) * 65535.0) as u16; 3]).collect()
    }

    fn luma_spread(v: &[u16]) -> f32 {
        let l: Vec<f32> = v.chunks_exact(3).map(|p| p[1] as f32 / 65535.0).collect();
        let m = l.iter().sum::<f32>() / l.len() as f32;
        (l.iter().map(|x| (x - m) * (x - m)).sum::<f32>() / l.len() as f32).sqrt()
    }

    #[test]
    fn the_as_shot_develop_takes_the_edge_off_luminance_noise_and_leaves_the_grain() {
        // An out-of-focus wall at a high ISO and at a low one. At full strength the luminance noise reduction leaves well
        // under half the noise there, as the camera's JPEG does. The As shot develop runs it at half strength (look 12):
        // it takes the edge off the noise and leaves an even grain, because at full strength low-contrast texture went
        // with the noise (the "painted" look).
        let (w, h) = (256, 192);
        let full = Look { chroma_denoise: 0.0, luma_denoise: 1.0, ..Look::for_camera_look() };
        let as_shot = Look { chroma_denoise: 0.0, ..Look::for_camera_look() };
        assert_eq!(as_shot.luma_denoise, CAMERA_LOOK_LUMA_DENOISE);
        for sigma in [0.004f32, 0.015] {
            let noisy = noisy_grey(w, h, sigma, 0x2468_ace1);
            let mut cleaned = noisy.clone();
            refine(&mut cleaned, w, h, &full, TEST_CAPTURE);
            let (before, after) = (luma_spread(&noisy), luma_spread(&cleaned));
            assert!(after < before * 0.45, "sigma {sigma}: noise {:.5} -> {:.5} ({:.2})", before, after, after / before);
            assert!(after > before * 0.05, "sigma {sigma}: a little grain is left, not a plastic wash ({:.2})", after / before);
            let mut shown = noisy.clone();
            refine(&mut shown, w, h, &as_shot, TEST_CAPTURE);
            let kept = luma_spread(&shown) / before;
            assert!(kept < 0.8, "sigma {sigma}: the As shot develop takes the edge off the noise ({kept:.2} of it left)");
            assert!(kept > 0.5, "sigma {sigma}: and leaves the grain, not a wash ({kept:.2} of it left)");
            assert!(luma_spread(&shown) > after, "sigma {sigma}: half strength leaves more than full strength");
        }
        // Kestrel's own look (no camera JPEG) leaves noise to own denoise, as before.
        let noisy = noisy_grey(w, h, 0.015, 0x2468_ace1);
        let mut plain = noisy.clone();
        refine(&mut plain, w, h, &Look { chroma_denoise: 0.0, ..Look::default() }, TEST_CAPTURE);
        assert!(luma_spread(&plain) > luma_spread(&noisy) * 0.97);
    }

    #[test]
    fn luminance_noise_reduction_keeps_detail_that_stands_above_the_noise() {
        // Bars, fine checks and irregular texture under a plain sky, all with the same little noise: the noise reduction
        // must clean the sky and not soften the detail. (The noise is read on this photo's quietest areas: a frame with no
        // smooth area at all would read its weakest texture as noise.)
        let (w, sky, h) = (300, 100, 220);
        let picture = |noise: f32| -> Vec<u16> {
            let (_, scene) = blurred_scene(w, h - sky, noise);
            let mut seed = 0x0f0f_1234u32;
            let mut picture: Vec<u16> = (0..w * sky).flat_map(|_| {
                seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5;
                let n = ((seed % 2001) as f32 / 1000.0 - 1.0) * noise;
                [((linear_to_srgb(0.3) + n) * 65535.0) as u16; 3]
            }).collect();
            picture.extend_from_slice(&scene);
            picture
        };
        // The noisy picture with and without the noise reduction, and the same scene with no noise at all (its detail).
        // Without capture sharpening: it pushes texture further the further it stands above the noise, so the noise-free
        // scene would be sharpened more than the noisy one; this is about what the noise reduction keeps.
        let (mut with, mut without, mut clean) = (picture(0.004), picture(0.004), picture(0.0));
        // At full strength (the As shot develop runs it at half, `CAMERA_LOOK_LUMA_DENOISE`): this is about the method.
        refine(&mut with, w, h, &Look { chroma_denoise: 0.0, sharpen: 0.0, luma_denoise: 1.0, ..Look::for_camera_look() }, TEST_CAPTURE);
        refine(&mut without, w, h, &Look { chroma_denoise: 0.0, sharpen: 0.0, luma_denoise: 0.0, ..Look::for_camera_look() }, TEST_CAPTURE);
        refine(&mut clean, w, h, &Look { chroma_denoise: 0.0, sharpen: 0.0, luma_denoise: 0.0, ..Look::for_camera_look() }, TEST_CAPTURE);
        let energy = |v: &[u16], rows: std::ops::Range<usize>, cols: std::ops::Range<usize>| -> f64 {
            let g = |x: usize, y: usize| v[(y * w + x) * 3 + 1] as f64 / 65535.0;
            let (mut s, mut n) = (0f64, 0f64);
            for y in rows { for x in cols.clone() {
                let l = 4.0 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1);
                s += l * l; n += 1.0;
            }}
            (s / n).sqrt()
        };
        let detail = sky + 6..h - 6;
        // The irregular texture's finest part is barely above the noise after the lens blur (about twice its level, like
        // distant leaves): some of it goes with the noise, as in the camera's JPEG, but most stays.
        for (name, cols, least) in [("bars", 6..w / 3 - 4, 0.95), ("fine checks", w / 3 + 4..2 * w / 3 - 4, 0.95), ("texture", 2 * w / 3 + 4..w - 6, 0.75)] {
            let (a, b) = (energy(&with, detail.clone(), cols.clone()), energy(&clean, detail.clone(), cols));
            assert!(a > b * least, "{name}: fine detail kept ({:.3} of the noise-free scene's)", a / b);
        }
        let (a, b) = (energy(&with, 6..sky - 6, 6..w - 6), energy(&without, 6..sky - 6, 6..w - 6));
        assert!(a < b * 0.5, "the sky's noise is mostly gone ({:.3} of it left)", a / b);
    }

    #[test]
    fn luminance_noise_reduction_tiles_join_without_seams() {
        let (w, h) = (700, 530);
        let (_, blurred) = blurred_scene(w, h, 0.01);
        let luma: Vec<f32> = blurred.chunks_exact(3).map(|p| p[1] as f32 / 65535.0).collect();
        let look = Look::for_camera_look();
        let tiled = CaptureSharpening::new(&luma, w, h, &look, TEST_CAPTURE, None);
        let mut whole = CaptureSharpening::new(&luma, w, h, &look, TEST_CAPTURE, None);
        whole.tile_size = w;
        let one = whole.tile(&luma, 0, 0, w, h);
        let mut worst = 0f32;
        for top in (0..h).step_by(CAPTURE_TILE) {
            let rows = CAPTURE_TILE.min(h - top);
            let band = tiled.band(&luma, top, rows);
            for y in 0..rows { for x in 0..w { worst = worst.max((band[y * w + x] - one[(top + y) * w + x]).abs()); } }
        }
        assert!(worst * 255.0 < 0.5, "tiles differ from the whole by at most {:.3} levels", worst * 255.0);
    }

    #[test]
    fn every_platform_gets_the_same_capture_blur() {
        assert_eq!(capture_sigma("NIKON CORPORATION", "NIKON Z5_2"), NIKON_Z5_2_CAPTURE_SIGMA);
        assert_eq!(capture_sigma("NIKON CORPORATION", "NIKON Z 8"), NIKON_Z_CAPTURE_SIGMA);
        assert_eq!(capture_sigma("NIKON CORPORATION", "NIKON D850"), DEFAULT_CAPTURE_SIGMA);
        assert!((capture_sigma("Canon", "Canon EOS R5") - 1.2).abs() < 1e-6);
        assert_eq!(capture_sigma("Unknown", "Camera"), DEFAULT_CAPTURE_SIGMA);
        // The texture push only where it was measured with its blur: Nikon Z bodies.
        // No camera gets a texture push (look 12): it painted fine texture into flat patches.
        assert_eq!(capture_texture_boost("NIKON CORPORATION", "NIKON Z 8"), 0.0);
        assert_eq!(capture_texture_boost("NIKON CORPORATION", "NIKON Z5_2"), 0.0);
        assert_eq!(capture_texture_boost("Canon", "Canon EOS R5"), 0.0);
        assert_eq!(capture_texture_boost("RICOH IMAGING COMPANY, LTD.", "PENTAX K-3 Mark III"), 0.0);
    }

    #[test]
    fn dithered_quantisation_stays_within_one_level() {
        let mut img: ImageBuffer<Rgb<u16>, Vec<u16>> = ImageBuffer::new(64, 64);
        for (x, _, p) in img.enumerate_pixels_mut() { let v = (x * 1000) as u16; *p = Rgb([v, v, v]); }
        let out = to_rgb8_dithered(&img);
        for (x, y, p) in out.enumerate_pixels() {
            let exact = img.get_pixel(x, y).0[0] as f32 / 257.0;
            assert!((p.0[0] as f32 - exact).abs() <= 1.0);
        }
    }
}

/// Before/after on real files. Never runs by default and never writes into the repository.
/// `KESTREL_COMPARE_DIR=<folder of RAWs> KESTREL_COMPARE_OUT=<scratch folder> cargo test --release compare_on_real_files -- --ignored --nocapture`
#[cfg(test)]
mod compare {
    use super::*;
    use image::imageops::FilterType;
    use rawler::decoders::RawDecodeParams;
    use rawler::rawsource::RawSource;

    struct Stats { median: f32, clipped: f32, mean_sat_bright: f32 }

    fn stats(img: &RgbImage) -> Stats {
        let mut lum: Vec<f32> = Vec::with_capacity((img.width() * img.height()) as usize);
        let (mut clipped, mut bright, mut sat) = (0usize, 0usize, 0f32);
        for p in img.pixels() {
            let [r, g, b] = p.0.map(|v| v as f32 / 255.0);
            let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            lum.push(l);
            if p.0.iter().any(|&v| v >= 254) { clipped += 1; }
            if l > 0.75 { bright += 1; let mx = r.max(g).max(b); let mn = r.min(g).min(b); sat += if mx > 0.0 { (mx - mn) / mx } else { 0.0 }; }
        }
        lum.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let n = lum.len().max(1) as f32;
        Stats { median: lum[lum.len() / 2], clipped: clipped as f32 / n * 100.0, mean_sat_bright: if bright > 0 { sat / bright as f32 } else { 0.0 } }
    }

    /// Nikon's own rendering: the largest JPEG embedded in the file. The reference look to learn from.
    fn embedded_jpeg(bytes: &[u8]) -> Option<DynamicImage> {
        let mut best: Option<(usize, usize)> = None;
        let mut i = 0;
        while i + 3 < bytes.len() {
            if bytes[i] == 0xff && bytes[i + 1] == 0xd8 && bytes[i + 2] == 0xff {
                if let Some(end) = bytes[i..].windows(2).position(|w| w == [0xff, 0xd9]).map(|p| i + p + 2) {
                    // Keep scanning past nested thumbnails: take the biggest that decodes.
                    let len = end - i;
                    if best.map(|(_, l)| len > l).unwrap_or(true) && len > 200_000 { best = Some((i, len)); }
                }
            }
            i += 1;
        }
        let mut candidates = vec![];
        if let Some((start, _)) = best { candidates.push(start); }
        for start in candidates {
            // The end marker search above stops at the first EOI; decode greedily to the last EOI instead.
            if let Some(last) = bytes[start..].windows(2).rposition(|w| w == [0xff, 0xd9]) {
                if let Ok(img) = image::load_from_memory_with_format(&bytes[start..start + last + 2], image::ImageFormat::Jpeg) {
                    if img.width() > 2000 { return Some(img); }
                }
            }
        }
        None
    }

    fn look_from_env() -> Look {
        let mut look = Look::default();
        if let Ok(v) = std::env::var("KESTREL_LOOK") {
            let p: Vec<f32> = v.split(',').filter_map(|s| s.trim().parse().ok()).collect();
            if p.len() == 7 { look = Look { baseline_ev: p[0], shoulder_start: p[1], path_to_white: p[2], contrast: p[3], saturation: p[4], chroma_denoise: p[5], sharpen: p[6], ..Look::default() }; }
        }
        look
    }

    fn small(img: DynamicImage) -> RgbImage { img.resize(1600, 1600, FilterType::Triangle).to_rgb8() }

    #[test]
    #[ignore]
    fn compare_on_real_files() {
        let (Ok(dir), Ok(out)) = (std::env::var("KESTREL_COMPARE_DIR"), std::env::var("KESTREL_COMPARE_OUT")) else { return };
        let limit: usize = std::env::var("KESTREL_COMPARE_LIMIT").ok().and_then(|v| v.parse().ok()).unwrap_or(8);
        let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path())
            .filter(|p| p.extension().map(|e| e.eq_ignore_ascii_case("nef")).unwrap_or(false)).collect();
        files.sort();
        let step = (files.len() / limit).max(1);
        println!("file | camera | old median/clip%/brightSat | new median/clip%/brightSat | camera JPEG median/clip%/brightSat");
        for path in files.iter().step_by(step).take(limit) {
            let bytes = std::fs::read(path).unwrap();
            let source = RawSource::new_from_slice(&bytes);
            let name = path.file_stem().unwrap().to_string_lossy().to_string();
            let raw = match rawler::decode(&source, &RawDecodeParams { image_index: 0 }) {
                Ok(raw) => raw,
                Err(e) => { println!("{name} | not decodable by rawler: {e}"); continue; }
            };
            let camera = format!("{} {}", raw.camera.make, raw.camera.model);
            let old = RawDevelop::default().develop_intermediate(&raw).unwrap().to_dynamic_image().unwrap();
            let new = DynamicImage::ImageRgb8(to_rgb8_dithered(&develop_display_rgb16(&raw, &look_from_env()).unwrap().unwrap()));
            let new_full = new.clone();
            let reference = embedded_jpeg(&bytes);
            let (o, n) = (small(old.clone()), small(new));
            let (so, sn) = (stats(&o), stats(&n));
            let refs = reference.map(|r| { let r = small(r); let s = stats(&r); r.save(format!("{out}/{name}-camera.jpg")).ok(); s });
            o.save(format!("{out}/{name}-old.jpg")).unwrap();
            n.save(format!("{out}/{name}-new.jpg")).unwrap();
            let crop = |img: &DynamicImage| { let (w, h) = (img.width(), img.height()); img.crop_imm(w / 2 - 400, h / 2 - 300, 800, 600).to_rgb8() };
            let tag = std::env::var("KESTREL_TAG").unwrap_or_default();
            crop(&old).save(format!("{out}/{name}-old-100.jpg")).ok();
            crop(&new_full).save(format!("{out}/{name}-new{tag}-100.jpg")).ok();
            let f = |s: &Stats| format!("{:.3}/{:.2}/{:.3}", s.median, s.clipped, s.mean_sat_bright);
            println!("{name} | {camera} | {} | {} | {}", f(&so), f(&sn), refs.as_ref().map(f).unwrap_or("none".into()));
        }
    }
}

#[cfg(test)]
mod timing {
    /// `KESTREL_RAW_SAMPLES=<folder> cargo test --release develop_speed -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn develop_speed_on_real_files() {
        let Some(dir) = std::env::var_os("KESTREL_RAW_SAMPLES") else { return };
        for entry in std::fs::read_dir(dir).unwrap().filter_map(|e| e.ok()) {
            let bytes = std::fs::read(entry.path()).unwrap();
            let t = std::time::Instant::now();
            let jpeg = crate::develop_jpeg(&bytes);
            let ms = t.elapsed().as_millis();
            let size = jpeg.as_ref().ok().and_then(|j| image::load_from_memory(j).ok()).map(|i| (i.width(), i.height()));
            println!("{:?} | {ms} ms | {:?}", entry.file_name(), size);
        }
    }
}

/// The half-size develop against the full one shrunk by half (2 x 2 box average): same colour and tone, comparable detail
/// and noise. The editor's working copy can be developed at half size (`develop::develop_rgb16_half`) and shrunk
/// further, so it must look like the full develop shrunk, not like a different develop.
#[cfg(test)]
mod half_develop {
    use super::*;

    type Img16 = ImageBuffer<Rgb<u16>, Vec<u16>>;

    /// The full develop shrunk to the half develop's size, averaging each 2 x 2 block.
    fn shrink(full: &Img16, w: u32, h: u32) -> Img16 {
        ImageBuffer::from_fn(w, h, |x, y| {
            let at = |dx: u32, dy: u32| full.get_pixel((2 * x + dx).min(full.width() - 1), (2 * y + dy).min(full.height() - 1)).0;
            let (a, b, c, d) = (at(0, 0), at(1, 0), at(0, 1), at(1, 1));
            // Averaged in linear light, as the half-size develop's 2 x 2 blocks are (averaging display values would darken
            // fine texture and noise and read as a tone difference).
            Rgb([0, 1, 2].map(|i| {
                let mean = [a[i], b[i], c[i], d[i]].iter().map(|&v| srgb_to_linear(v as f32 / 65535.0)).sum::<f32>() / 4.0;
                (linear_to_srgb(mean).clamp(0.0, 1.0) * 65535.0 + 0.5) as u16
            }))
        })
    }

    fn lab(p: [f32; 3]) -> [f32; 3] {
        let lin = p.map(srgb_to_linear);
        let x = (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047;
        let y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
        let z = (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883;
        let f = |t: f32| if t > 0.008856 { t.cbrt() } else { 7.787 * t + 16.0 / 116.0 };
        [116.0 * f(y) - 16.0, 500.0 * (f(x) - f(y)), 200.0 * (f(y) - f(z))]
    }

    fn delta_e(a: [f32; 3], b: [f32; 3]) -> f32 {
        let (la, lb) = (lab(a), lab(b));
        ((la[0] - lb[0]).powi(2) + (la[1] - lb[1]).powi(2) + (la[2] - lb[2]).powi(2)).sqrt()
    }

    /// Luminance minus its sigma-1 Gaussian blur.
    fn fine_band(l: &[f32], w: usize, h: usize) -> Vec<f32> {
        let k = gaussian_kernel(1.0);
        let (mut tmp, mut smooth) = (Vec::new(), Vec::new());
        blur_plane(l, w, h, &k, &mut tmp, &mut smooth);
        l.iter().zip(&smooth).map(|(a, b)| a - b).collect()
    }

    #[derive(Debug)]
    #[allow(dead_code)] // read through Debug in the messages
    pub(super) struct Agreement {
        /// CIE ΔE76 on 8 x 8 block means (colour and tone, not detail): mean and 95th percentile.
        pub block_de: (f32, f32),
        /// Per-pixel ΔE76, mean.
        pub pixel_de: f32,
        /// Finest-band RMS, half over shrunk full, on the most detailed tenth of 32 x 32 blocks, and on the quietest fifth.
        pub detail: f32,
        pub noise: f32,
    }

    pub(super) fn agreement(half: &Img16, full: &Img16) -> Agreement {
        let reference = shrink(full, half.width(), half.height());
        let (w, h) = (half.width() as usize, half.height() as usize);
        let px = |img: &Img16, i: usize| { let s = &img.as_raw()[i * 3..i * 3 + 3]; [s[0] as f32 / 65535.0, s[1] as f32 / 65535.0, s[2] as f32 / 65535.0] };
        let pixel_de = (0..w * h).step_by(7).map(|i| delta_e(px(half, i), px(&reference, i))).sum::<f32>() / (w * h).div_ceil(7) as f32;
        let block = |img: &Img16, bx: usize, by: usize| {
            let mut s = [0f32; 3];
            for y in by * 8..by * 8 + 8 { for x in bx * 8..bx * 8 + 8 { let p = px(img, y * w + x); for c in 0..3 { s[c] += p[c] / 64.0; } } }
            s
        };
        let mut block_de: Vec<f32> = (0..h / 8).flat_map(|by| (0..w / 8).map(move |bx| (bx, by))).map(|(bx, by)| delta_e(block(half, bx, by), block(&reference, bx, by))).collect();
        block_de.sort_by(f32::total_cmp);
        let block_de = (block_de.iter().sum::<f32>() / block_de.len() as f32, block_de[block_de.len() * 95 / 100]);
        let luma = |img: &Img16| -> Vec<f32> { (0..w * h).map(|i| { let p = px(img, i); R709 * p[0] + G709 * p[1] + B709 * p[2] }).collect() };
        let (fo, fr) = (fine_band(&luma(half), w, h), fine_band(&luma(&reference), w, h));
        let b = 32;
        let mut blocks: Vec<(f32, f32)> = (0..h / b).flat_map(|by| (0..w / b).map(move |bx| (bx, by))).map(|(bx, by)| {
            let (mut so, mut sr) = (0f32, 0f32);
            for y in by * b..by * b + b { for x in bx * b..bx * b + b { let i = y * w + x; so += fo[i] * fo[i]; sr += fr[i] * fr[i]; } }
            (so.sqrt(), sr.sqrt())
        }).collect();
        blocks.sort_by(|a, b| a.1.total_cmp(&b.1));
        let n = blocks.len();
        let ratio = |s: &[(f32, f32)]| s.iter().map(|p| p.0).sum::<f32>() / s.iter().map(|p| p.1).sum::<f32>().max(1e-9);
        Agreement { block_de, pixel_de, detail: ratio(&blocks[n - (n / 10).max(1)..]), noise: ratio(&blocks[..(n / 5).max(1)]) }
    }

    /// A synthetic scene as a Nikon Z 8 Bayer frame (RGGB), as rawler reads it from a DNG: smooth colour gradients,
    /// saturated discs with sharp edges, fine gratings (periods of 6 to 14 px, so they survive halving) and sensor noise
    /// (shot noise plus read noise `noise`, in raw levels). No camera data.
    #[cfg(feature = "nikon-he")]
    fn scene_raw(width: usize, height: usize, noise: f32) -> RawImage {
        let (black, white) = (1008f32, 15520f32);
        let mut seed = 0x9e37_79b9_u32;
        // A sum of four uniforms: close enough to Gaussian for sensor noise (variance 1/3).
        let mut gauss = move || (0..4).map(|_| { seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5; seed as f32 / u32::MAX as f32 }).sum::<f32>() - 2.0;
        let scene = |x: usize, y: usize| -> [f32; 3] {
            let (u, v) = (x as f32 / width as f32, y as f32 / height as f32);
            let mut c = [0.08 + 0.25 * u, 0.12 + 0.2 * v, 0.1 + 0.15 * (1.0 - u)];
            let discs = [(0.25, 0.3, 0.12, [0.55, 0.08, 0.05]), (0.7, 0.35, 0.1, [0.05, 0.4, 0.08]), (0.45, 0.72, 0.14, [0.06, 0.1, 0.5]), (0.82, 0.75, 0.08, [0.7, 0.6, 0.1])];
            for (cx, cy, r, colour) in discs {
                let (dx, dy) = ((u - cx) * width as f32, (v - cy) * height as f32);
                if (dx * dx + dy * dy).sqrt() / (height as f32) < r { c = colour; }
            }
            // Gratings: feathers and leaves in miniature.
            if u > 0.05 && u < 0.4 && v > 0.55 && v < 0.95 {
                let t = 0.5 + 0.5 * (x as f32 * std::f32::consts::TAU / (6.0 + 8.0 * v)).sin() * (y as f32 * std::f32::consts::TAU / 9.0).cos();
                c = c.map(|k| k * (0.6 + 0.8 * t));
            }
            c
        };
        let pixels = (0..width * height).map(|i| {
            let (x, y) = (i % width, i / width);
            let s = scene(x, y);
            let channel = match (y & 1, x & 1) { (0, 0) => 0, (1, 1) => 2, _ => 1 };
            let signal = s[channel] * (white - black) * [0.5, 1.0, 0.67][channel];
            let v = black + signal + gauss() * 1.73 * (noise * noise + signal * 0.5).sqrt();
            v.clamp(0.0, white) as u16
        }).collect();
        let decoded = ticoraw::DecodedRaw {
            make: "NIKON CORPORATION".into(), model: "NIKON Z 8".into(),
            image: ticoraw::CfaImage { width, height, pixels },
            color: ticoraw::ColorInfo { cfa_pattern: [0, 1, 1, 2], black_level: [1008, 1008, 1008, 1008], white_level: 15520,
                color_matrix: Some([(9000, 10000), (-2000, 10000), (-500, 10000), (-4000, 10000), (12000, 10000), (1500, 10000), (-800, 10000), (2200, 10000), (6000, 10000)]),
                as_shot_neutral: Some([(1, 2), (1, 1), (2, 3)]) },
            orientation: 1,
            crop: None,
            baseline_exposure: None,
        };
        let dng = ticoraw::dng::encode_uncompressed_dng(&decoded).unwrap();
        crate::nikon_he::decode_sensor(&dng).unwrap().0
    }

    #[cfg(feature = "nikon-he")]
    #[test]
    fn the_half_as_shot_develop_looks_like_the_full_one_shrunk() {
        // The As shot develop's base (`Look::for_camera_look`: later shoulder, luminance noise reduction), clean and noisy.
        for noise in [4.0, 60.0] {
            let raw = scene_raw(1200, 800, noise);
            let look = Look::for_camera_look();
            let full = develop_display_rgb16(&raw, &look).unwrap().unwrap();
            let half = develop_display_rgb16_half(&raw, &look).unwrap().unwrap();
            assert_eq!(half.dimensions(), (600, 400));
            let a = agreement(&half, &full);
            eprintln!("synthetic, read noise {noise}: {a:?}");
            assert!(a.block_de.0 < 1.0 && a.block_de.1 < 2.5, "read noise {noise}: colour and tone differ: {a:?}");
            assert!(a.pixel_de < 3.0, "read noise {noise}: pixels differ: {a:?}");
            assert!((0.8..1.25).contains(&a.detail), "read noise {noise}: detail differs: {a:?}");
            assert!((0.6..1.4).contains(&a.noise), "read noise {noise}: noise differs: {a:?}");
        }
    }

    /// Real files: the CC0 samples (`node scripts/fetch-raw-samples.mjs` puts them in raw-samples/ at the repository root)
    /// or KESTREL_RAW_SAMPLES. The whole As shot develop, camera look and lens corrections included. Skipped when absent.
    #[test]
    fn the_half_as_shot_develop_looks_like_the_full_one_shrunk_on_real_files() {
        let folder = std::env::var_os("KESTREL_RAW_SAMPLES").map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../raw-samples"));
        let Ok(entries) = std::fs::read_dir(&folder) else { eprintln!("skipped: no RAW samples"); return };
        let mut files: Vec<_> = entries.filter_map(|e| e.ok()).map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|e| ["nef", "cr3", "arw", "pef", "orf", "rw2", "dng"].contains(&e.to_ascii_lowercase().to_str().unwrap_or(""))))
            .collect();
        files.sort();
        let mut compared = 0;
        for path in files {
            let bytes = std::fs::read(&path).unwrap();
            let (Ok(full), Ok(half)) = (crate::develop_rgb16(&bytes), crate::develop_rgb16_half(&bytes)) else { continue };
            if half.width() * 2 > full.width() + 1 { continue } // not a sensor the half-size path covers
            let a = agreement(&half, &full);
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            eprintln!("{name}: {a:?}");
            assert!(a.block_de.0 < 1.5 && a.block_de.1 < 3.5, "{name}: colour and tone differ: {a:?}");
            assert!(a.pixel_de < 3.5, "{name}: pixels differ: {a:?}");
            assert!((0.85..1.3).contains(&a.detail), "{name}: detail differs: {a:?}");
            compared += 1;
        }
        eprintln!("{compared} real files compared");
    }
}

#[cfg(test)]
mod region_unrefined_tests {
    use super::*;

    /// The region develop before refining is exactly the strip develop's pixels (real CC0 frames; skipped without them).
    #[test]
    fn region_unrefined_is_exactly_the_whole_develop_cut() {
        let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../raw-samples");
        let Ok(entries) = std::fs::read_dir(&folder) else { return };
        let mut files: Vec<_> = entries.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("nef"))).collect();
        files.sort();
        let Some(path) = files.first() else { return };
        let bytes = std::fs::read(path).unwrap();
        let (raw, _d) = crate::nikon_he::decode_sensor(&bytes).unwrap();
        let look = Look::default();
        let (whole, _) = develop_unrefined(&raw, &look, false, false).unwrap().unwrap();
        let (w, h) = (whole.width() as usize, whole.height() as usize);
        for r in [(1000usize, 700usize, 900usize, 600usize), (0, 0, 300, 300), (w - 517, h - 333, 517, 333), (33, 45, 101, 77)] {
            let region = develop_region_unrefined(&raw, &look, r).unwrap().unwrap();
            let cut = image::imageops::crop_imm(&whole, r.0 as u32, r.1 as u32, r.2 as u32, r.3 as u32).to_image();
            let bad = region.as_raw().iter().zip(cut.as_raw()).filter(|(a, b)| a != b).count();
            assert_eq!(bad, 0, "region {r:?}: {bad} samples differ");
        }
    }
}

/// Per-pixel cost of the develop's hot loops on synthetic data, fastest of several short runs (so a busy machine
/// disturbs it less than a whole develop): `cargo test --release micro_bench -- --ignored --nocapture`.
#[cfg(test)]
mod micro_bench {
    use super::*;

    fn fastest(runs: usize, mut f: impl FnMut()) -> f64 {
        (0..runs).map(|_| { let t = std::time::Instant::now(); f(); t.elapsed().as_secs_f64() }).fold(f64::MAX, f64::min)
    }

    fn noise_plane(n: usize, seed: u32) -> Vec<f32> {
        let mut s = seed;
        (0..n).map(|i| { s = s.wrapping_mul(1_103_515_245).wrapping_add(12_345); 0.4 + 0.3 * ((i % 97) as f32 / 97.0) + (s >> 8) as f32 / 16_777_216.0 * 0.05 }).collect()
    }


    #[test]
    #[ignore]
    fn micro_bench() {
        let (w, rows) = (8256usize, 256usize);
        let px = (w * rows) as f64;
        let ns = |s: f64| s * 1e9 / px;
        // Per-pixel colour.
        let look = Look::for_camera_look();
        let transform = PixelTransform { wb: [2.0, 1.0, 1.5], cam2rgb: [[1.6, -0.5, -0.1], [-0.2, 1.4, -0.2], [0.0, -0.4, 1.4]], gain: 2f32.powf(look.baseline_ev), look, headroom: 0.0, tables: srgb_tables() };
        let input: Vec<[f32; 3]> = noise_plane(w * rows * 3, 1).chunks_exact(3).map(|c| [c[0] * 0.12, c[1] * 0.12, c[2] * 0.12]).collect();
        let mut out = vec![0u16; w * rows * 3];
        let t = fastest(5, || for (i, o) in input.chunks_exact(w).zip(out.chunks_exact_mut(w * 3)) { transform.row(i, o) });
        println!("pixel transform      {:6.1} ns/px", ns(t));
        // Capture sharpening tiles (full-size Z 8 setting), on one band of tiles.
        let luma = noise_plane(w * (rows + 64), 2);
        let capture = Capture { sigma: 0.9, texture_boost: 2.0, colour_step: 2 };
        let sharpening = CaptureSharpening::new(&luma, w, rows + 64, &look, capture, Some([[0.002; NOISE_BINS]; 3]));
        let t = fastest(3, || { let tiles: Vec<_> = (0..w).step_by(CAPTURE_TILE).map(|x0| sharpening.tile(&luma, x0, 32, CAPTURE_TILE.min(w - x0), rows)).collect(); assert!(!tiles.is_empty()) });
        println!("capture tiles        {:6.1} ns/px", ns(t));
        let (rw, rh) = (CAPTURE_TILE + 2 * CAPTURE_MARGIN, CAPTURE_TILE + 2 * CAPTURE_MARGIN);
        let tile = noise_plane(rw * rh, 3);
        let tile_px = (rw * rh) as f64;
        let (mut tmp, mut o) = (Vec::new(), Vec::new());
        let k = gaussian_kernel(0.9);
        let t = fastest(20, || blur_plane(&tile, rw, rh, &k, &mut tmp, &mut o));
        println!("  blur_plane (x20 per px in RL) {:6.2} ns/tile px", t * 1e9 / tile_px);
        let t = fastest(20, || { local_ranges(&tile, rw, rh); });
        println!("  local_ranges       {:6.2} ns/tile px", t * 1e9 / tile_px);
        let t = fastest(20, || { local_rms(&tile, &o, rw, rh, 3); });
        println!("  local_rms r3       {:6.2} ns/tile px", t * 1e9 / tile_px);
        let t = fastest(20, || { sharpening.denoise_region(&tile, &o, rw, rh); });
        println!("  denoise_region     {:6.2} ns/tile px", t * 1e9 / tile_px);
        // Guided filter at half resolution.
        let (hw, hh) = (w / 2, rows);
        let g = noise_plane(hw * hh, 4);
        let p = noise_plane(hw * hh, 5);
        let t = fastest(5, || { guided_coefficients(&g, &p, hw, hh, 4, |m| 0.0001 + m * 0.0001); });
        println!("guided coefficients  {:6.1} ns/half px", t * 1e9 / (hw * hh) as f64);
        let t = fastest(5, || { median3(&g, hw, hh); });
        println!("median3              {:6.1} ns/half px", t * 1e9 / (hw * hh) as f64);
    }

    #[test]
    fn smooth_16_bit_gradient_does_not_band_through_the_dynamic_path() {
        // 4,096 columns climbing 16 levels of 16-bit per column span only ~1 level of 8-bit per 257 steps.
        let img = ImageBuffer::from_fn(4096, 8, |x, _| { let v = (20_000 + x * 4) as u16; Rgb([v, v, v]) });
        let dithered = dynamic_to_rgb8_dithered(&DynamicImage::ImageRgb16(img.clone()));
        let truncated = DynamicImage::ImageRgb16(img.clone()).to_rgb8();
        // Banding is long runs of one level: a hard cast changes level only ~64 times along the row, dithering far more.
        let changes = |out: &RgbImage| (1..4096).filter(|&x| out.get_pixel(x, 0).0[0] != out.get_pixel(x - 1, 0).0[0]).count();
        let (d, t) = (changes(&dithered), changes(&truncated));
        assert!(t <= 70, "the hard cast bands into {t} steps");
        assert!(d > 3 * t, "dithering must break the bands up ({d} changes against {t})");
        for x in 0..4096 { assert!((dithered.get_pixel(x, 0).0[0] as f32 - img.get_pixel(x, 0).0[0] as f32 / 257.0).abs() <= 1.0); }
    }
}

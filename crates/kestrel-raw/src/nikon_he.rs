//! Nikon High Efficiency (HE and HE*) RAW decoding from the sensor data.
//!
//! In HE and HE* modes the Z 8, Z 9, Z f, Z6III, Z5II, Z50II and ZR store the Bayer mosaic as a TicoRAW (JPEG XS)
//! codestream, which rawler cannot read. The `ticoraw` crate (MIT OR Apache-2.0, pure Rust, no `unsafe`) decodes that
//! codestream to the camera's 14-bit CFA values. Kestrel then wraps the mosaic, its levels, colour matrix, as-shot white
//! balance, crop and orientation in an uncompressed DNG held in memory, and hands that DNG to rawler. Every later stage
//! (demosaic, Kestrel's own develop in `scene_develop.rs`, the 16-bit master) is therefore the same code every other
//! camera uses. The original file is only read.
//!
//! Patent note: the TicoRAW/JPEG XS codec is covered by patents, and the crate's copyright licence is not a patent
//! licence. The owner decided (19 Nov 2026) to ship it in every build; it stays behind the default-on `nikon-he`
//! Cargo feature so a build without it remains one flag away (NOTICE.md).
//!
//! Verified 19 Nov 2026 on the 12 CC0 conformance samples reachable from ticoraw's manifest (Z 9, Z 8, Z f, Z6III, Z5II and
//! Z50II, HE and HE*): every decoded mosaic's SHA-256 equals the Adobe-verified `cfa_sha256`.

// Without the feature only rawler runs, so the HE-only items are unused there.
#![cfg_attr(not(feature = "nikon-he"), allow(dead_code))]

use rawler::decoders::{Orientation, RawDecodeParams};
use rawler::rawsource::RawSource;
use rawler::RawImage;

/// Which decoder produced the sensor data, so no screen can claim more than happened.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SensorDecoder {
    /// rawler read the file directly (lossless and lossy-compressed NEF, other makers, DNG).
    Rawler,
    /// Nikon High Efficiency, decoded by ticoraw from the TicoRAW codestream.
    NikonHe,
    /// Nikon High Efficiency*, decoded by ticoraw from the TicoRAW codestream.
    NikonHeStar,
}

impl SensorDecoder {
    pub fn label(self) -> &'static str {
        match self {
            SensorDecoder::Rawler => "rawler",
            SensorDecoder::NikonHe => "nikon-he",
            SensorDecoder::NikonHeStar => "nikon-he-star",
        }
    }
}

/// Enough of the file's start for the container and codestream headers. ticoraw documents "a megabyte or two"; Z8 and
/// Z5II files keep their IFDs and MakerNote well inside this.
const INSPECT_PREFIX: usize = 4 * 1024 * 1024;

/// The High Efficiency mode of a NEF, read from its headers only, or `None` for anything else (lossless or lossy
/// compressed NEF, other makers, damaged files). Never decodes pixels.
#[cfg(feature = "nikon-he")]
pub fn high_efficiency_mode(bytes: &[u8]) -> Option<SensorDecoder> {
    let prefix = &bytes[..bytes.len().min(INSPECT_PREFIX)];
    high_efficiency_mode_of_prefix(prefix, bytes.len()).or_else(|| mode_of(ticoraw::inspect_nef(bytes).ok()?))
}

/// The same answer from only the start of a file (the page sends the first few megabytes, not a 60 MB RAW).
pub fn high_efficiency_mode_of_prefix(prefix: &[u8], file_len: usize) -> Option<SensorDecoder> {
    match prefix_verdict(prefix, file_len) {
        PrefixVerdict::HighEfficiency(mode) => Some(mode),
        PrefixVerdict::NotHighEfficiency | PrefixVerdict::NeedMore => None,
    }
}

/// What the start of a file shows, including "read more": how far the headers reach depends on the body (about 4 MiB
/// on a Z5II, 8 MiB on a Z 8, because of the embedded previews before the sensor data).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrefixVerdict {
    HighEfficiency(SensorDecoder),
    NotHighEfficiency,
    /// The headers run past the bytes given; ask again with more of the file.
    NeedMore,
}

#[cfg(feature = "nikon-he")]
pub fn prefix_verdict(prefix: &[u8], file_len: usize) -> PrefixVerdict {
    match ticoraw::inspect_nef_prefix(prefix, file_len) {
        Ok(info) => mode_of(info).map_or(PrefixVerdict::NotHighEfficiency, PrefixVerdict::HighEfficiency),
        Err(ticoraw::TicoError::Truncated { .. }) if prefix.len() < file_len => PrefixVerdict::NeedMore,
        Err(_) => PrefixVerdict::NotHighEfficiency,
    }
}

#[cfg(not(feature = "nikon-he"))]
pub fn prefix_verdict(_prefix: &[u8], _file_len: usize) -> PrefixVerdict {
    PrefixVerdict::NotHighEfficiency
}

#[cfg(feature = "nikon-he")]
fn mode_of(info: ticoraw::NefInspection) -> Option<SensorDecoder> {
    if info.codec != ticoraw::RawCodec::TicoRaw {
        return None;
    }
    // The strip is a TicoRAW codestream; the MakerNote says which of the two rates it is. A missing tag is still HE.
    match info.compression {
        Some(ticoraw::NikonCompression::HighEfficiencyStar) => Some(SensorDecoder::NikonHeStar),
        _ => Some(SensorDecoder::NikonHe),
    }
}

#[cfg(not(feature = "nikon-he"))]
pub fn high_efficiency_mode(_bytes: &[u8]) -> Option<SensorDecoder> {
    None
}

/// A lossless DNG of a High Efficiency NEF's sensor data: every photosite as decoded, with levels, colour matrix,
/// as-shot white balance, crop and orientation. Built in memory; nothing is written beside the original.
#[cfg(feature = "nikon-he")]
pub fn high_efficiency_to_dng(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let decoded = ticoraw::decode_nef(bytes).map_err(|error| {
        format!("This Nikon High Efficiency RAW could not be decoded from its sensor data ({error}). The original is unchanged.")
    })?;
    if decoded.color.color_matrix.is_none() {
        // Wrong colours would look like a Kestrel bug; say so instead of guessing an identity matrix.
        return Err(format!(
            "Kestrel has no colour profile for High Efficiency files from the {}, so it will not guess the colours.",
            decoded.model.trim()
        ));
    }
    ticoraw::dng::encode_uncompressed_dng(&decoded)
        .map_err(|error| format!("The decoded sensor data could not be prepared for development ({error})."))
}

#[cfg(not(feature = "nikon-he"))]
pub fn high_efficiency_to_dng(_bytes: &[u8]) -> Result<Vec<u8>, String> {
    Err("This build of Kestrel does not include the Nikon High Efficiency decoder.".to_string())
}

fn rawler_decode(bytes: &[u8]) -> Result<RawImage, String> {
    let source = RawSource::new_from_slice(bytes);
    let params = RawDecodeParams { image_index: 0 };
    let mut raw = rawler::decode(&source, &params).map_err(|error| crate::explain(&error.to_string()))?;
    raw.orientation = held_orientation(raw.orientation, || file_orientation(&source, &params));
    Ok(raw)
}

/// The file's own EXIF Orientation (1 to 8), read from its metadata only. None when there is none or it can't be read.
fn file_orientation(source: &RawSource, params: &RawDecodeParams) -> Option<u16> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rawler::get_decoder(source).ok()?.raw_metadata(source, params).ok()?.exif.orientation
    }))
    .ok()
    .flatten()
}

/// How the camera was held. rawler 0.8 reads the turn only from DNGs: every other decoder (ARW, CR2, CR3, RAF, ORF, RW2,
/// PEF, lossless NEF...) leaves "normal" (its own TODO), so a portrait photograph would develop lying on its side. When
/// the decoder says "normal" or nothing, the file's EXIF Orientation decides; a turn the decoder did find is kept.
fn held_orientation(decoded: Orientation, file: impl FnOnce() -> Option<u16>) -> Orientation {
    if !matches!(decoded, Orientation::Normal | Orientation::Unknown) {
        return decoded;
    }
    match file().map(Orientation::from_u16) {
        Some(Orientation::Unknown) | None => decoded,
        Some(found) => found,
    }
}

/// Decode any RAW file's sensor data. High Efficiency NEFs go through ticoraw and an in-memory DNG; everything else
/// goes straight to rawler. The decoder used is returned with the image.
pub fn decode_sensor(bytes: &[u8]) -> Result<(RawImage, SensorDecoder), String> {
    if let Some(mode) = high_efficiency_mode(bytes) {
        let dng = high_efficiency_to_dng(bytes)?;
        let raw = rawler_decode(&dng)?;
        return Ok((raw, mode));
    }
    rawler_decode(bytes).map(|raw| (raw, SensorDecoder::Rawler))
}

/// A DNG copy of any RAW Kestrel can decode from the sensor data. Today only High Efficiency NEFs need it (rawler and
/// every other editor already read the rest), so other files are refused rather than re-wrapped.
pub fn dng_copy(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if high_efficiency_mode(bytes).is_none() {
        return Err("Only Nikon High Efficiency RAW files need a DNG copy; this file can be opened as it is.".to_string());
    }
    high_efficiency_to_dng(bytes)
}

#[cfg(all(test, feature = "nikon-he"))]
mod tests {
    use super::*;

    /// A synthetic Z 8 sensor: a smooth gradient on an RGGB mosaic with Z 8 levels. No camera file is needed.
    fn synthetic_z8(width: usize, height: usize) -> ticoraw::DecodedRaw {
        let pixels = (0..height)
            .flat_map(|y| (0..width).map(move |x| (1008 + ((x * 7 + y * 13) % 12000)) as u16))
            .collect();
        ticoraw::DecodedRaw {
            make: "NIKON CORPORATION".into(),
            model: "NIKON Z 8".into(),
            image: ticoraw::CfaImage { width, height, pixels },
            color: ticoraw::ColorInfo {
                cfa_pattern: [0, 1, 1, 2],
                black_level: [1008; 4],
                white_level: 15520,
                color_matrix: Some([(10000, 10000), (0, 1), (0, 1), (0, 1), (1, 1), (0, 1), (0, 1), (0, 1), (1, 1)]),
                as_shot_neutral: Some([(1, 2), (1, 1), (2, 3)]),
            },
            orientation: 6,
            crop: Some(ticoraw::Crop { x: 2, y: 2, width: width - 4, height: height - 4 }),
            baseline_exposure: None,
        }
    }

    #[test]
    fn decoded_sensor_data_reaches_rawler_photosite_for_photosite() {
        let synthetic = synthetic_z8(64, 48);
        let dng = ticoraw::dng::encode_uncompressed_dng(&synthetic).expect("encode");
        let raw = rawler_decode(&dng).expect("rawler reads the DNG Kestrel hands it");
        assert_eq!((raw.width, raw.height), (64, 48));
        assert_eq!(raw.orientation.to_u16(), 6, "portrait frames must stay portrait");
        match &raw.data {
            rawler::RawImageData::Integer(samples) => assert_eq!(samples, &synthetic.image.pixels, "no photosite may change"),
            other => panic!("expected integer CFA data, got {other:?}"),
        }
        let developed = crate::scene_develop::develop_display_rgb16(&raw, &crate::scene_develop::Look::default())
            .expect("develop")
            .expect("Kestrel's own develop handles a Bayer DNG");
        assert!(developed.width() >= 56 && developed.height() >= 40, "{}x{}", developed.width(), developed.height());
    }

    #[test]
    fn ordinary_and_damaged_files_are_not_mistaken_for_high_efficiency() {
        assert_eq!(high_efficiency_mode(b""), None);
        assert_eq!(high_efficiency_mode(b"not a raw file at all"), None);
        let dng = ticoraw::dng::encode_uncompressed_dng(&synthetic_z8(16, 16)).unwrap();
        assert_eq!(high_efficiency_mode(&dng), None, "a DNG is not a High Efficiency NEF");
        assert!(dng_copy(&dng).is_err(), "only HE files need a DNG copy");
    }

    #[test]
    fn junk_never_panics_and_is_refused_in_plain_words() {
        let error = decode_sensor(b"II*\0junk").unwrap_err();
        assert!(!error.contains("Some(") && !error.is_empty(), "{error}");
        let error = high_efficiency_to_dng(b"II*\0junk").unwrap_err();
        assert!(error.contains("original is unchanged"), "{error}");
    }

    #[test]
    fn a_prefix_of_an_ordinary_file_is_not_high_efficiency() {
        let dng = ticoraw::dng::encode_uncompressed_dng(&synthetic_z8(32, 32)).unwrap();
        assert_eq!(high_efficiency_mode_of_prefix(&dng[..64.min(dng.len())], dng.len()), None);
        assert_eq!(high_efficiency_mode_of_prefix(b"", 0), None);
    }

    /// SHA-256 of the whole mosaic as little-endian u16, row-major: ticoraw's conformance `cfa_sha256`.
    fn cfa_sha256(raw: &RawImage) -> Option<String> {
        use sha2::{Digest, Sha256};
        let rawler::RawImageData::Integer(samples) = &raw.data else { return None };
        let mut hasher = Sha256::new();
        for sample in samples { hasher.update(sample.to_le_bytes()); }
        Some(hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
    }

    #[test]
    fn the_reported_cfa_hash_is_the_decoders_own_mosaic_hash() {
        use sha2::{Digest, Sha256};
        let synthetic = synthetic_z8(40, 24);
        let raw = rawler_decode(&ticoraw::dng::encode_uncompressed_dng(&synthetic).unwrap()).unwrap();
        let mut hasher = Sha256::new();
        for sample in &synthetic.image.pixels { hasher.update(sample.to_le_bytes()); }
        let expected: String = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(cfa_sha256(&raw).as_deref(), Some(expected.as_str()));
    }

    #[test]
    fn decoder_labels_are_stable() {
        assert_eq!(SensorDecoder::Rawler.label(), "rawler");
        assert_eq!(SensorDecoder::NikonHe.label(), "nikon-he");
        assert_eq!(SensorDecoder::NikonHeStar.label(), "nikon-he-star");
    }

    /// Nikon's TicoRAW output transfer curve as the PIH vendor bytes carry it (the bytes of the CC0 Z 8 files; ticoraw's
    /// own `decodes_vendor_curve_parameters` vector): black 1008, gain 84429/65536, knee 16255.
    const NIKON_CURVE: [u8; 13] = [0x50, 0x88, 0x70, 0x83, 0xF0, 0x15, 0x23, 0xD1, 0x49, 0xCD, 0x3F, 0x7F, 0x07];

    /// The decoder's last stage (16-bit code to 14-bit raw value) cannot posterise: a smooth ramp of codes reaches every
    /// raw level from black to 16383, never falling and never skipping a level. Coarse steps here would be exactly the
    /// flat patches with hard edges of a posterised sky.
    #[test]
    fn the_transfer_curve_reaches_every_raw_level_in_single_steps() {
        let curve = ticoraw::header::TransferCurve::from_extension(&NIKON_CURVE).expect("curve");
        assert_eq!((curve.black, curve.knee), (1008, 16255));
        let mut reached = vec![false; 16384];
        let mut last = curve.apply(-32768);
        for code in -32768..32768 {
            let v = curve.apply(code);
            assert!(v >= last && v - last <= 1, "code {code}: {last} -> {v}");
            reached[v as usize] = true;
            last = v;
        }
        assert_eq!(last, 16383, "the top code is the sensor's top level");
        let missing = reached[curve.black as usize..].iter().filter(|r| !**r).count();
        assert_eq!(missing, 0, "{missing} raw levels between black and 16383 can never be decoded");
    }

    /// How smooth one CFA colour is in a window of photosites (x, y, w, h, raw coordinates, even origin).
    #[derive(Debug, Clone, Copy)]
    struct Smoothness {
        /// Share of the levels between the window's 1st and 99th percentile that no photosite has (a comb: 0 for smooth data).
        comb: f64,
        /// Share of 4 x 4 blocks (of one colour) where every photosite has the same value (flat patches).
        flat: f64,
        /// Spread of 8 x 8 block means of the fine residual over the residual's own spread: 0.125 for pixel-to-pixel (white)
        /// noise, towards 1 when the residual is blotches. Gradients are removed first (49 x 49 box mean).
        blotch: f64,
    }

    fn smoothness(samples: &[u16], width: usize, (x0, y0, w, h): (usize, usize, usize, usize), site: (usize, usize)) -> Smoothness {
        let (pw, ph) = (w / 2, h / 2);
        let plane: Vec<f64> = (0..ph).flat_map(|y| (0..pw).map(move |x| (y, x)))
            .map(|(y, x)| samples[(y0 + 2 * y + site.0) * width + x0 + 2 * x + site.1] as f64).collect();
        // Comb.
        let mut sorted: Vec<u16> = plane.iter().map(|&v| v as u16).collect();
        sorted.sort_unstable();
        let (p1, p99) = (sorted[sorted.len() / 100], sorted[sorted.len() * 99 / 100]);
        let mut seen = vec![false; (p99 - p1) as usize + 1];
        for &v in sorted.iter().filter(|&&v| v >= p1 && v <= p99) { seen[(v - p1) as usize] = true; }
        let comb = seen.iter().filter(|s| !**s).count() as f64 / seen.len() as f64;
        // Flat 4 x 4 blocks.
        let (bx, by) = (pw / 4, ph / 4);
        let flat = (0..by).flat_map(|j| (0..bx).map(move |i| (j, i))).filter(|&(j, i)| {
            let first = plane[j * 4 * pw + i * 4];
            (0..4).all(|dy| (0..4).all(|dx| plane[(j * 4 + dy) * pw + i * 4 + dx] == first))
        }).count() as f64 / (bx * by) as f64;
        // Blotches: residual after a 49 x 49 box mean, inside the margin, then 8 x 8 block means.
        const R: usize = 24;
        let mut sum = vec![0f64; (pw + 1) * (ph + 1)];
        for y in 0..ph { for x in 0..pw {
            sum[(y + 1) * (pw + 1) + x + 1] = plane[y * pw + x] + sum[y * (pw + 1) + x + 1] + sum[(y + 1) * (pw + 1) + x] - sum[y * (pw + 1) + x];
        } }
        let box_mean = |x: usize, y: usize| {
            let (l, t, r, b) = (x - R, y - R, x + R + 1, y + R + 1);
            (sum[b * (pw + 1) + r] - sum[t * (pw + 1) + r] - sum[b * (pw + 1) + l] + sum[t * (pw + 1) + l]) / ((2 * R + 1) * (2 * R + 1)) as f64
        };
        let (iw, ih) = ((pw - 2 * R) / 8 * 8, (ph - 2 * R) / 8 * 8);
        let residual: Vec<f64> = (0..ih).flat_map(|y| (0..iw).map(move |x| (y, x)))
            .map(|(y, x)| plane[(y + R) * pw + x + R] - box_mean(x + R, y + R)).collect();
        let spread = |v: &[f64]| { let m = v.iter().sum::<f64>() / v.len() as f64; (v.iter().map(|a| (a - m) * (a - m)).sum::<f64>() / v.len() as f64).sqrt() };
        let blocks: Vec<f64> = (0..ih / 8).flat_map(|j| (0..iw / 8).map(move |i| (j, i)))
            .map(|(j, i)| (0..8).flat_map(|dy| (0..8).map(move |dx| (dy, dx))).map(|(dy, dx)| residual[(j * 8 + dy) * iw + i * 8 + dx]).sum::<f64>() / 64.0).collect();
        Smoothness { comb, flat, blotch: spread(&blocks) / spread(&residual) }
    }

    #[test]
    fn smoothness_tells_noise_from_blotches() {
        // Pixel-to-pixel noise on a gradient: no comb, no flat blocks, blotch near 0.125.
        let (w, h) = (256, 256);
        let mut seed = 12345u32;
        let mut noise = || { seed = seed.wrapping_mul(1664525).wrapping_add(1013904223); (seed >> 8) as f64 / (1u32 << 24) as f64 };
        let fine: Vec<u16> = (0..w * h).map(|i| (3000.0 + (i % w) as f64 * 2.0 + (noise() + noise() + noise() - 1.5) * 40.0) as u16).collect();
        let s = smoothness(&fine, w, (0, 0, w, h), (0, 1));
        assert!(s.comb < 0.01 && s.flat < 0.01 && s.blotch < 0.2, "{s:?}");
        // The same gradient posterised into 64-level steps over 16 x 16 patches: a comb, flat blocks and blotches.
        let blotchy: Vec<u16> = (0..w * h).map(|i| { let (x, y) = (i % w, i / w); (3000 + (x * 2 + (y / 16 * 37 + x / 16 * 53) % 90) as u16) / 64 * 64 }).collect();
        let s = smoothness(&blotchy, w, (0, 0, w, h), (0, 1));
        assert!(s.comb > 0.5 && s.flat > 0.5 && s.blotch > 0.5, "{s:?}");
    }

    /// The public CC0 High Efficiency samples (`node scripts/fetch-raw-samples.mjs --raw-gate`), by the file's SHA-256:
    /// the SHA-256 of the mosaic Adobe DNG Converter decodes from it (ticoraw 0.2.0 `conformance/manifest.toml`), and a
    /// window of smooth sky (raw photosites) for the posterisation check.
    const CC0_HIGH_EFFICIENCY: [(&str, &str, (usize, usize, usize, usize)); 4] = [
        // Nikon_Z8_high_efficiency_low.NEF (HE)
        ("82df041542b8d328738443bb5ff3373b396e406ecc8cbe7dc3b35252790c53e7", "a273a25f3b3f99be4c4ded39a8c8646464b92d29e98ceffcb47a4e0dd7b46ae1", (3500, 16, 1024, 256)),
        // Nikon_Z8_raw_high_efficiency_hight.NEF (HE*)
        ("ea8b093cd11c946c5eeb501b775859e8e617ce1d79577abc41b233c339e4004c", "e4c31118fad3aa09ecf221fdaf1e9e3cb5c9a58e9a6859b902af8ac704bc8ab4", (3500, 16, 1024, 256)),
        // Nikon_Z5II_high_efficiency_star.NEF (HE*)
        ("b44bb31787098631a396b553454a8ebf960766d9b538521ce9852896bd6df3a8", "2e0248af6a801d2586d0089b69836dd00b8059dae01d75c41ae5e4e37f4a6804", (2600, 600, 512, 512)),
        // Nikon_Z5II_high_efficiency_dx.NEF (HE, DX crop)
        ("196971ea960cfa6f5c0a19cebe515ac118e079c57ceeef850ab3a4995dc7d20f", "090d6e66ca9b65997120b129492f07fd977b2948e6a8d501c79e89c1dd43c0a2", (1600, 300, 512, 512)),
    ];
    /// Nikon_Z8_raw_14_bit_lossless_compression.NEF: the same scene in lossless compression, read by rawler (the control).
    const CC0_Z8_LOSSLESS: &str = "c13a8675294456b9c979e6c1e556951654f35377b2870af2874bfb556f21ce40";

    fn file_sha256(bytes: &[u8]) -> String {
        use sha2::{Digest, Sha256};
        Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
    }

    /// Posterised High Efficiency develops (owner, 4 Dec 2026: flat blotches in skies and bokeh) are not made by the
    /// decoder: every CC0 HE/HE* sample decodes to Adobe's own mosaic, bit for bit, and its sky is as smooth, photosite by
    /// photosite, as the lossless file of the same scene. Runs when KESTREL_RAW_SAMPLES points at the samples (CI's
    /// raw-gate job); prints each file's numbers.
    #[test]
    fn cc0_high_efficiency_samples_decode_as_adobe_does_and_are_not_posterised() {
        let Some(folder) = std::env::var_os("KESTREL_RAW_SAMPLES") else { return };
        let sites = [(0, 0), (0, 1), (1, 0), (1, 1)];
        let mut lossless_blotch = None;
        let mut he_blotch = Vec::new();
        let mut checked = 0;
        for entry in std::fs::read_dir(folder).expect("samples folder").flatten() {
            let bytes = std::fs::read(entry.path()).unwrap();
            let sha = file_sha256(&bytes);
            let name = entry.file_name().to_string_lossy().into_owned();
            if sha == CC0_Z8_LOSSLESS {
                let (raw, decoder) = decode_sensor(&bytes).unwrap();
                assert_eq!(decoder, SensorDecoder::Rawler);
                let rawler::RawImageData::Integer(samples) = &raw.data else { panic!("integer CFA") };
                let blotch = sites.map(|s| smoothness(samples, raw.width, (3500, 16, 1024, 256), s).blotch);
                eprintln!("smoothness | {name} | lossless control | blotch {blotch:.3?}");
                lossless_blotch = Some(blotch.iter().cloned().fold(0.0, f64::max));
                continue;
            }
            let Some(&(_, adobe, window)) = CC0_HIGH_EFFICIENCY.iter().find(|(file, _, _)| *file == sha) else { continue };
            let (raw, decoder) = decode_sensor(&bytes).unwrap();
            assert_ne!(decoder, SensorDecoder::Rawler, "{name} is a High Efficiency file");
            assert_eq!(cfa_sha256(&raw).as_deref(), Some(adobe), "{name}: the mosaic differs from Adobe DNG Converter's");
            let rawler::RawImageData::Integer(samples) = &raw.data else { panic!("integer CFA") };
            for site in sites {
                let s = smoothness(samples, raw.width, window, site);
                eprintln!("smoothness | {name} | {} | site {site:?} | comb {:.4} flat {:.4} blotch {:.3}", decoder.label(), s.comb, s.flat, s.blotch);
                assert!(s.comb < 0.01, "{name} site {site:?}: levels missing in a smooth sky ({s:?})");
                assert!(s.flat < 0.01, "{name} site {site:?}: flat patches in a smooth sky ({s:?})");
                assert!(s.blotch < 0.3, "{name} site {site:?}: blotches in a smooth sky ({s:?})");
                if window == (3500, 16, 1024, 256) { he_blotch.push(s.blotch); }
            }
            checked += 1;
        }
        assert!(checked > 0, "KESTREL_RAW_SAMPLES was set, but none of the CC0 High Efficiency samples is there");
        // Against the lossless control of the same Z 8 scene: the lossy codec may not make the sky blotchier.
        if let Some(control) = lossless_blotch {
            for blotch in he_blotch { assert!(blotch <= control + 0.05, "HE sky blotch {blotch:.3} against lossless {control:.3}"); }
        }
    }

    /// Optional, owner-provided HE/HE* files: point KESTREL_RAW_SAMPLES at a folder holding them. Every HE NEF there
    /// must decode from its sensor data at full size; this is the real-file evidence the board asks for.
    #[test]
    fn owner_high_efficiency_files_decode_from_sensor_data() {
        let Some(folder) = std::env::var_os("KESTREL_RAW_SAMPLES") else { return };
        let mut decoded = 0;
        for entry in std::fs::read_dir(folder).expect("samples folder").flatten() {
            let path = entry.path();
            if !path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("nef")) { continue }
            let bytes = std::fs::read(&path).unwrap();
            let Some(mode) = high_efficiency_mode(&bytes) else { continue };
            let started = std::time::Instant::now();
            let (raw, decoder) = decode_sensor(&bytes).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            assert_eq!(decoder, mode);
            // The page's header-only check, reading more only when told to, reaches the same answer.
            let mut prefix = 4 << 20;
            let verdict = loop {
                match prefix_verdict(&bytes[..prefix.min(bytes.len())], bytes.len()) {
                    PrefixVerdict::NeedMore if prefix < bytes.len() => prefix *= 2,
                    other => break other,
                }
            };
            assert_eq!(verdict, PrefixVerdict::HighEfficiency(mode), "{}: header check", path.display());
            // File name only (never the private folder path), and time in plain milliseconds, so
            // tools/raw-evidence/run_owner_decode.py can read each line.
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            eprintln!("{name} | {} | {}x{} | {:.1}ms", decoder.label(), raw.width, raw.height, started.elapsed().as_secs_f64() * 1000.0);
            // The whole mosaic as little-endian u16, the hash ticoraw's conformance manifest (Adobe-verified) lists
            // as cfa_sha256, so a run over those public CC0 samples shows bit-exact decoding, not just a picture.
            if let Some(hex) = cfa_sha256(&raw) {
                eprintln!("cfa-sha256 | {name} | {hex}");
            }
            decoded += 1;
        }
        assert!(decoded > 0, "KESTREL_RAW_SAMPLES was set, but no Nikon HE/HE* NEFs were found; RAW fidelity evidence cannot pass with zero fixtures");
        eprintln!("High Efficiency files decoded from sensor data: {decoded}");
    }
}

#[cfg(test)]
mod orientation_tests {
    use super::*;

    #[test]
    fn the_files_own_turn_is_used_when_the_decoder_found_none() {
        assert_eq!(held_orientation(Orientation::Normal, || Some(6)), Orientation::Rotate90);
        assert_eq!(held_orientation(Orientation::Unknown, || Some(8)), Orientation::Rotate270);
        assert_eq!(held_orientation(Orientation::Normal, || Some(3)), Orientation::Rotate180);
        // Nothing, or nonsense, in the file: keep what the decoder said.
        assert_eq!(held_orientation(Orientation::Normal, || None), Orientation::Normal);
        assert_eq!(held_orientation(Orientation::Normal, || Some(0)), Orientation::Normal);
        assert_eq!(held_orientation(Orientation::Normal, || Some(9)), Orientation::Normal);
    }

    #[test]
    fn a_turn_the_decoder_found_is_never_overridden() {
        let mut asked = false;
        assert_eq!(held_orientation(Orientation::Rotate270, || { asked = true; Some(1) }), Orientation::Rotate270);
        assert!(!asked, "the file is not even read again");
    }

    /// Set IFD0's Orientation tag of a TIFF-based RAW to `turn`, in memory.
    fn with_ifd0_orientation(mut bytes: Vec<u8>, turn: u16) -> Option<Vec<u8>> {
        let le = bytes.get(0..2)? == b"II";
        let u16_at = |b: &[u8], o: usize| if le { u16::from_le_bytes([b[o], b[o + 1]]) } else { u16::from_be_bytes([b[o], b[o + 1]]) };
        let u32_at = |b: &[u8], o: usize| { let v = [b[o], b[o + 1], b[o + 2], b[o + 3]]; if le { u32::from_le_bytes(v) } else { u32::from_be_bytes(v) } };
        let ifd = u32_at(&bytes, 4) as usize;
        for i in 0..u16_at(&bytes, ifd) as usize {
            let entry = ifd + 2 + i * 12;
            if u16_at(&bytes, entry) == 0x0112 {
                let value = if le { turn.to_le_bytes() } else { turn.to_be_bytes() };
                bytes[entry + 8..entry + 10].copy_from_slice(&value);
                return Some(bytes);
            }
        }
        None
    }

    /// Real non-DNG files (the CC0 samples from `node scripts/fetch-raw-samples.mjs`, or KESTREL_RAW_SAMPLES): with
    /// Orientation 6 or 8 in IFD0, the develop must come out portrait. Skipped when no samples are present.
    #[test]
    fn portrait_non_dng_raws_develop_upright() {
        let folder = std::env::var_os("KESTREL_RAW_SAMPLES")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../raw-samples"));
        let Ok(entries) = std::fs::read_dir(&folder) else { return };
        let mut checked = 0;
        for path in entries.flatten().map(|e| e.path()) {
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            if !["arw", "nef", "pef"].contains(&ext.as_str()) { continue }
            let bytes = std::fs::read(&path).unwrap();
            if high_efficiency_mode(&bytes).is_some() { continue } // HE goes through a DNG, which rawler already turns.
            for turn in [6u16, 8] {
                let Some(portrait) = with_ifd0_orientation(bytes.clone(), turn) else { continue };
                let (raw, decoder) = decode_sensor(&portrait).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
                assert_eq!(decoder, SensorDecoder::Rawler);
                assert_eq!(raw.orientation.to_u16(), turn, "{}", path.display());
                let screen = image::load_from_memory(&crate::develop_jpeg_screen(&portrait).unwrap()).unwrap();
                assert!(screen.height() > screen.width(), "{} with Orientation {turn} developed {}x{}", path.display(), screen.width(), screen.height());
                checked += 1;
            }
        }
        eprintln!("portrait non-DNG RAWs checked: {checked}");
    }
}

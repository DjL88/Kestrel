//! The camera's own JPEG as a reference: what it says about itself and its pixels in linear sRGB primaries.
//!
//! "Your camera, measured" learns a camera's look from RAW + camera-original JPEG pairs. This module reads the JPEG
//! side without trusting it blindly:
//!
//! * the EXIF the fit needs (make, model, software, capture time, ISO, exposure, the maker note) from a small TIFF
//!   reader that never panics on short or hostile data;
//! * which colour space the pixels are in. Cameras set EXIF ColorSpace to 1 for sRGB; for Adobe RGB they write
//!   "uncalibrated" (0xFFFF) and put "R03" in the interoperability IFD (DCF rule). An embedded ICC profile, when
//!   present, wins. Nothing found means sRGB, and the result says it was assumed;
//! * the pixels as linear light in sRGB primaries, keeping negative values: an Adobe RGB green lies outside sRGB, and
//!   clipping it would teach the fit a false desaturation.
//!
//! Pure: no files, no clock. The originals are only read.

use image::RgbImage;

/// The colour space a reference JPEG's pixels are encoded in.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RefColourSpace {
    Srgb,
    AdobeRgb,
}

/// How the colour space was found, for the receipt (never a guess presented as a fact).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ColourEvidence {
    Icc,
    ExifColorSpace,
    InteropR03,
    InteropR98,
    Assumed,
}

/// What the fit needs from a JPEG's (or a TIFF-based RAW's) EXIF.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ExifInfo {
    pub make: Option<String>,
    pub model: Option<String>,
    pub software: Option<String>,
    pub date_time_original: Option<String>,
    pub sub_sec_original: Option<String>,
    pub iso: Option<u32>,
    pub exposure_time: Option<f64>,
    pub f_number: Option<f64>,
    pub exposure_bias: Option<f64>,
    /// EXIF ColorSpace (0xA001): 1 sRGB, 0xFFFF uncalibrated.
    pub color_space: Option<u16>,
    /// Interoperability index (IFD 0xA005, tag 0x0001): "R98" sRGB, "R03" Adobe RGB.
    pub interop_index: Option<String>,
    /// The maker note's bytes, and where they start inside the TIFF block (Canon offsets count from the TIFF start).
    pub maker_note: Option<(usize, Vec<u8>)>,
    /// The whole TIFF block the maker note's offsets refer to.
    pub tiff: Vec<u8>,
    pub orientation: Option<u16>,
}

/// Everything read from a reference JPEG's headers (no pixels decoded).
#[derive(Clone, Debug, PartialEq)]
pub struct JpegHeader {
    pub width: u32,
    pub height: u32,
    pub exif: ExifInfo,
    pub icc: Option<Vec<u8>>,
}

/// Read the markers before the image data: SOF size, APP1 EXIF, APP2 ICC (joined in sequence order).
pub fn read_header(bytes: &[u8]) -> Option<JpegHeader> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut i = 2usize;
    let mut size = None;
    let mut exif = None;
    let mut icc_parts: Vec<(u8, Vec<u8>)> = Vec::new();
    while i + 4 <= bytes.len() {
        if bytes[i] != 0xFF {
            return None;
        }
        let marker = bytes[i + 1];
        if marker == 0xFF {
            i += 1;
            continue;
        }
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            i += 2;
            continue;
        }
        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        let len = u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]) as usize;
        if len < 2 || i + 2 + len > bytes.len() {
            break;
        }
        let seg = &bytes[i + 4..i + 2 + len];
        match marker {
            0xE1 if seg.starts_with(b"Exif\0\0") && exif.is_none() => exif = Some(read_exif_tiff(&seg[6..])),
            0xE2 if seg.starts_with(b"ICC_PROFILE\0") && seg.len() > 14 => icc_parts.push((seg[12], seg[14..].to_vec())),
            0xC0..=0xCF if marker != 0xC4 && marker != 0xC8 && marker != 0xCC && seg.len() >= 5 => {
                let h = u16::from_be_bytes([seg[1], seg[2]]) as u32;
                let w = u16::from_be_bytes([seg[3], seg[4]]) as u32;
                size = Some((w, h));
            }
            _ => {}
        }
        i += 2 + len;
    }
    let (width, height) = size?;
    icc_parts.sort_by_key(|(n, _)| *n);
    let icc = if icc_parts.is_empty() { None } else { Some(icc_parts.into_iter().flat_map(|(_, d)| d).collect()) };
    Some(JpegHeader { width, height, exif: exif.unwrap_or_default(), icc })
}

/// A bounds-checked TIFF reader (also used for the Nikon maker note, which carries its own TIFF header).
#[derive(Clone, Copy)]
pub struct Tiff<'a> {
    pub data: &'a [u8],
    pub le: bool,
}

/// One IFD entry.
#[derive(Clone, Copy, Debug)]
pub struct Entry {
    pub tag: u16,
    pub typ: u16,
    pub count: u32,
    /// Position of the entry itself inside the TIFF data.
    pub pos: usize,
}

impl<'a> Tiff<'a> {
    /// A TIFF block that starts with its own header ("II*\0" or "MM\0*").
    pub fn new(data: &'a [u8]) -> Option<Self> {
        let le = match data.get(0..4)? {
            [b'I', b'I', 0x2A, 0x00] => true,
            [b'M', b'M', 0x00, 0x2A] => false,
            _ => return None,
        };
        Some(Tiff { data, le })
    }
    pub fn u16(&self, off: usize) -> Option<u16> {
        let b = self.data.get(off..off + 2)?;
        Some(if self.le { u16::from_le_bytes([b[0], b[1]]) } else { u16::from_be_bytes([b[0], b[1]]) })
    }
    pub fn u32(&self, off: usize) -> Option<u32> {
        let b = self.data.get(off..off + 4)?;
        let a = [b[0], b[1], b[2], b[3]];
        Some(if self.le { u32::from_le_bytes(a) } else { u32::from_be_bytes(a) })
    }
    pub fn first_ifd(&self) -> Option<usize> {
        self.u32(4).map(|v| v as usize)
    }
    /// The entries of the IFD at `off` (at most 512, so a corrupt count cannot run away).
    pub fn ifd(&self, off: usize) -> Vec<Entry> {
        let n = match self.u16(off) {
            Some(n) if n <= 512 => n as usize,
            _ => return Vec::new(),
        };
        (0..n)
            .filter_map(|k| {
                let pos = off + 2 + 12 * k;
                Some(Entry { tag: self.u16(pos)?, typ: self.u16(pos + 2)?, count: self.u32(pos + 4)?, pos })
            })
            .collect()
    }
    /// The entry's value bytes, inline or at its offset.
    pub fn bytes(&self, e: &Entry) -> Option<&'a [u8]> {
        let unit = match e.typ {
            1 | 2 | 6 | 7 => 1,
            3 | 8 => 2,
            4 | 9 | 11 | 13 => 4,
            5 | 10 | 12 => 8,
            _ => return None,
        };
        let len = unit * e.count as usize;
        if len > 64 * 1024 * 1024 {
            return None;
        }
        if len <= 4 {
            self.data.get(e.pos + 8..e.pos + 8 + len)
        } else {
            let at = self.u32(e.pos + 8)? as usize;
            self.data.get(at..at.checked_add(len)?)
        }
    }
    /// Where the entry's value bytes start (inline or at its offset).
    pub fn value_offset(&self, e: &Entry) -> Option<usize> {
        let bytes = self.bytes(e)?;
        Some(bytes.as_ptr() as usize - self.data.as_ptr() as usize)
    }
    pub fn uint(&self, e: &Entry) -> Option<u32> {
        match e.typ {
            1 | 7 => self.bytes(e)?.first().map(|v| *v as u32),
            3 => self.u16(e.pos + 8).map(|v| v as u32),
            4 => self.u32(e.pos + 8),
            _ => None,
        }
    }
    /// The `i`th 16-bit value of a SHORT/SSHORT array.
    pub fn u16_at(&self, e: &Entry, i: usize) -> Option<u16> {
        if e.typ != 3 && e.typ != 8 {
            return None;
        }
        let b = self.bytes(e)?;
        let s = b.get(2 * i..2 * i + 2)?;
        Some(if self.le { u16::from_le_bytes([s[0], s[1]]) } else { u16::from_be_bytes([s[0], s[1]]) })
    }
    pub fn rational(&self, e: &Entry) -> Option<f64> {
        if e.typ != 5 && e.typ != 10 {
            return None;
        }
        let at = self.u32(e.pos + 8)? as usize;
        let n = self.u32(at)?;
        let d = self.u32(at + 4)?;
        if d == 0 {
            return None;
        }
        Some(if e.typ == 10 { n as i32 as f64 / d as i32 as f64 } else { n as f64 / d as f64 })
    }
    pub fn ascii(&self, e: &Entry) -> Option<String> {
        ascii_field(self.bytes(e)?)
    }
}

/// A fixed-length or NUL-terminated ASCII field, trimmed; None when empty.
pub fn ascii_field(b: &[u8]) -> Option<String> {
    let end = b.iter().position(|c| *c == 0).unwrap_or(b.len());
    let s: String = b[..end].iter().map(|c| if c.is_ascii() { *c as char } else { '?' }).collect();
    let s = s.trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

/// Read IFD0, the EXIF IFD and the interoperability IFD of a TIFF block (a JPEG's APP1, or a TIFF-based RAW file).
pub fn read_exif_tiff(data: &[u8]) -> ExifInfo {
    let mut info = ExifInfo { tiff: data.to_vec(), ..Default::default() };
    let Some(t) = Tiff::new(data) else { return info };
    let Some(ifd0) = t.first_ifd() else { return info };
    let mut exif_ifd = None;
    for e in t.ifd(ifd0) {
        match e.tag {
            0x010F => info.make = t.ascii(&e),
            0x0110 => info.model = t.ascii(&e),
            0x0131 => info.software = t.ascii(&e),
            0x0112 => info.orientation = t.uint(&e).map(|v| v as u16),
            0x8769 => exif_ifd = t.uint(&e).map(|v| v as usize),
            _ => {}
        }
    }
    let Some(exif_off) = exif_ifd else { return info };
    let mut interop = None;
    for e in t.ifd(exif_off) {
        match e.tag {
            0x9003 => info.date_time_original = t.ascii(&e),
            0x9291 => info.sub_sec_original = t.ascii(&e),
            0x8827 => info.iso = t.uint(&e),
            0x829A => info.exposure_time = t.rational(&e),
            0x829D => info.f_number = t.rational(&e),
            0x9204 => info.exposure_bias = t.rational(&e),
            0xA001 => info.color_space = t.uint(&e).map(|v| v as u16),
            0xA005 => interop = t.uint(&e).map(|v| v as usize),
            0x927C => {
                if let (Some(b), Some(at)) = (t.bytes(&e), t.value_offset(&e)) {
                    info.maker_note = Some((at, b.to_vec()));
                }
            }
            _ => {}
        }
    }
    if let Some(off) = interop {
        for e in t.ifd(off) {
            if e.tag == 0x0001 {
                // Stored as 4 ASCII bytes inline ("R03\0").
                info.interop_index = t.bytes(&e).and_then(ascii_field);
            }
        }
    }
    info
}

/// The colour space of a reference JPEG, and how it was found. ICC first, then EXIF ColorSpace, then the
/// interoperability index; nothing found means sRGB (assumed).
pub fn colour_space(header: &JpegHeader) -> (RefColourSpace, ColourEvidence) {
    if let Some(icc) = &header.icc {
        if let Some(desc) = icc_description(icc) {
            let d = desc.to_ascii_lowercase();
            if d.contains("adobe rgb") || d.contains("adobergb") || d.contains("compatible with adobe") {
                return (RefColourSpace::AdobeRgb, ColourEvidence::Icc);
            }
            if d.contains("srgb") {
                return (RefColourSpace::Srgb, ColourEvidence::Icc);
            }
        }
    }
    match (header.exif.color_space, header.exif.interop_index.as_deref()) {
        (Some(1), _) => (RefColourSpace::Srgb, ColourEvidence::ExifColorSpace),
        (_, Some("R03")) => (RefColourSpace::AdobeRgb, ColourEvidence::InteropR03),
        (_, Some("R98")) => (RefColourSpace::Srgb, ColourEvidence::InteropR98),
        _ => (RefColourSpace::Srgb, ColourEvidence::Assumed),
    }
}

/// The ICC profile's description ('desc' tag, as ICC v2 'desc' or v4 'mluc').
pub fn icc_description(icc: &[u8]) -> Option<String> {
    let be32 = |o: usize| icc.get(o..o + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize);
    let count = be32(128)?;
    for k in 0..count.min(64) {
        let at = 132 + 12 * k;
        if icc.get(at..at + 4)? != b"desc" {
            continue;
        }
        let (off, len) = (be32(at + 4)?, be32(at + 8)?);
        let tag = icc.get(off..off.checked_add(len)?)?;
        if tag.starts_with(b"desc") {
            let n = u32::from_be_bytes(tag.get(8..12)?.try_into().ok()?) as usize;
            return ascii_field(tag.get(12..12 + n.min(tag.len().saturating_sub(12)))?);
        }
        if tag.starts_with(b"mluc") {
            let rec_len = u32::from_be_bytes(tag.get(16..20)?.try_into().ok()?) as usize;
            let s_len = u32::from_be_bytes(tag.get(20..24)?.try_into().ok()?) as usize;
            let s_off = u32::from_be_bytes(tag.get(24..28)?.try_into().ok()?) as usize;
            let _ = rec_len;
            let utf16: Vec<u16> =
                tag.get(s_off..s_off + s_len)?.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect();
            return Some(String::from_utf16_lossy(&utf16).trim().to_string());
        }
    }
    None
}

/// Adobe RGB (1998), linear, to linear sRGB primaries (both D65), from the published primaries.
pub const ADOBE_TO_SRGB: [[f64; 3]; 3] =
    [[1.398_283_1, -0.398_283_0, 0.0], [0.0, 1.0, 0.0], [0.0, -0.042_938_3, 1.042_938_3]];
/// Adobe RGB's encoding exponent, 563/256.
pub const ADOBE_GAMMA: f64 = 563.0 / 256.0;

/// sRGB encoded (0..1) to linear.
pub fn srgb_to_linear(v: f64) -> f64 {
    if v <= 0.040_45 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }
}

/// Linear to sRGB encoded, sign-preserving (negatives mirror the curve, so out-of-gamut colours keep their size).
pub fn linear_to_srgb(v: f64) -> f64 {
    let a = v.abs();
    let e = if a <= 0.003_130_8 { a * 12.92 } else { 1.055 * a.powf(1.0 / 2.4) - 0.055 };
    e.copysign(v)
}

/// One encoded pixel (0..1 per channel) to linear sRGB primaries, negatives kept.
pub fn to_linear_srgb(rgb: [f64; 3], space: RefColourSpace) -> [f64; 3] {
    match space {
        RefColourSpace::Srgb => rgb.map(srgb_to_linear),
        RefColourSpace::AdobeRgb => {
            let lin = rgb.map(|v| v.max(0.0).powf(ADOBE_GAMMA));
            let m = ADOBE_TO_SRGB;
            [0, 1, 2].map(|r| m[r][0] * lin[0] + m[r][1] * lin[1] + m[r][2] * lin[2])
        }
    }
}

/// A decoded reference picture as linear sRGB primaries (f32, row-major RGB), negatives kept.
pub struct LinearPicture {
    pub width: usize,
    pub height: usize,
    pub rgb: Vec<[f32; 3]>,
}

/// Decode a reference JPEG's pixels and convert them to linear sRGB primaries. Each of the 256 levels per channel is
/// converted once through a table (exact, and fast on 45-megapixel frames).
pub fn decode_linear(bytes: &[u8], space: RefColourSpace) -> Result<LinearPicture, String> {
    let img: RgbImage = image::load_from_memory_with_format(bytes, image::ImageFormat::Jpeg)
        .map_err(|e| format!("the JPEG could not be decoded: {e}"))?
        .to_rgb8();
    Ok(linear_from_rgb8(&img, space))
}

pub fn linear_from_rgb8(img: &RgbImage, space: RefColourSpace) -> LinearPicture {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let rgb = match space {
        RefColourSpace::Srgb => {
            let lut: Vec<f32> = (0..256).map(|v| srgb_to_linear(v as f64 / 255.0) as f32).collect();
            img.pixels().map(|p| [lut[p[0] as usize], lut[p[1] as usize], lut[p[2] as usize]]).collect()
        }
        RefColourSpace::AdobeRgb => {
            let lut: Vec<f64> = (0..256).map(|v| (v as f64 / 255.0).powf(ADOBE_GAMMA)).collect();
            let m = ADOBE_TO_SRGB;
            img.pixels()
                .map(|p| {
                    let l = [lut[p[0] as usize], lut[p[1] as usize], lut[p[2] as usize]];
                    [0, 1, 2].map(|r| (m[r][0] * l[0] + m[r][1] * l[1] + m[r][2] * l[2]) as f32)
                })
                .collect()
        }
    };
    LinearPicture { width: w, height: h, rgb }
}

/// Test helpers that build EXIF/TIFF blocks and JPEG headers by hand (synthetic bytes only).
#[cfg(test)]
pub(crate) mod build {
    /// One IFD entry to write: tag, type and the raw value bytes (little-endian).
    pub struct E {
        pub tag: u16,
        pub typ: u16,
        pub count: u32,
        pub data: Vec<u8>,
    }
    pub fn ascii(tag: u16, s: &str) -> E {
        let mut d = s.as_bytes().to_vec();
        d.push(0);
        E { tag, typ: 2, count: d.len() as u32, data: d }
    }
    pub fn short(tag: u16, v: u16) -> E {
        E { tag, typ: 3, count: 1, data: v.to_le_bytes().to_vec() }
    }
    pub fn shorts(tag: u16, v: &[u16]) -> E {
        E { tag, typ: 3, count: v.len() as u32, data: v.iter().flat_map(|x| x.to_le_bytes()).collect() }
    }
    pub fn long(tag: u16, v: u32) -> E {
        E { tag, typ: 4, count: 1, data: v.to_le_bytes().to_vec() }
    }
    pub fn undef(tag: u16, d: Vec<u8>) -> E {
        E { tag, typ: 7, count: d.len() as u32, data: d }
    }
    pub fn rational(tag: u16, n: u32, d: u32) -> E {
        let mut b = n.to_le_bytes().to_vec();
        b.extend(d.to_le_bytes());
        E { tag, typ: 5, count: 1, data: b }
    }

    /// Write an IFD at `at` (absolute in `out`), with out-of-line values after it. Returns the end position.
    /// `link` entries are LONG offsets patched by the caller: (tag, placeholder) — use `long(tag, 0)` and patch later.
    pub fn write_ifd(out: &mut Vec<u8>, base: usize, entries: &[E]) -> Vec<usize> {
        // Returns the absolute positions of each entry's value field, so callers can patch offsets.
        let at = out.len();
        let n = entries.len();
        out.extend((n as u16).to_le_bytes());
        let mut data_at = at + 2 + 12 * n + 4;
        let mut value_fields = Vec::new();
        let mut blobs: Vec<u8> = Vec::new();
        for e in entries {
            out.extend(e.tag.to_le_bytes());
            out.extend(e.typ.to_le_bytes());
            out.extend(e.count.to_le_bytes());
            value_fields.push(out.len());
            if e.data.len() <= 4 {
                let mut v = e.data.clone();
                v.resize(4, 0);
                out.extend(v);
            } else {
                out.extend(((data_at - base) as u32).to_le_bytes());
                blobs.extend(&e.data);
                data_at += e.data.len();
                if e.data.len() % 2 == 1 {
                    blobs.push(0);
                    data_at += 1;
                }
            }
        }
        out.extend(0u32.to_le_bytes());
        out.extend(blobs);
        value_fields
    }

    pub fn patch(out: &mut [u8], at: usize, v: u32) {
        out[at..at + 4].copy_from_slice(&v.to_le_bytes());
    }

    /// A little-endian TIFF block with IFD0 (make, model, software), an EXIF IFD (with extras, optional maker note
    /// built by `maker(at)` where `at` is the maker note's offset in the TIFF block) and an optional interop index.
    pub fn exif_tiff(
        ifd0: Vec<E>,
        exif: Vec<E>,
        interop: Option<&str>,
        maker: Option<&dyn Fn(usize) -> Vec<u8>>,
    ) -> Vec<u8> {
        let mut out = b"II*\0".to_vec();
        out.extend(8u32.to_le_bytes());
        let mut ifd0 = ifd0;
        ifd0.push(long(0x8769, 0));
        ifd0.sort_by_key(|e| e.tag);
        let pos0 = write_ifd(&mut out, 0, &ifd0);
        let exif_ptr = pos0[ifd0.iter().position(|e| e.tag == 0x8769).unwrap()];
        let exif_at = out.len();
        patch(&mut out, exif_ptr, exif_at as u32);
        let mut exif = exif;
        if interop.is_some() {
            exif.push(long(0xA005, 0));
        }
        // The maker note is placed after the EXIF IFD; build it once its offset is known (two passes).
        let mn_len = maker.map(|m| m(0).len()).unwrap_or(0);
        if maker.is_some() {
            exif.push(undef(0x927C, vec![0; mn_len]));
        }
        exif.sort_by_key(|e| e.tag);
        let pos = write_ifd(&mut out, 0, &exif);
        if let Some(m) = maker {
            let field = pos[exif.iter().position(|e| e.tag == 0x927C).unwrap()];
            let at = u32::from_le_bytes(out[field..field + 4].try_into().unwrap()) as usize;
            let bytes = m(at);
            out[at..at + bytes.len()].copy_from_slice(&bytes);
        }
        if let Some(idx) = interop {
            let field = pos[exif.iter().position(|e| e.tag == 0xA005).unwrap()];
            let at = out.len();
            patch(&mut out, field, at as u32);
            write_ifd(&mut out, 0, &[E { tag: 1, typ: 2, count: 4, data: format!("{idx}\0").into_bytes() }]);
        }
        out
    }

    /// A JPEG header: SOI, APP1 EXIF (if any), APP2 ICC (if any), SOF0 with the size, then EOI.
    pub fn jpeg(tiff: Option<&[u8]>, icc: Option<&[u8]>, w: u16, h: u16) -> Vec<u8> {
        let mut out = vec![0xFF, 0xD8];
        if let Some(t) = tiff {
            let mut seg = b"Exif\0\0".to_vec();
            seg.extend(t);
            out.extend([0xFF, 0xE1]);
            out.extend(((seg.len() + 2) as u16).to_be_bytes());
            out.extend(seg);
        }
        if let Some(p) = icc {
            let mut seg = b"ICC_PROFILE\0".to_vec();
            seg.extend([1, 1]);
            seg.extend(p);
            out.extend([0xFF, 0xE2]);
            out.extend(((seg.len() + 2) as u16).to_be_bytes());
            out.extend(seg);
        }
        out.extend([0xFF, 0xC0, 0x00, 0x11, 0x08]);
        out.extend(h.to_be_bytes());
        out.extend(w.to_be_bytes());
        out.extend([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
        out.extend([0xFF, 0xD9]);
        out
    }

    /// A minimal ICC v2 profile whose only tag is a 'desc' text.
    pub fn icc_with_desc(text: &str) -> Vec<u8> {
        let mut p = vec![0u8; 128];
        p.extend(1u32.to_be_bytes());
        let tag_off = 128 + 4 + 12;
        let mut tag = b"desc\0\0\0\0".to_vec();
        tag.extend(((text.len() + 1) as u32).to_be_bytes());
        tag.extend(text.as_bytes());
        tag.push(0);
        p.extend(b"desc");
        p.extend((tag_off as u32).to_be_bytes());
        p.extend((tag.len() as u32).to_be_bytes());
        p.extend(tag);
        let n = p.len() as u32;
        p[0..4].copy_from_slice(&n.to_be_bytes());
        p
    }
}

#[cfg(test)]
mod tests {
    use super::build::*;
    use super::*;

    fn nikon_jpeg(interop: Option<&str>, color_space: u16) -> Vec<u8> {
        let tiff = exif_tiff(
            vec![ascii(0x010F, "NIKON CORPORATION"), ascii(0x0110, "NIKON Z 8"), ascii(0x0131, "Ver.02.00")],
            vec![
                short(0x8827, 1000),
                rational(0x829A, 1, 500),
                ascii(0x9003, "2026:05:01 10:11:12"),
                ascii(0x9291, "42"),
                short(0xA001, color_space),
            ],
            interop,
            None,
        );
        jpeg(Some(&tiff), None, 8256, 5504)
    }

    #[test]
    fn reads_the_exif_fields_the_fit_needs() {
        let h = read_header(&nikon_jpeg(Some("R03"), 0xFFFF)).unwrap();
        assert_eq!((h.width, h.height), (8256, 5504));
        assert_eq!(h.exif.make.as_deref(), Some("NIKON CORPORATION"));
        assert_eq!(h.exif.model.as_deref(), Some("NIKON Z 8"));
        assert_eq!(h.exif.software.as_deref(), Some("Ver.02.00"));
        assert_eq!(h.exif.iso, Some(1000));
        assert_eq!(h.exif.date_time_original.as_deref(), Some("2026:05:01 10:11:12"));
        assert_eq!(h.exif.sub_sec_original.as_deref(), Some("42"));
        assert!((h.exif.exposure_time.unwrap() - 0.002).abs() < 1e-12);
        assert_eq!(h.exif.interop_index.as_deref(), Some("R03"));
    }

    #[test]
    fn finds_the_colour_space_from_interop_exif_or_icc() {
        let r03 = read_header(&nikon_jpeg(Some("R03"), 0xFFFF)).unwrap();
        assert_eq!(colour_space(&r03), (RefColourSpace::AdobeRgb, ColourEvidence::InteropR03));
        let srgb = read_header(&nikon_jpeg(Some("R98"), 1)).unwrap();
        assert_eq!(colour_space(&srgb), (RefColourSpace::Srgb, ColourEvidence::ExifColorSpace));
        let none = read_header(&jpeg(None, None, 10, 10)).unwrap();
        assert_eq!(colour_space(&none), (RefColourSpace::Srgb, ColourEvidence::Assumed));
        let icc = icc_with_desc("Adobe RGB (1998)");
        let with_icc = read_header(&jpeg(None, Some(&icc), 10, 10)).unwrap();
        assert_eq!(colour_space(&with_icc), (RefColourSpace::AdobeRgb, ColourEvidence::Icc));
    }

    #[test]
    fn an_r03_adobe_green_lands_outside_srgb_with_negative_red() {
        let h = read_header(&nikon_jpeg(Some("R03"), 0xFFFF)).unwrap();
        let (space, _) = colour_space(&h);
        let lin = to_linear_srgb([0.0, 1.0, 0.0], space);
        assert!(lin[0] < 0.0);
        assert!((lin[0] - -0.398_283).abs() < 1e-4, "{lin:?}");
        assert!((lin[1] - 1.0).abs() < 1e-4);
        assert!((lin[2] - -0.042_938).abs() < 1e-4);
        // The table path used for whole pictures gives the same numbers.
        let img = RgbImage::from_pixel(1, 1, image::Rgb([0, 255, 0]));
        let pic = linear_from_rgb8(&img, space);
        assert!((pic.rgb[0][0] as f64 - -0.398_283).abs() < 1e-4);
    }

    #[test]
    fn srgb_round_trips_within_one_level() {
        for v in 0..=255u32 {
            let e = v as f64 / 255.0;
            let lin = to_linear_srgb([e, e, e], RefColourSpace::Srgb);
            let back = linear_to_srgb(lin[0]);
            assert!((back - e).abs() * 255.0 < 1.0, "level {v}");
        }
        assert!(linear_to_srgb(-0.25) < 0.0, "negatives keep their sign");
    }

    #[test]
    fn hostile_or_short_data_never_panics() {
        assert!(read_header(&[0xFF, 0xD8, 0xFF]).is_none());
        let mut bytes = nikon_jpeg(Some("R03"), 0xFFFF);
        for cut in [5, 20, 40, 80, 120] {
            let _ = read_header(&bytes[..cut.min(bytes.len())]);
        }
        for b in bytes.iter_mut().skip(30).step_by(7) {
            *b = 0xFF;
        }
        let _ = read_header(&bytes);
    }
}

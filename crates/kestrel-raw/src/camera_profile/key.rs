//! The style key: which camera and which picture style made a JPEG, read from the maker note.
//!
//! A camera's look depends on more than its model: the picture style (Nikon Picture Control, Canon Picture Style), the
//! person's adjustments to it, Active D-Lighting and high-ISO noise reduction all change the JPEG. Pairs are grouped by
//! this key so one profile never mixes "Vivid" with "Standard".
//!
//! Nikon: the maker note starts "Nikon\0", two version bytes, two padding bytes, then its own TIFF header; offsets
//! count from that header. Picture Control (0x0023 on older bodies, 0x00bd on Z bodies) holds a version, the style's
//! name, the base it was built on, and adjustment bytes. The adjustment bytes are hashed (FNV-1a, 8 hex digits) and
//! never interpreted, so a changed setting gives a different key without Kestrel guessing what it means. Active
//! D-Lighting is 0x0022 and High ISO NR is 0x00b1.
//!
//! Canon: the maker note is a plain IFD whose offsets count from the EXIF TIFF header. ProcessingInfo (0x00a0) entry 10
//! is the Picture Style.
//!
//! Unknown stays unknown: anything not found is None, never a guess.

use crate::reference_jpeg::{ascii_field, ExifInfo, Tiff};

/// Which camera and picture style made a JPEG.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct StyleKey {
    /// Lower-case brand: "nikon", "canon", "sony", ... (from EXIF Make).
    pub make: String,
    /// EXIF Model as written, trimmed (e.g. "NIKON Z 8"). Normalising for fallback is the matcher's job.
    pub model: String,
    /// The picture style's name ("AUTO", "STANDARD", "Landscape", ...) or "unknown".
    pub style: String,
    /// The built-in style a custom one was based on (Nikon), if any.
    pub base: Option<String>,
    /// 8 hex digits identifying the style's adjustment bytes (Nikon), if any.
    pub adjust_hash: Option<String>,
    /// Active D-Lighting setting (Nikon), if known.
    pub active_d_lighting: Option<String>,
    /// High ISO noise reduction setting (Nikon), if known.
    pub high_iso_nr: Option<String>,
    /// The firmware's major version, if the Software field gives one.
    pub firmware_major: Option<u32>,
}

impl StyleKey {
    /// A stable one-line identifier (also the profile's file stem and the `--key` filter).
    pub fn id(&self) -> String {
        let opt = |o: &Option<String>| o.clone().unwrap_or_else(|| "-".into());
        format!(
            "{}|{}|{}|{}|{}|{}|{}",
            self.make,
            self.model.to_ascii_lowercase(),
            self.style.to_ascii_lowercase(),
            opt(&self.base).to_ascii_lowercase(),
            opt(&self.adjust_hash),
            opt(&self.active_d_lighting).to_ascii_lowercase(),
            opt(&self.high_iso_nr).to_ascii_lowercase()
        )
    }
    /// A file-name-safe version of `id`.
    pub fn file_stem(&self) -> String {
        self.id().chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '_' }).collect()
    }
}

/// FNV-1a, 32 bits, as 8 lower-case hex digits.
pub fn fnv1a_hex(bytes: &[u8]) -> String {
    let mut h: u32 = 0x811c_9dc5;
    for b in bytes {
        h ^= *b as u32;
        h = h.wrapping_mul(0x0100_0193);
    }
    format!("{h:08x}")
}

/// The lower-case brand from EXIF Make ("NIKON CORPORATION" → "nikon").
pub fn brand(make: &str) -> String {
    let m = make.to_ascii_lowercase();
    for b in ["nikon", "canon", "sony", "fujifilm", "olympus", "om digital", "panasonic", "leica", "pentax", "ricoh", "hasselblad", "sigma", "apple", "samsung", "google"] {
        if m.contains(b) {
            return if b == "om digital" { "om".into() } else { b.into() };
        }
    }
    m.split_whitespace().next().unwrap_or("unknown").to_string()
}

/// The firmware's major version from a camera Software field ("Ver.02.10" → 2, "Firmware Version 1.0.2" → 1).
pub fn firmware_major(software: &str) -> Option<u32> {
    let digits: String = software.chars().skip_while(|c| !c.is_ascii_digit()).take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// Picture Control fields read from a Nikon PictureControlData block.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PictureControl {
    pub name: Option<String>,
    pub base: Option<String>,
    pub adjust_hash: String,
}

/// Parse a Nikon PictureControlData block. Version "01xx": name at 4, base at 24, adjustments from 44. Versions "02xx"
/// and later (Z bodies): name at 8, base at 28, adjustments from 48. The adjustments are hashed, not interpreted.
pub fn parse_picture_control(data: &[u8]) -> Option<PictureControl> {
    let version = data.get(0..4)?;
    if !version.iter().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let (name_at, base_at, adj_at) = if version.starts_with(b"01") { (4, 24, 44) } else { (8, 28, 48) };
    let name = ascii_field(data.get(name_at..name_at + 20)?);
    let base = ascii_field(data.get(base_at..base_at + 20)?);
    let adjust = data.get(adj_at..).unwrap_or(&[]);
    Some(PictureControl { name, base, adjust_hash: fnv1a_hex(adjust) })
}

pub fn nikon_adl(v: u16) -> String {
    match v {
        0 => "Off".into(),
        1 => "Low".into(),
        3 => "Normal".into(),
        5 => "High".into(),
        7 => "Extra High".into(),
        8 => "Extra High 1".into(),
        9 => "Extra High 2".into(),
        10 => "Extra High 3".into(),
        11 => "Extra High 4".into(),
        0xFFFF => "Auto".into(),
        n => format!("code {n}"),
    }
}

pub fn nikon_high_iso_nr(v: u16) -> String {
    match v {
        0 => "Off".into(),
        1 => "Minimal".into(),
        2 => "Low".into(),
        3 => "Medium Low".into(),
        4 => "Normal".into(),
        5 => "Medium High".into(),
        6 => "High".into(),
        n => format!("code {n}"),
    }
}

pub fn canon_picture_style(v: u16) -> String {
    match v {
        0x01 | 0x81 => "Standard".into(),
        0x02 | 0x82 => "Portrait".into(),
        0x03 => "High Saturation".into(),
        0x04 => "Adobe RGB".into(),
        0x05 => "Low Saturation".into(),
        0x06 => "CM Set 1".into(),
        0x07 => "CM Set 2".into(),
        0x21 => "User Def. 1".into(),
        0x22 => "User Def. 2".into(),
        0x23 => "User Def. 3".into(),
        0x41 => "PC 1".into(),
        0x42 => "PC 2".into(),
        0x43 => "PC 3".into(),
        0x83 => "Landscape".into(),
        0x84 => "Neutral".into(),
        0x85 => "Faithful".into(),
        0x86 => "Monochrome".into(),
        0x87 => "Auto".into(),
        0x88 => "Fine Detail".into(),
        n => format!("code {n:#x}"),
    }
}

/// Fields from a Nikon maker note ("Nikon\0" + version + its own TIFF header at byte 10).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NikonNote {
    pub picture_control: Option<PictureControl>,
    pub active_d_lighting: Option<String>,
    pub high_iso_nr: Option<String>,
}

pub fn parse_nikon_note(note: &[u8]) -> Option<NikonNote> {
    if !note.starts_with(b"Nikon\0") {
        return None;
    }
    let t = Tiff::new(note.get(10..)?)?;
    let mut out = NikonNote::default();
    for e in t.ifd(t.first_ifd()?) {
        match e.tag {
            // 0x00bd (Z bodies) wins over 0x0023 when both are present.
            0x0023 if out.picture_control.is_none() => out.picture_control = t.bytes(&e).and_then(parse_picture_control),
            0x00BD => {
                if let Some(pc) = t.bytes(&e).and_then(parse_picture_control) {
                    out.picture_control = Some(pc);
                }
            }
            0x0022 => out.active_d_lighting = t.uint(&e).map(|v| nikon_adl(v as u16)),
            0x00B1 => out.high_iso_nr = t.uint(&e).map(|v| nikon_high_iso_nr(v as u16)),
            _ => {}
        }
    }
    Some(out)
}

/// Canon's Picture Style from the maker note (a plain IFD at `at` inside the EXIF TIFF block).
pub fn parse_canon_picture_style(tiff: &[u8], at: usize) -> Option<String> {
    let t = Tiff::new(tiff)?;
    let e = t.ifd(at).into_iter().find(|e| e.tag == 0x00A0)?;
    let v = t.u16_at(&e, 10)?;
    Some(canon_picture_style(v))
}

/// The style key for a JPEG's EXIF, or None when Make or Model is missing (no key, no fit).
pub fn style_key(exif: &ExifInfo) -> Option<StyleKey> {
    let make = brand(exif.make.as_deref()?);
    let model = exif.model.clone()?.trim().to_string();
    let mut key = StyleKey {
        make: make.clone(),
        model,
        style: "unknown".into(),
        base: None,
        adjust_hash: None,
        active_d_lighting: None,
        high_iso_nr: None,
        firmware_major: exif.software.as_deref().and_then(firmware_major),
    };
    if let Some((at, note)) = &exif.maker_note {
        match make.as_str() {
            "nikon" => {
                if let Some(n) = parse_nikon_note(note) {
                    if let Some(pc) = n.picture_control {
                        key.style = pc.name.unwrap_or_else(|| "unknown".into());
                        key.base = pc.base;
                        key.adjust_hash = Some(pc.adjust_hash);
                    }
                    key.active_d_lighting = n.active_d_lighting;
                    key.high_iso_nr = n.high_iso_nr;
                }
            }
            "canon" => {
                if let Some(s) = parse_canon_picture_style(&exif.tiff, *at) {
                    key.style = s;
                }
            }
            _ => {}
        }
    }
    Some(key)
}

/// Test helpers: hand-built maker notes (synthetic bytes only).
#[cfg(test)]
pub(crate) mod build {
    use crate::reference_jpeg::build::*;

    /// A Picture Control block, version "0300" (Z layout) or "0100".
    pub fn picture_control(version: &str, name: &str, base: &str, adjust: &[u8]) -> Vec<u8> {
        let (name_at, base_at, adj_at) = if version.starts_with("01") { (4, 24, 44) } else { (8, 28, 48) };
        let mut d = vec![0u8; adj_at];
        d[0..4].copy_from_slice(version.as_bytes());
        d[name_at..name_at + name.len()].copy_from_slice(name.as_bytes());
        d[base_at..base_at + base.len()].copy_from_slice(base.as_bytes());
        d.extend(adjust);
        d
    }

    /// A Nikon maker note with Picture Control (at `pc_tag`), ADL and High ISO NR.
    pub fn nikon_note(pc_tag: u16, pc: Vec<u8>, adl: u16, nr: u16) -> Vec<u8> {
        let mut inner = b"II*\0".to_vec();
        inner.extend(8u32.to_le_bytes());
        let mut entries = vec![short(0x0022, adl), undef(pc_tag, pc), short(0x00B1, nr)];
        entries.sort_by_key(|e| e.tag);
        write_ifd(&mut inner, 0, &entries);
        let mut note = b"Nikon\0\x02\x11\0\0".to_vec();
        note.extend(inner);
        note
    }

    /// A Canon maker note IFD placed at `at` in the TIFF block (offsets count from the TIFF start).
    pub fn canon_note(at: usize, style_code: u16) -> Vec<u8> {
        let mut processing = vec![28u16; 14];
        processing[10] = style_code;
        let mut out = vec![0u8; at];
        write_ifd(&mut out, 0, &[shorts(0x00A0, &processing)]);
        out.split_off(at)
    }
}

#[cfg(test)]
mod tests {
    use super::build::*;
    use super::*;
    use crate::reference_jpeg::build::*;
    use crate::reference_jpeg::read_header;

    fn nikon_exif(note: Vec<u8>) -> ExifInfo {
        let maker = move |_at: usize| note.clone();
        let tiff = exif_tiff(
            vec![ascii(0x010F, "NIKON CORPORATION"), ascii(0x0110, "NIKON Z 8"), ascii(0x0131, "Ver.02.00")],
            vec![short(0x8827, 1000)],
            Some("R03"),
            Some(&maker),
        );
        read_header(&jpeg(Some(&tiff), None, 64, 48)).unwrap().exif
    }

    #[test]
    fn reads_a_hand_built_nikon_picture_control_adl_and_nr() {
        let pc = picture_control("0300", "AUTO", "AUTO", &[0x80, 0x01, 0xff, 0x00, 0x83]);
        let key = style_key(&nikon_exif(nikon_note(0x00BD, pc, 0xFFFF, 4))).unwrap();
        assert_eq!(key.make, "nikon");
        assert_eq!(key.model, "NIKON Z 8");
        assert_eq!(key.style, "AUTO");
        assert_eq!(key.base.as_deref(), Some("AUTO"));
        assert_eq!(key.active_d_lighting.as_deref(), Some("Auto"));
        assert_eq!(key.high_iso_nr.as_deref(), Some("Normal"));
        assert_eq!(key.firmware_major, Some(2));
        assert_eq!(key.adjust_hash.as_ref().map(|h| h.len()), Some(8));
    }

    #[test]
    fn older_bodies_use_tag_0x0023_and_the_01_layout() {
        let pc = picture_control("0100", "STANDARD", "STANDARD", &[0xff, 0x01]);
        let key = style_key(&nikon_exif(nikon_note(0x0023, pc, 3, 0))).unwrap();
        assert_eq!(key.style, "STANDARD");
        assert_eq!(key.active_d_lighting.as_deref(), Some("Normal"));
        assert_eq!(key.high_iso_nr.as_deref(), Some("Off"));
    }

    #[test]
    fn two_adjustment_variants_hash_differently() {
        let a = picture_control("0300", "STANDARD", "STANDARD", &[0x80, 0x80, 0x83, 0x80]);
        let b = picture_control("0300", "STANDARD", "STANDARD", &[0x80, 0x80, 0x84, 0x80]);
        let ka = style_key(&nikon_exif(nikon_note(0x00BD, a.clone(), 0, 4))).unwrap();
        let kb = style_key(&nikon_exif(nikon_note(0x00BD, b, 0, 4))).unwrap();
        assert_ne!(ka.adjust_hash, kb.adjust_hash);
        assert_ne!(ka.id(), kb.id());
        let ka2 = style_key(&nikon_exif(nikon_note(0x00BD, a, 0, 4))).unwrap();
        assert_eq!(ka.id(), ka2.id(), "the same bytes give the same key");
    }

    #[test]
    fn reads_a_hand_built_canon_picture_style() {
        let maker = |at: usize| canon_note(at, 0x83);
        let tiff = exif_tiff(
            vec![ascii(0x010F, "Canon"), ascii(0x0110, "Canon EOS R5"), ascii(0x0131, "Firmware Version 1.8.1")],
            vec![short(0x8827, 400)],
            None,
            Some(&maker),
        );
        let exif = read_header(&jpeg(Some(&tiff), None, 64, 48)).unwrap().exif;
        let key = style_key(&exif).unwrap();
        assert_eq!(key.make, "canon");
        assert_eq!(key.style, "Landscape");
        assert_eq!(key.firmware_major, Some(1));
    }

    #[test]
    fn no_maker_note_means_an_unknown_style_not_a_guess() {
        let tiff = exif_tiff(vec![ascii(0x010F, "SONY"), ascii(0x0110, "ILCE-7M4")], vec![], None, None);
        let exif = read_header(&jpeg(Some(&tiff), None, 64, 48)).unwrap().exif;
        let key = style_key(&exif).unwrap();
        assert_eq!(key.style, "unknown");
        assert_eq!(key.adjust_hash, None);
        assert!(parse_nikon_note(b"Nikon\0junk").is_none());
        assert!(parse_picture_control(b"xx").is_none());
    }
}

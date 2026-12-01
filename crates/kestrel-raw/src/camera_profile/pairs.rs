//! Pairing RAW files with the camera's own JPEG, and the camera-original test.
//!
//! Pairs are found in two ways, the first that applies wins:
//!
//! 1. same folder and the same base name, ignoring letter case, for any RAW extension (DSC_0001.NEF + DSC_0001.JPG);
//! 2. across folders only when camera model, DateTimeOriginal and SubSecTimeOriginal all match and exactly one JPEG
//!    does (cameras that write RAW and JPEG to different cards or folders). Without sub-seconds a burst would pair the
//!    wrong frames, so no sub-seconds means no cross-folder pair.
//!
//! A pair is only used to learn the camera's look when the JPEG is the camera's original: the maker note is present,
//! Software is the camera's firmware (or absent), and the JPEG's pixel size equals the RAW's largest embedded JPEG.
//! Edited exports (Lightroom, Photoshop, Capture One, ...) and crops or resizes are left out, and the reason is kept.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// RAW file extensions (lower case).
pub const RAW_EXTENSIONS: &[&str] = &[
    "nef", "nrw", "cr2", "cr3", "crw", "arw", "srf", "sr2", "raf", "orf", "rw2", "pef", "dng", "3fr", "iiq", "rwl", "srw",
    "x3f", "erf", "kdc", "mrw", "mos",
];

fn ext(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}
pub fn is_raw(path: &Path) -> bool {
    RAW_EXTENSIONS.contains(&ext(path).as_str())
}
pub fn is_jpeg(path: &Path) -> bool {
    matches!(ext(path).as_str(), "jpg" | "jpeg")
}

/// A file found by the scan, with the metadata pairing needs.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FileMeta {
    pub path: PathBuf,
    pub model: Option<String>,
    pub date_time_original: Option<String>,
    pub sub_sec: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PairedBy {
    SameFolder,
    CaptureTime,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Pair {
    pub raw: PathBuf,
    pub jpeg: PathBuf,
    pub by: PairedBy,
}

fn folder_stem(path: &Path) -> (String, String) {
    let folder = path.parent().map(|p| p.to_string_lossy().replace('\\', "/").to_lowercase()).unwrap_or_default();
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    (folder, stem)
}

fn capture_key(m: &FileMeta) -> Option<(String, String, String)> {
    let model = m.model.as_ref()?.trim().to_lowercase();
    let dto = m.date_time_original.as_ref()?.trim().to_string();
    let sub = m.sub_sec.as_ref()?.trim().to_string();
    if model.is_empty() || dto.is_empty() || sub.is_empty() {
        return None;
    }
    Some((model, dto, sub))
}

/// Pair RAWs with JPEGs. Each JPEG is used at most once. Returns the pairs and the RAWs left without a JPEG.
pub fn pair_files(raws: &[FileMeta], jpegs: &[FileMeta]) -> (Vec<Pair>, Vec<PathBuf>) {
    let mut by_name: HashMap<(String, String), Vec<usize>> = HashMap::new();
    for (i, j) in jpegs.iter().enumerate() {
        by_name.entry(folder_stem(&j.path)).or_default().push(i);
    }
    let mut used = vec![false; jpegs.len()];
    let mut pairs = Vec::new();
    let mut left = Vec::new();
    let mut sorted: Vec<&FileMeta> = raws.iter().collect();
    sorted.sort_by(|a, b| a.path.cmp(&b.path));
    for raw in &sorted {
        if let Some(cands) = by_name.get(&folder_stem(&raw.path)) {
            let mut cands: Vec<usize> = cands.iter().copied().filter(|i| !used[*i]).collect();
            cands.sort_by(|a, b| jpegs[*a].path.cmp(&jpegs[*b].path));
            if let Some(i) = cands.first() {
                used[*i] = true;
                pairs.push(Pair { raw: raw.path.clone(), jpeg: jpegs[*i].path.clone(), by: PairedBy::SameFolder });
                continue;
            }
        }
        left.push(*raw);
    }
    // Cross-folder: model + DateTimeOriginal + SubSec, and only when exactly one unused JPEG matches.
    let mut by_time: HashMap<(String, String, String), Vec<usize>> = HashMap::new();
    for (i, j) in jpegs.iter().enumerate() {
        if !used[i] {
            if let Some(k) = capture_key(j) {
                by_time.entry(k).or_default().push(i);
            }
        }
    }
    let mut unpaired = Vec::new();
    for raw in left {
        let hit = capture_key(raw).and_then(|k| by_time.get(&k)).filter(|c| c.len() == 1).map(|c| c[0]);
        match hit {
            Some(i) if !used[i] => {
                used[i] = true;
                pairs.push(Pair { raw: raw.path.clone(), jpeg: jpegs[i].path.clone(), by: PairedBy::CaptureTime });
            }
            _ => unpaired.push(raw.path.clone()),
        }
    }
    (pairs, unpaired)
}

/// Why a JPEG is not used to learn the camera's look. `key()` is the plain reason recorded in the receipt.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Rejection {
    NoMakerNote,
    EditedExport(String),
    SoftwareNotCamera,
    SizeDiffers { jpeg: (u32, u32), raw_preview: (u32, u32) },
    NoRawPreview,
}

impl Rejection {
    pub fn key(&self) -> String {
        match self {
            Rejection::NoMakerNote => "no-maker-note".into(),
            Rejection::EditedExport(app) => format!("edited-export:{app}"),
            Rejection::SoftwareNotCamera => "software-not-camera-firmware".into(),
            Rejection::SizeDiffers { .. } => "size-differs-cropped-or-resized".into(),
            Rejection::NoRawPreview => "raw-preview-size-unknown".into(),
        }
    }
}

/// Editing and export applications whose name in Software marks a JPEG as not the camera's own.
const EDITORS: &[(&str, &str)] = &[
    ("lightroom", "lightroom"),
    ("photoshop", "photoshop"),
    ("camera raw", "adobe-camera-raw"),
    ("capture one", "capture-one"),
    ("dxo", "dxo"),
    ("luminar", "luminar"),
    ("affinity", "affinity"),
    ("darktable", "darktable"),
    ("rawtherapee", "rawtherapee"),
    ("gimp", "gimp"),
    ("on1", "on1"),
    ("acdsee", "acdsee"),
    ("pixelmator", "pixelmator"),
    ("snapseed", "snapseed"),
    ("nx studio", "nx-studio"),
    ("capture nx", "capture-nx"),
    ("digital photo professional", "canon-dpp"),
    ("imaging edge", "sony-imaging-edge"),
    ("silkypix", "silkypix"),
    ("photos", "photos-app"),
    ("picasa", "picasa"),
    ("inflight", "inflight"),
    ("kestrel", "inflight"),
];

/// The editing application a Software field names, as a fixed key ("lightroom", "capture-one", ...), if any.
pub fn editor_of(software: &str) -> Option<&'static str> {
    let s = software.to_lowercase();
    EDITORS.iter().find(|(needle, _)| s.contains(needle)).map(|(_, app)| *app)
}

/// Whether a Software field reads as camera firmware: "Ver.02.00", "Firmware Version 1.8.1", "1.20", "V1.0".
pub fn is_camera_firmware(software: &str) -> bool {
    let s = software.trim().to_lowercase();
    if s.starts_with("ver") || s.starts_with("firmware") || s.starts_with("fw") {
        return true;
    }
    let body = s.trim_start_matches('v');
    !body.is_empty() && body.chars().all(|c| c.is_ascii_digit() || c == '.') && body.contains(char::is_numeric)
}

/// The facts the camera-original test needs about a reference JPEG.
#[derive(Clone, Debug, PartialEq)]
pub struct RefFacts {
    pub has_maker_note: bool,
    pub software: Option<String>,
    pub width: u32,
    pub height: u32,
}

/// Is this JPEG the camera's original? `raw_preview` is the pixel size of the RAW's largest embedded JPEG.
/// A JPEG stored on its side (width and height swapped) still counts as the same size.
pub fn camera_original(r: &RefFacts, raw_preview: Option<(u32, u32)>) -> Result<(), Rejection> {
    if let Some(sw) = &r.software {
        if let Some(app) = editor_of(sw) {
            return Err(Rejection::EditedExport(app.into()));
        }
        if !is_camera_firmware(sw) {
            return Err(Rejection::SoftwareNotCamera);
        }
    }
    if !r.has_maker_note {
        return Err(Rejection::NoMakerNote);
    }
    let Some(p) = raw_preview else { return Err(Rejection::NoRawPreview) };
    let j = (r.width, r.height);
    if j != p && (j.1, j.0) != p {
        return Err(Rejection::SizeDiffers { jpeg: j, raw_preview: p });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(p: &str) -> FileMeta {
        FileMeta { path: PathBuf::from(p), ..Default::default() }
    }
    fn timed(p: &str, model: &str, dto: &str, sub: Option<&str>) -> FileMeta {
        FileMeta {
            path: PathBuf::from(p),
            model: Some(model.into()),
            date_time_original: Some(dto.into()),
            sub_sec: sub.map(String::from),
        }
    }

    #[test]
    fn pairs_same_folder_basenames_ignoring_case_for_any_raw_extension() {
        let raws = vec![f("/a/DSC_0001.NEF"), f("/a/img_2.cr3"), f("/b/DSC_0001.nef"), f("/a/x.ARW")];
        let jpegs = vec![f("/a/dsc_0001.jpg"), f("/a/IMG_2.JPEG"), f("/c/x.jpg")];
        let (pairs, left) = pair_files(&raws, &jpegs);
        assert_eq!(pairs.len(), 2);
        assert!(pairs.iter().all(|p| p.by == PairedBy::SameFolder));
        assert!(pairs.iter().any(|p| p.raw.ends_with("DSC_0001.NEF") && p.jpeg.ends_with("dsc_0001.jpg")));
        assert_eq!(left.len(), 2, "different folder with no capture time stays unpaired");
        assert!(is_raw(Path::new("a.Nef")) && is_jpeg(Path::new("a.JPG")) && !is_raw(Path::new("a.jpg")));
    }

    #[test]
    fn pairs_across_folders_only_on_model_time_and_subseconds() {
        let raws = vec![
            timed("/card1/A.NEF", "NIKON Z 8", "2026:05:01 10:11:12", Some("42")),
            timed("/card1/B.NEF", "NIKON Z 8", "2026:05:01 10:11:12", None),
            timed("/card1/C.NEF", "NIKON Z 8", "2026:05:01 10:11:13", Some("10")),
        ];
        let jpegs = vec![
            timed("/card2/Z1.JPG", "NIKON Z 8", "2026:05:01 10:11:12", Some("42")),
            timed("/card2/Z2.JPG", "NIKON Z 8", "2026:05:01 10:11:12", None),
            timed("/card2/Z3.JPG", "NIKON Z 6_3", "2026:05:01 10:11:13", Some("10")),
        ];
        let (pairs, left) = pair_files(&raws, &jpegs);
        assert_eq!(pairs.len(), 1);
        assert_eq!(pairs[0].by, PairedBy::CaptureTime);
        assert!(pairs[0].jpeg.ends_with("Z1.JPG"));
        assert_eq!(left.len(), 2, "no subseconds, or another model, never pairs");
    }

    #[test]
    fn ambiguous_capture_times_never_pair() {
        let raws = vec![timed("/r/A.NEF", "Z 8", "t", Some("1"))];
        let jpegs = vec![timed("/j/X.JPG", "Z 8", "t", Some("1")), timed("/k/Y.JPG", "Z 8", "t", Some("1"))];
        let (pairs, _) = pair_files(&raws, &jpegs);
        assert!(pairs.is_empty());
    }

    #[test]
    fn edited_exports_and_crops_are_left_out_with_a_reason() {
        let ok = RefFacts { has_maker_note: true, software: Some("Ver.02.00".into()), width: 8256, height: 5504 };
        assert_eq!(camera_original(&ok, Some((8256, 5504))), Ok(()));
        assert_eq!(camera_original(&ok, Some((5504, 8256))), Ok(()), "stored on its side");
        let no_sw = RefFacts { software: None, ..ok.clone() };
        assert_eq!(camera_original(&no_sw, Some((8256, 5504))), Ok(()));

        let cropped = RefFacts { width: 6000, height: 4000, ..ok.clone() };
        let r = camera_original(&cropped, Some((8256, 5504))).unwrap_err();
        assert_eq!(r.key(), "size-differs-cropped-or-resized");

        let lr = RefFacts { software: Some("Adobe Photoshop Lightroom Classic 14.0 (Windows)".into()), ..ok.clone() };
        assert_eq!(camera_original(&lr, Some((8256, 5504))).unwrap_err().key(), "edited-export:lightroom");
        let c1 = RefFacts { software: Some("Capture One 23 Windows".into()), ..ok.clone() };
        assert_eq!(camera_original(&c1, Some((8256, 5504))).unwrap_err().key(), "edited-export:capture-one");
        let ps = RefFacts { software: Some("Adobe Photoshop 25.0".into()), ..ok.clone() };
        assert_eq!(camera_original(&ps, Some((8256, 5504))).unwrap_err().key(), "edited-export:photoshop");
        let odd = RefFacts { software: Some("SomeTool".into()), ..ok.clone() };
        assert_eq!(camera_original(&odd, Some((8256, 5504))).unwrap_err(), Rejection::SoftwareNotCamera);
        let bare = RefFacts { has_maker_note: false, ..ok.clone() };
        assert_eq!(camera_original(&bare, Some((8256, 5504))).unwrap_err(), Rejection::NoMakerNote);
        assert_eq!(camera_original(&ok, None).unwrap_err(), Rejection::NoRawPreview);
    }
}

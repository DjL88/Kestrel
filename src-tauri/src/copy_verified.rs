//! Copy to (owner, 1 Dec 2026): copy an original into the project's copy folder so it stays readable after the card or
//! camera is disconnected. The source is only ever read: never moved, renamed or deleted. A copy never overwrites
//! anything: it is written to a name that does not exist yet (`create_new`), and a file already there with the very same
//! bytes counts as the copy. A copy counts only once it has been read back and its SHA-256 matches the source's; a copy
//! that does not match is removed (it is our own half-written file) and the error says so.

use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};

const STEP: usize = 4 * 1024 * 1024;

#[derive(serde::Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VerifiedCopy {
    /// Where the copy is.
    pub path: String,
    pub size: u64,
    /// The source's SHA-256, lower-case hex, which the copy was checked against.
    pub sha256: String,
    /// A file with the very same bytes was already there, so nothing was written.
    pub already_there: bool,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn hash_file(path: &Path) -> std::io::Result<(String, u64)> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; STEP];
    let mut size = 0u64;
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 { break; }
        hasher.update(&buffer[..read]);
        size += read as u64;
    }
    Ok((hex(&hasher.finalize()), size))
}

/// "name.ext", then "name (2).ext", "name (3).ext"…
fn candidate(name: &str, n: u32) -> String {
    if n <= 1 { return name.to_string(); }
    match name.rfind('.') {
        Some(dot) if dot > 0 => format!("{} ({n}){}", &name[..dot], &name[dot..]),
        _ => format!("{name} ({n})"),
    }
}

/// One plain file name (no folders, no reserved characters); the caller's template rules make folders.
pub fn safe_name(name: &str) -> Option<String> {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("").trim();
    if base.is_empty() || base == "." || base == ".." { return None; }
    let cleaned: String = base.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '-' } else { c }).collect();
    let cleaned = cleaned.trim_end_matches(['.', ' ']).to_string();
    if cleaned.is_empty() { None } else { Some(cleaned) }
}

/// Copy `source` into `folder` as `name` (or the next free name), verified. Creates `folder` if needed.
pub fn copy_verified(source: &Path, folder: &Path, name: &str) -> Result<VerifiedCopy, String> {
    let name = safe_name(name).ok_or_else(|| "The photo has no name InFlight can copy it under.".to_string())?;
    if !source.is_file() { return Err("The original is no longer there (was the card or camera disconnected?).".to_string()); }
    let (source_hash, source_size) = hash_file(source).map_err(|error| format!("The original could not be read: {error}"))?;
    fs::create_dir_all(folder).map_err(|error| format!("The copy folder could not be made: {error}"))?;
    for n in 1..10_000u32 {
        let target: PathBuf = folder.join(candidate(&name, n));
        if target.exists() {
            // The same photo copied before: that copy counts, and nothing is written again.
            if let Ok((hash, size)) = hash_file(&target) {
                if size == source_size && hash == source_hash {
                    return Ok(VerifiedCopy { path: target.display().to_string(), size, sha256: source_hash, already_there: true });
                }
            }
            continue;
        }
        let mut out = match OpenOptions::new().write(true).create_new(true).open(&target) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("The copy could not be written: {error}")),
        };
        let written = (|| -> std::io::Result<()> {
            let mut input = File::open(source)?;
            let mut buffer = vec![0u8; STEP];
            loop {
                let read = input.read(&mut buffer)?;
                if read == 0 { break; }
                out.write_all(&buffer[..read])?;
            }
            out.sync_all()
        })();
        drop(out);
        if let Err(error) = written {
            let _ = fs::remove_file(&target);
            return Err(format!("The copy could not be written: {error}"));
        }
        let (copy_hash, copy_size) = hash_file(&target).map_err(|error| format!("The copy could not be read back: {error}"))?;
        if copy_hash != source_hash || copy_size != source_size {
            let _ = fs::remove_file(&target);
            return Err("The copy did not match the original when read back, so it was removed. The original is untouched; try again.".to_string());
        }
        return Ok(VerifiedCopy { path: target.display().to_string(), size: copy_size, sha256: source_hash, already_there: false });
    }
    Err("Too many files with this name in the copy folder.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("inflight-copy-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copies_verified_and_never_touches_the_source() {
        let dir = temp("basic");
        let source = dir.join("card").join("DSC_0001.NEF");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, b"raw bytes").unwrap();
        let copy = copy_verified(&source, &dir.join("Project"), "DSC_0001.NEF").unwrap();
        assert_eq!(fs::read(&copy.path).unwrap(), b"raw bytes");
        assert_eq!(fs::read(&source).unwrap(), b"raw bytes", "the source is still there, unchanged");
        assert!(!copy.already_there);
        assert_eq!(copy.size, 9);
    }

    #[test]
    fn the_same_file_again_is_not_copied_twice_and_a_different_one_never_overwrites() {
        let dir = temp("clash");
        let a = dir.join("a").join("DSC_0001.NEF");
        let b = dir.join("b").join("DSC_0001.NEF");
        fs::create_dir_all(a.parent().unwrap()).unwrap();
        fs::create_dir_all(b.parent().unwrap()).unwrap();
        fs::write(&a, b"first").unwrap();
        fs::write(&b, b"second, a different photo").unwrap();
        let into = dir.join("Project");
        let first = copy_verified(&a, &into, "DSC_0001.NEF").unwrap();
        let again = copy_verified(&a, &into, "DSC_0001.NEF").unwrap();
        assert_eq!(again.path, first.path);
        assert!(again.already_there);
        let other = copy_verified(&b, &into, "DSC_0001.NEF").unwrap();
        assert!(other.path.ends_with("DSC_0001 (2).NEF"));
        assert_eq!(fs::read(&first.path).unwrap(), b"first", "the first copy was not overwritten");
    }

    #[test]
    fn a_missing_source_or_a_bad_name_is_said_plainly() {
        let dir = temp("missing");
        assert!(copy_verified(&dir.join("gone.NEF"), &dir.join("P"), "gone.NEF").unwrap_err().contains("disconnected"));
        assert_eq!(safe_name("../.."), None);
        assert_eq!(safe_name("E:\\DCIM\\DSC_0001.NEF").as_deref(), Some("DSC_0001.NEF"));
        assert_eq!(safe_name("a:b?.jpg").as_deref(), Some("a-b-.jpg"));
    }
}

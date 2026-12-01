//! The read-only guard: the profile tool never writes inside a folder of photos it reads.
//!
//! Originals are never written, moved or replaced. The tool only reads its input roots, and every file it writes
//! (cache, journal, profiles, receipt) goes under `--out`. This guard refuses an output path that is, or lies inside,
//! any input root, however it is spelled: different letter case (Windows and macOS file systems ignore case), back or
//! forward slashes, `.` and `..` segments, and symbolic links (resolved when the path exists).

use std::path::{Path, PathBuf};

/// Why an output path was refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refused {
    pub reason: String,
}

/// A path as a lower-case, forward-slash, absolute string with `.` and `..` resolved (no file system access).
pub fn normalise(path: &str, cwd: &str) -> String {
    let s = path.replace('\\', "/");
    let is_drive = s.len() >= 2 && s.as_bytes()[1] == b':' && s.as_bytes()[0].is_ascii_alphabetic();
    let absolute = s.starts_with('/') || is_drive;
    let joined = if absolute { s } else { format!("{}/{}", cwd.replace('\\', "/").trim_end_matches('/'), s) };
    let mut prefix = String::new();
    let mut rest = joined.as_str();
    if joined.len() >= 2 && joined.as_bytes()[1] == b':' {
        prefix = joined[..2].to_ascii_lowercase();
        rest = &joined[2..];
    }
    let mut parts: Vec<&str> = Vec::new();
    for seg in rest.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    format!("{prefix}/{}", parts.join("/")).to_lowercase()
}

fn is_within(child: &str, root: &str) -> bool {
    child == root || root == "/" || child.starts_with(&format!("{}/", root.trim_end_matches('/')))
}

/// Refuse `out` if it is, or is inside, any of `inputs`. Checked both as written and, where the paths exist, with
/// symbolic links resolved.
pub fn check_output(out: &Path, inputs: &[PathBuf]) -> Result<(), Refused> {
    let cwd = std::env::current_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| "/".into());
    let spell = |p: &Path| normalise(&p.to_string_lossy(), &cwd);
    // Resolve the deepest existing ancestor of `out` (it may not exist yet), then re-append the rest.
    let resolved = |p: &Path| -> Option<String> {
        let mut existing = p.to_path_buf();
        let mut tail: Vec<std::ffi::OsString> = Vec::new();
        loop {
            if let Ok(real) = existing.canonicalize() {
                let mut full = real;
                for t in tail.iter().rev() {
                    full.push(t);
                }
                return Some(spell(&full));
            }
            let name = existing.file_name()?.to_os_string();
            tail.push(name);
            if !existing.pop() {
                return None;
            }
        }
    };
    let out_forms: Vec<String> = [Some(spell(out)), resolved(out)].into_iter().flatten().collect();
    for input in inputs {
        let in_forms: Vec<String> = [Some(spell(input)), input.canonicalize().ok().map(|p| spell(&p))].into_iter().flatten().collect();
        for o in &out_forms {
            for i in &in_forms {
                if is_within(o, i) {
                    return Err(Refused {
                        reason: "the output folder is inside a photo folder that is only read; choose a folder outside it"
                            .into(),
                    });
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalises_case_slashes_and_dots() {
        assert_eq!(normalise("C:\\Photos\\In\\.\\x\\..\\Out", "/"), "c:/photos/in/out");
        assert_eq!(normalise("/A/b/../C/", "/"), "/a/c");
        assert_eq!(normalise("rel/x", "/Home/u"), "/home/u/rel/x");
    }

    #[test]
    fn refuses_any_spelling_of_a_path_under_an_input_root() {
        let inputs = vec![PathBuf::from("/photos/In")];
        for out in ["/photos/In/profiles", "/PHOTOS/in/profiles", "/photos/In", "/photos/x/../In/out", "/photos//In/./a/b"] {
            assert!(check_output(Path::new(out), &inputs).is_err(), "{out} must be refused");
        }
        let win = vec![PathBuf::from("C:\\Users\\Me\\Pictures")];
        assert!(check_output(Path::new("c:/users/me/pictures/InFlight"), &win).is_err());
        assert!(check_output(Path::new("C:\\Users\\Me\\Pictures\\..\\Pictures\\p"), &win).is_err());
    }

    #[test]
    fn allows_siblings_and_parents_that_only_share_a_prefix() {
        let inputs = vec![PathBuf::from("/photos/In")];
        assert!(check_output(Path::new("/photos/Input2/profiles"), &inputs).is_ok());
        assert!(check_output(Path::new("/photos/profiles"), &inputs).is_ok());
    }

    #[test]
    fn resolves_symbolic_links_that_point_into_an_input() {
        #[cfg(unix)]
        {
            let base = std::env::temp_dir().join(format!("kestrel-guard-{}", std::process::id()));
            let input = base.join("photos");
            std::fs::create_dir_all(&input).unwrap();
            let link = base.join("sneaky");
            let _ = std::fs::remove_file(&link);
            std::os::unix::fs::symlink(&input, &link).unwrap();
            assert!(check_output(&link.join("out"), &[input.clone()]).is_err());
            let _ = std::fs::remove_dir_all(&base);
        }
    }
}

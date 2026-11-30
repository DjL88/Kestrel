//! The sample cache: one small file per pair under the output folder, written atomically so a stopped run resumes.
//!
//! Sampling a pair means developing a 45-megapixel RAW, so it is done once. Each pair's samples are written to a
//! temporary file and renamed into place (a crash leaves either the old file or the new one, never half a file). A
//! rerun skips every pair whose file already exists and reads. Files hold only the opaque pair id and numbers.

use super::json::Json;
use super::sample::PairSamples;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Write `bytes` to `path` atomically: a temporary file next to it, flushed, then renamed over it.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let tmp = dir.join(format!(".{name}.tmp-{}", std::process::id()));
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    match fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// The per-pair sample cache.
pub struct Cache {
    pub dir: PathBuf,
}

impl Cache {
    pub fn new(out: &Path) -> Self {
        Cache { dir: out.join("samples") }
    }
    fn file(&self, id: &str) -> PathBuf {
        let safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        self.dir.join(format!("{safe}.json"))
    }
    /// Whether a readable entry exists for this pair.
    pub fn has(&self, id: &str) -> bool {
        self.get(id).is_some()
    }
    pub fn get(&self, id: &str) -> Option<PairSamples> {
        let text = fs::read_to_string(self.file(id)).ok()?;
        PairSamples::from_json(&Json::parse(&text).ok()?)
    }
    pub fn put(&self, p: &PairSamples) -> std::io::Result<()> {
        write_atomic(&self.file(&p.id), p.to_json().to_text().as_bytes())
    }
    /// Every readable entry, in id order.
    pub fn all(&self) -> Vec<PairSamples> {
        let mut out: Vec<PairSamples> = fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| fs::read_to_string(e.path()).ok())
            .filter_map(|t| Json::parse(&t).ok())
            .filter_map(|j| PairSamples::from_json(&j))
            .collect();
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }
}

/// The stop file: creating `<out>/STOP` asks a running tool to stop cleanly after the current pair. A new run clears
/// it at start-up (starting a run is the request to go again), so a stop never blocks the next run.
pub struct StopFile {
    pub path: PathBuf,
}

impl StopFile {
    pub fn new(out: &Path) -> Self {
        StopFile { path: out.join("STOP") }
    }
    pub fn requested(&self) -> bool {
        self.path.exists()
    }
    /// Remove a stop left by an earlier run. Returns whether there was one.
    pub fn clear(&self) -> std::io::Result<bool> {
        match fs::remove_file(&self.path) {
            Ok(()) => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(e),
        }
    }
}

/// Sample every pair not yet cached. `work(id)` does the expensive part; returns how many pairs were computed and
/// how many were skipped because they were cached. `stop()` is checked before each pair.
pub fn sample_missing<F, S>(cache: &Cache, ids: &[String], mut work: F, stop: S) -> (usize, usize, Vec<(String, String)>)
where
    F: FnMut(&str) -> Result<PairSamples, String>,
    S: Fn() -> bool,
{
    let (mut computed, mut skipped, mut errors) = (0, 0, Vec::new());
    for id in ids {
        if stop() {
            break;
        }
        if cache.has(id) {
            skipped += 1;
            continue;
        }
        match work(id) {
            Ok(p) => match cache.put(&p) {
                Ok(()) => computed += 1,
                Err(e) => errors.push((id.clone(), format!("cache write failed: {e}"))),
            },
            Err(e) => errors.push((id.clone(), e)),
        }
    }
    (computed, skipped, errors)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::camera_profile::sample::Sample;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("kestrel-cache-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    fn fake(id: &str) -> PairSamples {
        PairSamples {
            id: id.into(),
            iso: 400,
            ev: None,
            scene: 1,
            clipped: 0.0,
            samples: vec![Sample { dev: [0.1; 3], jpeg: [0.2; 3] }],
            detail: None,
        }
    }

    #[test]
    fn a_rerun_skips_cached_pairs_and_a_stop_resumes() {
        let out = tmpdir("resume");
        let cache = Cache::new(&out);
        let ids: Vec<String> = (0..6).map(|i| format!("p{i}")).collect();
        // First run stops after three pairs.
        let done = std::cell::Cell::new(0);
        let (c1, s1, e1) = sample_missing(&cache, &ids, |id| { done.set(done.get() + 1); Ok(fake(id)) }, || done.get() >= 3);
        assert_eq!((c1, s1, e1.len()), (3, 0, 0));
        // The rerun does only the other three.
        let mut calls = Vec::new();
        let (c2, s2, _) = sample_missing(&cache, &ids, |id| { calls.push(id.to_string()); Ok(fake(id)) }, || false);
        assert_eq!((c2, s2), (3, 3));
        assert_eq!(calls, vec!["p3", "p4", "p5"]);
        // And a third run does nothing.
        let (c3, s3, _) = sample_missing(&cache, &ids, |_| panic!("nothing left to do"), || false);
        assert_eq!((c3, s3), (0, 6));
        assert_eq!(cache.all().len(), 6);
        let _ = fs::remove_dir_all(&out);
    }

    #[test]
    fn a_real_stop_file_stops_a_run_and_the_next_run_clears_it_and_carries_on() {
        let out = tmpdir("stopfile");
        fs::create_dir_all(&out).unwrap();
        let cache = Cache::new(&out);
        let stop = StopFile::new(&out);
        let ids: Vec<String> = (0..5).map(|i| format!("s{i}")).collect();
        // The person creates STOP while the third pair is being sampled.
        let mut n = 0;
        let (c1, _, _) = sample_missing(
            &cache,
            &ids,
            |id| {
                n += 1;
                if n == 3 {
                    fs::write(&stop.path, b"").unwrap();
                }
                Ok(fake(id))
            },
            || stop.requested(),
        );
        assert_eq!(c1, 3, "stops cleanly after the current pair");
        assert!(stop.requested());
        // A rerun clears the stop at start-up and does only the remaining pairs.
        assert!(stop.clear().unwrap());
        assert!(!stop.requested());
        let (c2, s2, _) = sample_missing(&cache, &ids, |id| Ok(fake(id)), || stop.requested());
        assert_eq!((c2, s2), (2, 3));
        assert!(!stop.clear().unwrap(), "nothing to clear the second time");
        let _ = fs::remove_dir_all(&out);
    }

    #[test]
    fn writes_are_atomic_and_leave_no_temporary_files() {
        let out = tmpdir("atomic");
        let p = out.join("x.json");
        write_atomic(&p, b"one").unwrap();
        write_atomic(&p, b"two").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "two");
        let names: Vec<String> = fs::read_dir(&out).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["x.json"]);
        // A torn (unreadable) entry counts as missing, so it is redone.
        let cache = Cache::new(&out);
        fs::create_dir_all(&cache.dir).unwrap();
        fs::write(cache.dir.join("p9.json"), b"{\"id\":").unwrap();
        assert!(!cache.has("p9"));
        let _ = fs::remove_dir_all(&out);
    }
}

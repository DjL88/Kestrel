//! Per-stage timings of the develop, for the speed bench (`examples/develop_stages.rs`). Off unless `enable(true)` was
//! called: then each stage the develop passes through is timed and kept until `take()`. When off, `time` only runs the
//! stage (no clock is read), so the app pays nothing for it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

static ENABLED: AtomicBool = AtomicBool::new(false);
static LOG: Mutex<Vec<(&'static str, f64)>> = Mutex::new(Vec::new());

/// Start (true) or stop (false) recording stage times.
pub fn enable(on: bool) {
    ENABLED.store(on, Ordering::Relaxed);
}

/// Run `stage`, and when recording, note how long it took (seconds) under `name`.
pub fn time<T>(name: &'static str, stage: impl FnOnce() -> T) -> T {
    if !ENABLED.load(Ordering::Relaxed) {
        return stage();
    }
    let start = std::time::Instant::now();
    let out = stage();
    let seconds = start.elapsed().as_secs_f64();
    if let Ok(mut log) = LOG.lock() {
        // A stage that runs more than once (on several tiles, or on several threads at once) adds up under one name.
        match log.iter_mut().find(|(n, _)| *n == name) { Some(entry) => entry.1 += seconds, None => log.push((name, seconds)) }
    }
    out
}

/// The stage times recorded since the last call, in the order each first ran. Stages timed inside parallel work add up
/// the time of every thread (thread-seconds, not wall time).
pub fn take() -> Vec<(&'static str, f64)> {
    LOG.lock().map(|mut log| std::mem::take(&mut *log)).unwrap_or_default()
}

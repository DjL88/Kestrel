//! "Your camera, measured": a per-camera, per-picture-style develop profile fitted from RAW + camera-original JPEG
//! pairs, so every RAW can open looking like that camera's own JPEG, whatever the exposure.
//!
//! Classical fitting only: rising tone curves, a 3 x 3 matrix, optional hue sectors, detail and noise ratios as
//! functions of ISO, all with robust statistics. No learned models. The pipeline:
//!
//! 1. `key`: which camera and picture style made a JPEG (maker note), so styles are never mixed;
//! 2. `pairs`: RAW + JPEG pairing and the camera-original test (edited exports and crops are left out, with reasons);
//! 3. `guard`: the output folder is never inside a photo folder (originals are only read);
//! 4. `align` + `sample`: sub-pixel alignment, then samples from the interior, pairs chosen stratified by ISO,
//!    exposure and scene; `cache` keeps each pair's samples so a stopped run resumes;
//! 5. `fit_tone`, `fit_colour`, `fit_detail_noise`: the exposure-independent fit;
//! 6. `profile`: the shareable result (fitted statistics only).
//!
//! A second mode, `style`, does the opposite pairing for "Learn my style from my library": it wants the person's own
//! edited exports (crops and resizes included) and leaves the camera's JPEG out; see `style.rs`.
//!
//! Everything is pure except `cache` and `guard`, which the command-line tool (`bin/inflight-camera-profile.rs`) uses
//! for its output folder. Applying a profile in the develop and the fallback between cameras (a TypeScript matcher, kept at commit 7540fa9 for
//! the integration PR) come after.

pub mod align;
pub mod cache;
pub mod fit_colour;
pub mod fit_detail_noise;
pub mod fit_tone;
pub mod guard;
pub mod json;
pub mod key;
pub mod pairs;
pub mod profile;
pub mod robust;
pub mod sample;
pub mod style;

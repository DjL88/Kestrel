//! Kestrel's own RAW pipeline, shared by every platform: the desktop app links it natively and the web build runs it as
//! WebAssembly, so a photo develops the same way everywhere. Pure functions over bytes: no files, no clock, no network.

pub mod camera_look;
pub mod camera_profile;
mod local_contrast;
pub mod highlight_fill;
pub mod jpeg_encode;
pub mod lens_correction;
pub mod lensfun;
pub mod nikon_he;
pub mod reference_jpeg;
pub mod scene_develop;
pub mod stage_timing;
mod develop;

pub use develop::{apply_orientation, as_shot_white_of, correct_geometry, correct_sensor, develop_as_shot, develop_corrected, with_comment, develop_jpeg, develop_jpeg_screen, develop_rgb16, develop_rgb16_half, develop_rgb16_half_sized, develop_rgb16_half_settled, develop_rgb16_region, develop_rgb16_recovery, develop_rgb16_recovery_from, explain, recovery_offset_of, rgb16_bytes, rgb16_from_bytes, FrameSettings, RegionDevelop};

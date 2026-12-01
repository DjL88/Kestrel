//! Writes `tests/fixtures/synthetic-portrait-flagless.dng`: a synthetic RAW (no real photo, no camera data) of an
//! upright-portrait scene whose Orientation flag says "normal", while its embedded camera JPEG is already turned
//! upright, as some cameras store a portrait shot. The sensor data is landscape (480 x 320), the JPEG portrait (320 x 480).
//!
//! It is the test file for the develop's orientation fallback (`develop::upright_orientation`): the grid shows the
//! camera's JPEG upright, so the develop must turn the sensor data a quarter clockwise (as EXIF 6 would) to agree.
//!
//!   cargo run -p kestrel-raw --example make_flagless_portrait [-- <out.dng>]
//!
//! Deterministic: running it again writes the same scene (the DNG's timestamps aside).

use image::{DynamicImage, RgbImage};
use rawler::decoders::RawDecodeParams;
use rawler::dng::writer::DngWriter;
use rawler::dng::{CropMode, DngCompression, DngPhotometricConversion, DNG_VERSION_V1_4};
use rawler::imgop::develop::RawDevelop;
use rawler::rawsource::RawSource;

/// The upright scene's width and height (portrait). The sensor stores it turned a quarter anticlockwise.
const UPRIGHT: (usize, usize) = (320, 480);

/// The upright scene at (u, v) in 0..1, as linear red, green and blue: a sky that darkens upwards, a dark bird high on
/// the left, a pale pole low on the right and striped green ground along the bottom. Nothing in it is symmetrical, so
/// only one turn of it matches.
fn scene(u: f32, v: f32) -> [f32; 3] {
    if v > 0.82 {
        let stripe = if ((u * 40.0) as i32) % 2 == 0 { 0.12 } else { 0.0 };
        return [0.18 + stripe, 0.42 + stripe, 0.12 + stripe];
    }
    let (bx, by) = (u - 0.3, v - 0.22);
    if bx * bx / 0.01 + by * by / 0.004 < 1.0 { return [0.05, 0.045, 0.04]; }
    if (u - 0.74).abs() < 0.03 && v > 0.45 { return [0.85, 0.82, 0.75]; }
    [0.2 + 0.35 * v, 0.3 + 0.3 * v, 0.6 + 0.2 * v]
}

fn main() {
    let out = std::env::args().nth(1).map(std::path::PathBuf::from).unwrap_or_else(|| {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/synthetic-portrait-flagless.dng")
    });
    let (uw, uh) = UPRIGHT;
    // The sensor (landscape, uh x uw) holds the scene turned a quarter anticlockwise: turning it clockwise (EXIF 6)
    // gives the upright scene, so sensor (sx, sy) is upright (uw - 1 - sy, sx).
    let (sw, sh) = (uh, uw);
    let white = 15520f32;
    let pixels: Vec<u16> = (0..sw * sh).map(|i| {
        let (sx, sy) = (i % sw, i / sw);
        let (x, y) = (uw - 1 - sy, sx);
        let rgb = scene(x as f32 / uw as f32, y as f32 / uh as f32);
        let site = (sx % 2) + 2 * (sy % 2); // RGGB
        let level = [rgb[0] * 0.55, rgb[1], rgb[1], rgb[2] * 0.7][site];
        (1008.0 + level * (white - 1008.0)).round() as u16
    }).collect();
    let decoded = ticoraw::DecodedRaw {
        make: "NIKON CORPORATION".into(), model: "NIKON Z 8".into(),
        image: ticoraw::CfaImage { width: sw, height: sh, pixels },
        color: ticoraw::ColorInfo { cfa_pattern: [0, 1, 1, 2], black_level: [1008; 4], white_level: 15520,
            color_matrix: Some([(9000, 10000), (-2000, 10000), (-500, 10000), (-4000, 10000), (12000, 10000), (1500, 10000), (-800, 10000), (2200, 10000), (6000, 10000)]),
            as_shot_neutral: Some([(1, 2), (1, 1), (2, 3)]) },
        // "Normal": the flag a camera without a tilt sensor (or one that left it unset) writes.
        orientation: 1, crop: None, baseline_exposure: None,
    };
    let bare = ticoraw::dng::encode_uncompressed_dng(&decoded).expect("encode the sensor data");

    let source = RawSource::new_from_slice(&bare);
    let decoder = rawler::get_decoder(&source).expect("read the sensor data back");
    let params = RawDecodeParams { image_index: 0 };
    let rawimage = decoder.raw_image(&source, &params, false).expect("raw image");
    let metadata = decoder.raw_metadata(&source, &params).expect("metadata");
    // The camera's JPEG: a plain develop of the sensor data, turned upright (a quarter clockwise) by the camera.
    let developed = RawDevelop::default().develop_intermediate(&rawimage).expect("develop").to_dynamic_image().expect("picture").to_rgb8();
    let upright: RgbImage = image::imageops::rotate90(&developed);
    assert_eq!((upright.width() as usize, upright.height() as usize), (uw, uh), "the camera's JPEG is portrait");

    let mut file = std::io::Cursor::new(Vec::new());
    let mut dng = DngWriter::new(&mut file, DNG_VERSION_V1_4).expect("DNG writer");
    let mut raw = dng.subframe_on_root(0);
    raw.raw_image(&rawimage, CropMode::Best, DngCompression::Lossless, DngPhotometricConversion::Original, 1).expect("raw IFD");
    raw.finalize().expect("raw IFD");
    let mut preview = dng.subframe(1);
    preview.preview(&DynamicImage::ImageRgb8(upright), 0.9).expect("preview IFD");
    preview.finalize().expect("preview IFD");
    dng.load_base_tags(&rawimage).expect("base tags");
    dng.load_metadata(&metadata).expect("metadata");
    dng.root_ifd_mut().add_tag(rawler::tags::ExifTag::Orientation, 1u16);
    dng.close().expect("close the DNG");
    let bytes = file.into_inner();
    std::fs::write(&out, &bytes).expect("write the fixture");
    println!("{}  {} bytes", out.display(), bytes.len());
}

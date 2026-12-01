//! Parity with today's TypeScript stage (`editStageRgb16`, src/core/master16.ts): the fixtures were written by
//! `node --import tsx scripts/edit-stage-parity.ts fixtures` from synthetic pictures (`src/core/editStageFixture.ts`),
//! which `synthetic` below makes again sample for sample. Every staged sample must be within 1 of 65535 of the
//! TypeScript's, edges included.
use kestrel_edit::{edit_stage, edit_stage_region, parse_recipe, Rect, Rgb16};
use std::path::PathBuf;

/// `syntheticRgb16` (src/core/editStageFixture.ts), integer for integer.
fn synthetic(width: usize, height: usize, seed: u32) -> Rgb16 {
    let mut state: u32 = if seed == 0 { 1 } else { seed };
    let mut next = move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state as i64
    };
    let mut data = vec![0u16; width * height * 3];
    let clamp = |v: i64| v.clamp(0, 65535) as u16;
    for y in 0..height as i64 {
        for x in 0..width as i64 {
            let mut level = 2000 + (x * 50000) / (width as i64 - 1).max(1);
            if ((x >> 5) + (y >> 5)) & 1 == 1 {
                level = (level * 3) / 4;
            }
            let (mut r, mut g, mut b) = (level + (y * 7) % 3000 - 1500, level, level - (x * 11) % 2500 + 1250);
            if x % 41 == 0 {
                (r, g, b) = (52000, 30000, 56000);
            } else if x % 41 == 1 {
                (r, g, b) = (64000, 64000, 64000);
            }
            let amp = 200 + level / 40;
            let i = ((y * width as i64 + x) * 3) as usize;
            data[i] = clamp(r + next() % (2 * amp + 1) - amp);
            data[i + 1] = clamp(g + next() % (2 * amp + 1) - amp);
            data[i + 2] = clamp(b + next() % (2 * amp + 1) - amp);
        }
    }
    Rgb16 { width, height, data }
}

struct Case { name: String, image: Rgb16, rows: Vec<usize>, recipe_json: String, expected: Vec<u16> }

fn case(name: &str) -> Case {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let meta: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.join(format!("{name}.json"))).unwrap()).unwrap();
    let (w, h) = (meta["width"].as_u64().unwrap() as usize, meta["height"].as_u64().unwrap() as usize);
    let rows = match meta["rows"].as_array() {
        Some(list) => list.iter().map(|v| v.as_u64().unwrap() as usize).collect(),
        None => (0..h).collect(),
    };
    let expected = std::fs::read(dir.join(format!("{name}.bin"))).unwrap().chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    Case { name: name.into(), image: synthetic(w, h, meta["seed"].as_u64().unwrap() as u32), rows, recipe_json: meta["recipe"].to_string(), expected }
}

fn rows_of(image: &Rgb16, rows: &[usize]) -> Vec<u16> {
    rows.iter().flat_map(|&y| image.data[y * image.width * 3..(y + 1) * image.width * 3].iter().copied()).collect()
}

/// Largest difference and how many samples differ.
fn diff(a: &[u16], b: &[u16]) -> (u16, usize) {
    assert_eq!(a.len(), b.len());
    a.iter().zip(b).fold((0, 0), |(m, n), (x, y)| { let d = x.abs_diff(*y); (m.max(d), n + (d > 0) as usize) })
}

fn check(name: &str) {
    let c = case(name);
    let recipe = parse_recipe(&c.recipe_json).unwrap();
    let mut image = c.image.clone();
    let report = edit_stage(&mut image, &recipe).unwrap();
    let got = rows_of(&image, &c.rows);
    let (max, count) = diff(&got, &c.expected);
    println!("{}: max |diff| {max}, {count} of {} samples differ, own denoise {:?}", c.name, got.len(), report);
    assert!(max <= 1, "{}: max |diff| {max} > 1 LSB", c.name);
    if recipe.own > 0.0 {
        assert!(report.model.is_some() && report.strength > 0.0, "{}: the own denoise must have run: {report:?}", c.name);
    }
}

#[test]
fn geometry_matches_typescript() { check("geometry"); }

#[test]
fn pincushion_profile_matches_typescript() { check("pincushion-poly5"); }

#[test]
fn noise_matches_typescript() { check("noise"); }

#[test]
fn whole_stage_over_several_tiles_matches_typescript() { check("whole-stage-tiles"); }

#[test]
fn synthetic_picture_is_the_typescript_one() {
    // The recipe-free part of the fixture: an identity stage gives the input back, so the generator itself is checked.
    let image = synthetic(96, 72, 7);
    assert_eq!(image.data[0..6], [52056, 30105, 55844, 64220, 63838, 63780]);
}

#[test]
fn view_region_equals_the_whole_stage_cropped() {
    let c = case("whole-stage-tiles");
    let recipe = parse_recipe(&c.recipe_json).unwrap();
    let mut whole = c.image.clone();
    edit_stage(&mut whole, &recipe).unwrap();
    for rect in [Rect { x: 500, y: 490, w: 40, h: 40 }, Rect { x: 0, y: 0, w: 30, h: 20 }, Rect { x: 530, y: 500, w: 30, h: 40 }, Rect { x: 100, y: 200, w: 300, h: 100 }] {
        let (view, _) = edit_stage_region(&c.image, &recipe, rect).unwrap();
        let mut expected = Vec::new();
        for y in rect.y..rect.y + rect.h {
            expected.extend_from_slice(&whole.data[(y * whole.width + rect.x) * 3..(y * whole.width + rect.x + rect.w) * 3]);
        }
        assert_eq!(view.data, expected, "{rect:?}");
    }
}

#[test]
fn bytes_round_trip() {
    let image = synthetic(17, 5, 3);
    assert_eq!(Rgb16::from_bytes(&image.to_bytes()).unwrap(), image);
    assert!(Rgb16::from_bytes(&[1, 0, 0, 0, 1, 0, 0, 0]).is_err());
}

#[test]
fn tiny_picture_with_own_denoise_is_refused_like_typescript() {
    let mut image = synthetic(12, 12, 5);
    let recipe = parse_recipe(r#"{"own":0.5}"#).unwrap();
    assert!(edit_stage(&mut image, &recipe).is_err());
}

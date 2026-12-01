//! Where pure white comes from in a develop: how much of the frame the sensor saturated (any channel at its clip
//! level after rescaling), how much is pure white after Kestrel's develop under the camera look's settings, and after
//! the camera look itself, against the camera's own JPEG.
//!
//!   cargo run --release --example highlight_report -- <file.raw> [more.raw ...]
use rawler::imgop::develop::{Intermediate, ProcessingStep, RawDevelop};

fn white_share(display: &image::ImageBuffer<image::Rgb<u16>, Vec<u16>>) -> (f64, f64) {
    let t = (65535.0 * 254.5 / 255.0) as u16;
    let (mut all, mut any, mut n) = (0u64, 0u64, 0u64);
    for p in display.pixels() {
        let c = p.0.iter().filter(|v| **v >= t).count();
        all += (c == 3) as u64;
        any += (c > 0) as u64;
        n += 1;
    }
    (100.0 * all as f64 / n as f64, 100.0 * any as f64 / n as f64)
}

fn main() {
    for file in std::env::args().skip(1) {
        let bytes = std::fs::read(&file).expect("read");
        let (mut raw, _) = kestrel_raw::nikon_he::decode_sensor(&bytes).expect("decode");
        let steps = [ProcessingStep::Rescale, ProcessingStep::Demosaic, ProcessingStep::CropActiveArea, ProcessingStep::CropDefault];
        if let Ok(Intermediate::ThreeColor(px)) = RawDevelop::new_with(&steps).develop_intermediate(&raw) {
            let (mut any, mut all, mut n) = (0u64, 0u64, 0u64);
            for p in px.data.iter() {
                let c = p.iter().filter(|v| **v >= 0.999).count();
                any += (c > 0) as u64;
                all += (c == 3) as u64;
                n += 1;
            }
            println!("{file}\n  sensor: any channel saturated {:.2}%  all three {:.2}%", 100.0 * any as f64 / n as f64, 100.0 * all as f64 / n as f64);
            let mut maxc = [0f32; 3];
            let mut hist = [[0u64; 20]; 3];
            for p in px.data.iter() { for c in 0..3 { maxc[c] = maxc[c].max(p[c]); let b = ((p[c] * 20.0) as usize).min(19); hist[c][b] += 1; } }
            println!("  channel max {maxc:?}; share >= 0.95: {:?}", (0..3).map(|c| format!("{:.2}%", 100.0 * hist[c][19] as f64 / n as f64)).collect::<Vec<_>>());
        }
        let lens = kestrel_raw::correct_sensor(&bytes, &mut raw);
        let mut display = kestrel_raw::develop_corrected(&raw, &lens, &kestrel_raw::scene_develop::Look::for_camera_look(), false).expect("develop").expect("covered");
        let (a, b) = white_share(&display);
        println!("  develop (camera-look settings, before the look): pure white {a:.2}%  any channel {b:.2}%");
        if let Some(preview) = kestrel_raw::camera_look::embedded_preview(&bytes) {
            if let Some(look) = kestrel_raw::camera_look::fit(&display, &preview) {
                look.apply(&mut display);
                let (a, b) = white_share(&display);
                println!("  after the camera look: pure white {a:.2}%  any channel {b:.2}%");
                // Colour against the camera's JPEG on 8 x 8 block means, where the camera JPEG is bright (any channel
                // >= 240 of 255: the highlights reconstruction shapes), and on the rest for comparison. Both the same
                // size and turned the same (raw orientation 1 on these files).
                if preview.width() == display.width() && preview.height() == display.height() {
                    let (w, h) = (display.width() as usize, display.height() as usize);
                    let lin = |v: f64| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
                    let (mut hi, mut nhi, mut lo, mut nlo) = (0f64, 0u64, 0f64, 0u64);
                    for by in (0..h - 8).step_by(8) {
                        for bx in (0..w - 8).step_by(8) {
                            let (mut a, mut c) = ([0f64; 3], [0f64; 3]);
                            let mut bright = false;
                            for y in by..by + 8 {
                                for x in bx..bx + 8 {
                                    let d = display.get_pixel(x as u32, y as u32).0;
                                    let p = preview.get_pixel(x as u32, y as u32).0;
                                    for k in 0..3 {
                                        a[k] += lin(d[k] as f64 / 65535.0);
                                        c[k] += lin(p[k] as f64 / 255.0);
                                    }
                                    bright |= p.iter().any(|v| *v >= 240);
                                }
                            }
                            let e = kestrel_raw::camera_profile::fit_colour::delta_e00(
                                kestrel_raw::camera_profile::fit_colour::lab(a.map(|v| v / 64.0)),
                                kestrel_raw::camera_profile::fit_colour::lab(c.map(|v| v / 64.0)));
                            if bright { hi += e; nhi += 1 } else { lo += e; nlo += 1 }
                        }
                    }
                    println!("  CIEDE2000 vs the camera JPEG (8 x 8 means): highlights {:.2} ({} blocks), elsewhere {:.2}", hi / nhi as f64, nhi, lo / nlo.max(1) as f64);
                }
            }
        }
    }
}

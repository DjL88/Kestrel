//! The recovery develop against the default one, on a RAW with blown highlights: the exposure offset chosen, pure white
//! share, texture kept where the default develop is pure white, and colour (hue and chroma only) against the camera's
//! JPEG in its highlights.
//!
//!   cargo run --release --example recovery_report -- <file.raw> [more.raw ...]
use image::{ImageBuffer, Rgb};
use kestrel_raw::camera_profile::fit_colour::{delta_e00, lab};

type Pic = ImageBuffer<Rgb<u16>, Vec<u16>>;
const WHITE: u16 = (65535.0 * 254.5 / 255.0) as u16;

fn pure_white(p: &Pic) -> f64 {
    100.0 * p.pixels().filter(|q| q.0.iter().all(|v| *v >= WHITE)).count() as f64 / (p.width() * p.height()) as f64
}

fn luma(p: &Pic, x: u32, y: u32) -> f64 {
    let q = p.get_pixel(x, y).0;
    (0.2126 * q[0] as f64 + 0.7152 * q[1] as f64 + 0.0722 * q[2] as f64) / 65535.0
}

fn main() {
    let lin = |v: f64| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
    for file in std::env::args().skip(1) {
        let bytes = std::fs::read(&file).expect("read");
        let ev = kestrel_raw::recovery_offset_of(&bytes).expect("offset");
        let (default, _) = (kestrel_raw::develop_rgb16(&bytes).expect("develop"), ());
        let (recovery, _) = kestrel_raw::develop_rgb16_recovery(&bytes, ev, false).expect("recovery");
        println!("{file}\n  recovery offset {ev:+.3} EV; pure white: default {:.2}%  recovery {:.2}%", pure_white(&default), pure_white(&recovery));
        // Texture where the default develop is pure white: mean |luma - 3x3 mean| (in 1/1000s of white), both develops.
        let (w, h) = default.dimensions();
        let (mut td, mut tr, mut n) = (0f64, 0f64, 0u64);
        for y in (1..h - 1).step_by(2) {
            for x in (1..w - 1).step_by(2) {
                if !default.get_pixel(x, y).0.iter().all(|v| *v >= WHITE) { continue; }
                let hp = |p: &Pic| {
                    let mut s = 0.0;
                    for dy in 0..3 { for dx in 0..3 { s += luma(p, x + dx - 1, y + dy - 1); } }
                    (luma(p, x, y) - s / 9.0).abs()
                };
                td += hp(&default);
                tr += hp(&recovery);
                n += 1;
            }
        }
        println!("  texture where the default is pure white ({} samples): default {:.3}  recovery {:.3} (x1000)", n, 1000.0 * td / n.max(1) as f64, 1000.0 * tr / n.max(1) as f64);
        // Seam: across the band's edge where it is crossed smoothly (neighbouring pixels on either side of FILL_FROM), the step in the
        // result must be the step in the default (|Δout - Δdefault| in levels of 255). Halo: no pixel below the band
        // changes, and none within 8 px of a blown area.
        let from = kestrel_raw::highlight_fill::FILL_FROM;
        let (mut seam, mut seam_max, mut seam_n, mut below_changed, mut ring_changed) = (0f64, 0f64, 0u64, 0u64, 0u64);
        let blown: Vec<bool> = default.pixels().map(|q| q.0.iter().all(|v| *v >= WHITE)).collect();
        for y in 0..h {
            for x in 0..w {
                let l = luma(&default, x, y);
                if l < from {
                    if default.get_pixel(x, y) != recovery.get_pixel(x, y) {
                        below_changed += 1;
                        let near = (y.saturating_sub(8)..(y + 9).min(h)).any(|yy| (x.saturating_sub(8)..(x + 9).min(w)).any(|xx| blown[(yy * w + xx) as usize]));
                        if near { ring_changed += 1; }
                    }
                }
                if x + 1 < w {
                    let l2 = luma(&default, x + 1, y);
                    // A smooth crossing of the band's edge (both within 0.02 of it): a real edge into a blown area is not a seam.
                    if (l < from) != (l2 < from) && (l - from).abs() < 0.02 && (l2 - from).abs() < 0.02 {
                        let step_out = (luma(&recovery, x + 1, y) - luma(&recovery, x, y)) * 255.0;
                        let step_def = (l2 - l) * 255.0;
                        let d = (step_out - step_def).abs();
                        seam += d;
                        seam_max = seam_max.max(d);
                        seam_n += 1;
                    }
                }
            }
        }
        println!("  seam across the band edge ({seam_n} pairs): |step change| mean {:.3}, max {:.2} levels of 255; halo: pixels below the band changed {below_changed}, within 8 px of a blown area {ring_changed}", seam / seam_n.max(1) as f64, seam_max);
        // Colour against the camera's JPEG where it is bright: hue and chroma only (the camera's own lightness used for
        // both, so a darker recovery isn't counted as a colour error).
        if let Some(preview) = kestrel_raw::camera_look::embedded_preview(&bytes) {
            if preview.dimensions() == default.dimensions() {
                // [camera clipped there, camera not clipped]: (default sum, recovery sum, blocks)
                let mut acc = [(0f64, 0f64, 0u64); 2];
                for by in (0..h - 8).step_by(8) {
                    for bx in (0..w - 8).step_by(8) {
                        let (mut a, mut b, mut c) = ([0f64; 3], [0f64; 3], [0f64; 3]);
                        let (mut bright, mut camera_clipped) = (false, false);
                        for y in by..by + 8 { for x in bx..bx + 8 {
                            let (d, r, p) = (default.get_pixel(x, y).0, recovery.get_pixel(x, y).0, preview.get_pixel(x, y).0);
                            for k in 0..3 { a[k] += lin(d[k] as f64 / 65535.0); b[k] += lin(r[k] as f64 / 65535.0); c[k] += lin(p[k] as f64 / 255.0); }
                            bright |= p.iter().any(|v| *v >= 240);
                            camera_clipped |= p.iter().any(|v| *v >= 255);
                        } }
                        if !bright { continue; }
                        let cam = lab(c.map(|v| v / 64.0));
                        let mut ld = lab(a.map(|v| v / 64.0));
                        let mut lr = lab(b.map(|v| v / 64.0));
                        ld[0] = cam[0];
                        lr[0] = cam[0];
                        let slot = &mut acc[if camera_clipped { 0 } else { 1 }];
                        slot.0 += delta_e00(ld, cam);
                        slot.1 += delta_e00(lr, cam);
                        slot.2 += 1;
                    }
                }
                for (name, (d, r, m)) in ["where the camera clipped", "bright, camera not clipped"].iter().zip(acc) {
                    println!("  hue+chroma CIEDE2000 vs the camera JPEG, {name} ({m} blocks): default {:.2}  recovery {:.2}", d / m.max(1) as f64, r / m.max(1) as f64);
                }
            }
        }
    }
}

//! Which develop stage makes fine texture look painted (flat blotches with hard edges)? Develops one RAW several ways
//! and writes the same crop of each as a PNG, next to the camera's own JPEG, so the stages can be compared by eye
//! (no figure is printed for it: a block-flatness share tried here read 0 on crops that were plainly painted).
//!
//!   cargo run --release --example painted_report -- <file.raw> <out dir> [centre x 0..1] [centre y 0..1] [crop px] [capture blur px]
//!
//! Variants (full size, then the half-size develop the editor works on):
//!   app            what the app shows: the As shot develop (`Look::for_camera_look` and the camera's look on top)
//!   no-luma-nr     luminance noise reduction off
//!   no-sharpen     capture sharpening off too
//!   no-refine      colour noise reduction off as well (demosaic and colour only)
//! Every variant gets the camera look the app fitted, so only the named stage differs. Reads the original only and
//! writes only into the folder you give it.
use image::{ImageBuffer, Rgb, RgbImage};
use kestrel_raw::scene_develop::Look;

type Picture = ImageBuffer<Rgb<u16>, Vec<u16>>;

fn crop8(picture: &Picture, cx: f32, cy: f32, size: u32) -> RgbImage {
    let (w, h) = picture.dimensions();
    let size_w = size.min(w);
    let size_h = size.min(h);
    let x0 = ((w as f32 * cx) as i64 - size_w as i64 / 2).clamp(0, (w - size_w) as i64) as u32;
    let y0 = ((h as f32 * cy) as i64 - size_h as i64 / 2).clamp(0, (h - size_h) as i64) as u32;
    RgbImage::from_fn(size_w, size_h, |x, y| {
        let p = picture.get_pixel(x0 + x, y0 + y).0;
        Rgb([(p[0] >> 8) as u8, (p[1] >> 8) as u8, (p[2] >> 8) as u8])
    })
}

fn crop_preview(preview: &RgbImage, cx: f32, cy: f32, size: u32) -> RgbImage {
    let (w, h) = preview.dimensions();
    let size_w = size.min(w);
    let size_h = size.min(h);
    let x0 = ((w as f32 * cx) as i64 - size_w as i64 / 2).clamp(0, (w - size_w) as i64) as u32;
    let y0 = ((h as f32 * cy) as i64 - size_h as i64 / 2).clamp(0, (h - size_h) as i64) as u32;
    RgbImage::from_fn(size_w, size_h, |x, y| *preview.get_pixel(x0 + x, y0 + y))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: painted_report <file.raw> <out dir> [centre x] [centre y] [crop px]");
        std::process::exit(2);
    }
    let number = |i: usize, default: f32| args.get(i).and_then(|v| v.parse::<f32>().ok()).unwrap_or(default);
    let (cx, cy, size) = (number(3, 0.5), number(4, 0.5), number(5, 480.0) as u32);
    let out = &args[2];
    let bytes = std::fs::read(&args[1]).expect("read the RAW file");
    let (mut raw, _) = kestrel_raw::nikon_he::decode_sensor(&bytes).expect("decode");
    let lens = kestrel_raw::correct_sensor(&bytes, &mut raw);
    let preview = kestrel_raw::camera_look::embedded_preview(&bytes);
    println!("{} {}", raw.clean_make, raw.clean_model);

    // Optional sixth argument: the capture blur to undo (px), to try another than the camera's default.
    let base = Look { capture_sigma: number(6, 0.0), ..Look::for_camera_look() };
    if let Some(plain) = kestrel_raw::develop_corrected(&raw, &lens, &Look { luma_denoise: 0.0, sharpen: 0.0, chroma_denoise: 0.0, ..base }, false).expect("develop") {
        let noise = kestrel_raw::scene_develop::refine_noise_of(&plain, &raw, &base);
        println!("noise (finest band, by brightness, x1000): {:?}", noise.capture[0].iter().map(|v| (v * 100000.0).round() / 100.0).collect::<Vec<_>>());
        println!("luma noise x1000: {:?}", noise.luma.iter().map(|v| (v * 100000.0).round() / 100.0).collect::<Vec<_>>());
    }
    let variants: [(&str, Look); 4] = [
        ("app", base),
        ("no-luma-nr", Look { luma_denoise: 0.0, ..base }),
        ("no-sharpen", Look { luma_denoise: 0.0, sharpen: 0.0, ..base }),
        ("no-refine", Look { luma_denoise: 0.0, sharpen: 0.0, chroma_denoise: 0.0, ..base }),
    ];
    for half in [false, true] {
        let mut camera_look = None;
        for (name, look) in &variants {
            let start = std::time::Instant::now();
            let Some(mut picture) = kestrel_raw::develop_corrected(&raw, &lens, look, half).expect("develop") else { eprintln!("not a sensor this develop handles"); return };
            if camera_look.is_none() {
                camera_look = preview.as_ref().and_then(|p| kestrel_raw::camera_look::fit_turned(&picture, p)).map(|(l, _)| l);
                if camera_look.is_none() { println!("  (no camera look fitted: variants shown without it)"); }
            }
            if let Some(l) = &camera_look { l.apply(&mut picture); }
            let seconds = start.elapsed().as_secs_f32();
            let crop = crop8(&picture, cx, cy, if half { size / 2 } else { size });
            let label = format!("{}-{name}", if half { "half" } else { "full" });
            crop.save(format!("{out}/{label}.png")).expect("write");
            println!("{label:<18} {} x {}  {seconds:>5.1} s", picture.width(), picture.height());
            if !half && *name == "app" {
                // The whole frame, small, to find the crop centre by eye.
                let (w, h) = picture.dimensions();
                let step = (w.max(h) / 1200).max(1);
                RgbImage::from_fn(w / step, h / step, |x, y| { let p = picture.get_pixel(x * step, y * step).0; Rgb([(p[0] >> 8) as u8, (p[1] >> 8) as u8, (p[2] >> 8) as u8]) })
                    .save(format!("{out}/whole.png")).expect("write");
            }
        }
    }
    if let Some(preview) = &preview {
        let crop = crop_preview(preview, cx, cy, size * preview.width() / raw.width.max(1) as u32);
        crop.save(format!("{out}/camera-jpeg.png")).expect("write");
        println!("{:<18} {} x {}", "camera-jpeg", preview.width(), preview.height());
    }
}

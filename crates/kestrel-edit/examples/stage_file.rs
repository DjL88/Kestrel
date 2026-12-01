//! Run the Rust edit stage on a 16-bit picture file and time it (used by scripts/edit-stage-parity.ts).
//!
//!   cargo run --release --example stage_file -- <in.rgb16> <recipe.json> <out.rgb16>
//!
//! Prints one JSON line: the whole stage's time on every core, the threads used, and the view-local stage's time for a
//! 2560 x 1440 view in the middle (a 100% view), when the picture is large enough. Keep pictures out of Git.
use kestrel_edit::{edit_stage, edit_stage_region, parse_recipe, Rect, Rgb16};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 4 {
        eprintln!("usage: stage_file <in.rgb16> <recipe.json> <out.rgb16>");
        std::process::exit(2);
    }
    let image = Rgb16::from_bytes(&std::fs::read(&args[1]).expect("read picture")).expect("picture");
    let recipe = parse_recipe(&std::fs::read_to_string(&args[2]).expect("read recipe")).expect("recipe");
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    let mut staged = image.clone();
    let start = Instant::now();
    let report = edit_stage(&mut staged, &recipe).expect("stage");
    let ms = start.elapsed().as_secs_f64() * 1000.0;
    std::fs::write(&args[3], staged.to_bytes()).expect("write");
    let region = if image.width >= 2560 + 64 && image.height >= 1440 + 64 {
        let rect = Rect { x: (image.width - 2560) / 2, y: (image.height - 1440) / 2, w: 2560, h: 1440 };
        let start = Instant::now();
        let (view, _) = edit_stage_region(&image, &recipe, rect).expect("region");
        let region_ms = start.elapsed().as_secs_f64() * 1000.0;
        let mut same = true;
        for y in 0..rect.h {
            let from = ((rect.y + y) * image.width + rect.x) * 3;
            same &= view.data[y * rect.w * 3..(y + 1) * rect.w * 3] == staged.data[from..from + rect.w * 3];
        }
        format!(r#","viewLocal":{{"rect":"2560x1440","ms":{region_ms:.0},"equalsWholeStage":{same}}}"#)
    } else {
        String::new()
    };
    println!(r#"{{"ms":{ms:.0},"threads":{threads},"ownStrength":{},"note":{}{region}}}"#, report.strength, report.note.map(|n| format!("{n:?}")).unwrap_or("null".into()));
}

//! The own denoise on a whole 16-bit RGB picture (`src/core/ownDenoiseImage.ts`, `ownDenoiseRgb16` with the guard):
//! one noise model and one set of noise levels for the picture, the quality guard, then 512 px tiles with a halo so each
//! tile's interior equals the whole-picture result. Tiles run on every core natively; the samples are the same.
use crate::{js, own::{self, NoiseModel, PlaneSigmas, Search, TileOptions}, par, srgb};

pub const TILE: usize = 512;
const MAX_PIXELS: usize = 80_000_000;
const SAFETY_MIN_DETAIL: f64 = 0.6;
const SAFETY_MIN_WORST_BLOCK: f64 = 0.15;
const GUARD_STEPS: [f64; 7] = [1.0, 0.75, 0.55, 0.35, 0.2, 0.12, 0.06];
pub const LOCAL_GUARD_TARGET: f64 = 0.93;
const GUARD_BLOCK_SIZE: usize = 128;
const GUARD_BLOCK_COUNT: usize = 12;
const GUARD_SEPARATION: usize = 384;
const MIN_BLOCK_EDGES: usize = 64;

pub const UNREADABLE: &str = "The noise could not be read, so nothing was changed.";
pub const REFUSED: &str = "Fine detail would have been lost at every strength, so nothing was changed.";
pub const REDUCED: &str = "Strength was reduced to keep fine detail.";

#[derive(Debug, Clone, Copy)]
struct Rect { x: usize, y: usize, w: usize, h: usize }

/// Linear pixels of a region, clamped at the picture's edge (`readRegion`).
fn read_region(data: &[u16], width: usize, height: usize, x0: i64, y0: i64, w: usize, h: usize) -> Vec<f32> {
    let table = srgb::linear_table();
    let mut out = vec![0f32; w * h * 3];
    for y in 0..h {
        let sy = (y0 + y as i64).clamp(0, height as i64 - 1) as usize;
        for x in 0..w {
            let sx = (x0 + x as i64).clamp(0, width as i64 - 1) as usize;
            let i = (sy * width + sx) * 3;
            let o = (y * w + x) * 3;
            out[o] = table[data[i] as usize];
            out[o + 1] = table[data[i + 1] as usize];
            out[o + 2] = table[data[i + 2] as usize];
        }
    }
    out
}

fn sample_blocks(width: usize, height: usize) -> Vec<Rect> {
    if width * height <= TILE * TILE {
        return vec![Rect { x: 0, y: 0, w: width, h: height }];
    }
    let mut out = Vec::new();
    for j in 0..3 {
        for i in 0..3 {
            let x = ((width as f64 - 256.0) * (i as f64 + 0.5) / 3.0).floor() as usize;
            let y = ((height as f64 - 256.0) * (j as f64 + 0.5) / 3.0).floor() as usize;
            out.push(Rect { x, y, w: 256, h: 256 });
        }
    }
    out
}

fn read_sigmas(data: &[u16], width: usize, height: usize, model: &NoiseModel) -> PlaneSigmas {
    let reads = par::map(&sample_blocks(width, height), |b| {
        own::plane_sigmas_of(&read_region(data, width, height, b.x as i64, b.y as i64, b.w, b.h), b.w, b.h, model)
    });
    let med = |f: fn(&PlaneSigmas) -> f64| { let mut v: Vec<f64> = reads.iter().map(f).collect(); js::median(&mut v) };
    PlaneSigmas { y: med(|r| r.y), u: med(|r| r.u), v: med(|r| r.v), g: med(|r| r.g) }
}

/// `detailKeptLinear`: (ratio, worst block).
fn detail_kept_linear(before: &[f32], after: &[f32], width: usize, height: usize, model: &NoiseModel) -> (f64, f64) {
    let a: Vec<f32> = before.iter().map(|&v| own::gat(v as f64, model) as f32).collect();
    let c: Vec<f32> = after.iter().map(|&v| own::gat(v as f64, model) as f32).collect();
    let floor = 4.5 * own::plane_sigma(&a, width, height);
    let block = 32;
    let (mut baseline, mut kept, mut worst) = (0.0f64, 0.0f64, 1.0f64);
    let mut by = 0;
    while by < height {
        let mut bx = 0;
        while bx < width {
            let (mut old, mut keep, mut edges) = (0.0f64, 0.0f64, 0usize);
            for y in by..height.min(by + block) {
                for x in bx..width.min(bx + block) {
                    let p = y * width + x;
                    for d in [1usize, 3] {
                        for q in [if x + d < width { Some(p + d) } else { None }, if y + d < height { Some(p + d * width) } else { None }] {
                            let Some(q) = q else { continue };
                            let step = (a[p] as f64 - a[q] as f64).abs();
                            if step < floor {
                                continue;
                            }
                            old += step;
                            keep += js::min(step, (c[p] as f64 - c[q] as f64).abs());
                            edges += 1;
                        }
                    }
                }
            }
            bx += block;
            if edges < MIN_BLOCK_EDGES {
                continue;
            }
            baseline += old;
            kept += keep;
            worst = js::min(worst, keep / old);
        }
        by += block;
    }
    (if baseline != 0.0 { kept / baseline } else { 1.0 }, worst)
}

fn guard_blocks(data: &[u16], width: usize, height: usize) -> Vec<Rect> {
    if width * height <= TILE * TILE {
        return vec![Rect { x: 0, y: 0, w: width, h: height }];
    }
    let s = GUARD_BLOCK_SIZE;
    let (nx, ny) = (width / s, height / s);
    let green = |x: usize, y: usize| srgb::decode(data[(y * width + x) * 3 + 1]) as f64;
    let cells: Vec<(usize, usize)> = (0..ny).flat_map(|j| (0..nx).map(move |i| (i, j))).collect();
    let mut cands: Vec<(Rect, f64)> = par::map(&cells, |&(i, j)| {
        let (x0, y0) = (i * s, j * s);
        let mut score = 0.0;
        let mut y = 0;
        while y < s {
            let mut x = 0;
            while x < s - 1 {
                score += (green(x0 + x, y0 + y) - green(x0 + x + 1, y0 + y)).abs();
                x += 2;
            }
            y += 2;
        }
        (Rect { x: x0, y: y0, w: s, h: s }, score)
    });
    cands.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let mut picked: Vec<Rect> = Vec::new();
    for (c, _) in cands {
        if picked.len() >= GUARD_BLOCK_COUNT {
            break;
        }
        if picked.iter().all(|p| (p.x as i64 - c.x as i64).abs().max((p.y as i64 - c.y as i64).abs()) >= GUARD_SEPARATION as i64) {
            picked.push(c);
        }
    }
    picked
}

/// What one tile gets at a strength factor (`tileOptionsFor`, guard on, no zones: the stage's own denoise).
fn tile_options(strength: f64, factor: f64) -> TileOptions {
    TileOptions { strength: strength * factor, chroma_share: None, zones: None, detail_restore: None, search: Search::Full, local_guard: Some(LOCAL_GUARD_TARGET) }
}

const HALO: usize = own::TILE_HALO_LOCAL;

fn guard_factor(data: &[u16], width: usize, height: usize, model: &NoiseModel, sigmas: &PlaneSigmas, strength: f64) -> f64 {
    let blocks = guard_blocks(data, width, height);
    // The local protection does the fine work, so the global limit is a safety net (the guard is always on here).
    let (min_detail, min_worst) = (SAFETY_MIN_DETAIL, SAFETY_MIN_WORST_BLOCK);
    for factor in GUARD_STEPS {
        let options = tile_options(strength, factor);
        let ok = par::all(&blocks, |b| {
            let x0 = b.x.saturating_sub(HALO);
            let y0 = b.y.saturating_sub(HALO);
            let x1 = width.min(b.x + b.w + HALO);
            let y1 = height.min(b.y + b.h + HALO);
            let (bw, bh) = (x1 - x0, y1 - y0);
            let lin = read_region(data, width, height, x0 as i64, y0 as i64, bw, bh);
            let out = own::denoise_linear(&lin, bw, bh, model, &options, Some(sigmas));
            let mut before = vec![0f32; b.w * b.h];
            let mut after = vec![0f32; b.w * b.h];
            for y in 0..b.h {
                for x in 0..b.w {
                    let i = ((b.y - y0 + y) * bw + b.x - x0 + x) * 3 + 1;
                    before[y * b.w + x] = lin[i];
                    after[y * b.w + x] = out[i];
                }
            }
            let (ratio, worst) = detail_kept_linear(&before, &after, b.w, b.h, model);
            ratio >= min_detail && worst >= min_worst
        });
        if ok {
            return factor;
        }
    }
    0.0
}

#[derive(Debug, Clone, Copy)]
pub struct TileJob { pub tx: usize, pub ty: usize, pub w: usize, pub h: usize, pub hx0: usize, pub hy0: usize, pub bw: usize, pub bh: usize }

pub fn tile_jobs(width: usize, height: usize, halo: usize) -> Vec<TileJob> {
    let mut jobs = Vec::new();
    let mut ty = 0;
    while ty < height {
        let mut tx = 0;
        while tx < width {
            let w = TILE.min(width - tx);
            let h = TILE.min(height - ty);
            let hx0 = if tx > 0 { halo } else { 0 };
            let hy0 = if ty > 0 { halo } else { 0 };
            let hx1 = if tx + w < width { halo } else { 0 };
            let hy1 = if ty + h < height { halo } else { 0 };
            jobs.push(TileJob { tx, ty, w, h, hx0, hy0, bw: w + hx0 + hx1, bh: h + hy0 + hy1 });
            tx += TILE;
        }
        ty += TILE;
    }
    jobs
}

/// The shared reading for a picture: the noise model, its noise levels and the guard's strength factor.
#[derive(Debug, Clone, Copy)]
pub struct Setup { pub model: NoiseModel, pub sigmas: PlaneSigmas, pub factor: f64 }

/// What the own denoise did, in the TypeScript's words.
#[derive(Debug, Clone, Default)]
pub struct OwnReport { pub model: Option<NoiseModel>, pub strength: f64, pub note: Option<&'static str> }

fn validate(width: usize, height: usize, len: usize, strength: f64) -> Result<(), String> {
    if width < 16 || height < 16 || width * height > MAX_PIXELS || len != width * height * 3 {
        return Err("Invalid denoise input.".into());
    }
    if !strength.is_finite() || !(0.0..=1.0).contains(&strength) {
        return Err("Strength must be 0 to 1.".into());
    }
    Ok(())
}

/// Reads the picture once: Err for invalid input, Ok(Err(report)) when nothing is to be changed.
pub fn setup(data: &[u16], width: usize, height: usize, strength: f64) -> Result<Result<Setup, OwnReport>, String> {
    validate(width, height, data.len(), strength)?;
    if strength == 0.0 {
        return Ok(Err(OwnReport::default()));
    }
    let Some(model) = own::estimate_noise_model(data, width, height) else {
        return Ok(Err(OwnReport { model: None, strength: 0.0, note: Some(UNREADABLE) }));
    };
    let sigmas = read_sigmas(data, width, height, &model);
    let factor = guard_factor(data, width, height, &model, &sigmas, strength);
    if factor == 0.0 {
        return Ok(Err(OwnReport { model: Some(model), strength: 0.0, note: Some(REFUSED) }));
    }
    Ok(Ok(Setup { model, sigmas, factor }))
}

/// One tile: the denoised interior, encoded to 16-bit sRGB (`runTileTask`).
pub fn run_tile(data: &[u16], width: usize, height: usize, job: &TileJob, setup: &Setup, strength: f64) -> Vec<u16> {
    let lin = read_region(data, width, height, job.tx as i64 - job.hx0 as i64, job.ty as i64 - job.hy0 as i64, job.bw, job.bh);
    let out = own::denoise_linear(&lin, job.bw, job.bh, &setup.model, &tile_options(strength, setup.factor), Some(&setup.sigmas));
    let mut res = vec![0u16; job.w * job.h * 3];
    for r in 0..job.h {
        for c in 0..job.w * 3 {
            res[r * job.w * 3 + c] = srgb::encode(out[((job.hy0 + r) * job.bw + job.hx0) * 3 + c] as f64);
        }
    }
    res
}

/// Runs the tiles whose interior meets `only` (all of them when None) and writes them into `out`.
pub fn run_tiles(data: &[u16], out: &mut [u16], width: usize, height: usize, setup: &Setup, strength: f64, only: Option<(usize, usize, usize, usize)>) {
    let jobs: Vec<TileJob> = tile_jobs(width, height, HALO)
        .into_iter()
        .filter(|j| only.is_none_or(|(x, y, w, h)| j.tx < x + w && x < j.tx + j.w && j.ty < y + h && y < j.ty + j.h))
        .collect();
    // One band of tiles (512 rows) per task, the tiles in a band spread too; bands own disjoint rows of `out`.
    let band_len = TILE * width * 3;
    par::rows(out, band_len, |band, rows| {
        let mine: Vec<TileJob> = jobs.iter().filter(|j| j.ty / TILE == band).cloned().collect();
        if mine.is_empty() {
            return;
        }
        let results = par::map(&mine, |j| run_tile(data, width, height, j, setup, strength));
        for (j, res) in mine.iter().zip(results) {
            for y in 0..j.h {
                let o = ((j.ty - band * TILE + y) * width + j.tx) * 3;
                rows[o..o + j.w * 3].copy_from_slice(&res[y * j.w * 3..(y + 1) * j.w * 3]);
            }
        }
    });
}

/// `ownDenoiseRgb16(image, { strength, guard: true })`: a new picture; the input is only read.
pub fn own_denoise_rgb16(data: &[u16], width: usize, height: usize, strength: f64) -> Result<(Vec<u16>, OwnReport), String> {
    let mut out = data.to_vec();
    let setup = match setup(data, width, height, strength)? {
        Ok(s) => s,
        Err(report) => return Ok((out, report)),
    };
    run_tiles(data, &mut out, width, height, &setup, strength, None);
    Ok((out, report_for(&setup, strength)))
}

pub fn report_for(setup: &Setup, strength: f64) -> OwnReport {
    OwnReport { model: Some(setup.model), strength: strength * setup.factor, note: if setup.factor < 1.0 { Some(REDUCED) } else { None } }
}

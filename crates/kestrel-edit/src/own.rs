//! InFlight's own camera-aware denoise engine on linear light (`src/core/ownDenoise.ts`): noise model, variance
//! stabilisation, patch-based non-local means on luminance and colour, detail restore and the local guard.
//! A line-for-line port: f64 arithmetic, f32 where the TypeScript stores into a `Float32Array`.
use crate::{js, noise::strength_at, srgb};
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NoiseModel { pub a: f64, pub b: f64 }

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PlaneSigmas { pub y: f64, pub u: f64, pub v: f64, pub g: f64 }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Search { Full, Fast, Dense }

#[derive(Debug, Clone, Copy)]
pub struct TileOptions {
    pub strength: f64,
    pub chroma_share: Option<f64>,
    pub zones: Option<[f64; 5]>,
    pub detail_restore: Option<f64>,
    pub search: Search,
    pub local_guard: Option<f64>,
}

pub const TILE_HALO: usize = 10;
pub const TILE_HALO_LOCAL: usize = 32;
pub const GUARD_BLOCK: usize = 16;
const LAG: usize = 3;
const NOISE_READ_PIXELS: f64 = 6_000_000.0;

fn sq3() -> f64 { 3f64.sqrt() }
fn sq6() -> f64 { 6f64.sqrt() }
const SQ2: f64 = std::f64::consts::SQRT_2;

#[inline]
pub fn gat(v: f64, m: &NoiseModel) -> f64 { 2.0 * js::max(0.0, v / m.a + 0.375 + m.b / (m.a * m.a)).sqrt() }

#[inline]
fn gat_inverse(d: f64, m: &NoiseModel) -> f64 {
    let d = js::max(d, 1e-3);
    let s15 = 1.5f64.sqrt();
    let z = d * d / 4.0 + 0.25 * s15 / d - 1.375 / (d * d) + 0.625 * s15 / (d * d * d) - 0.125 - m.b / (m.a * m.a);
    js::max(0.0, m.a * z)
}

const QUIETEST_READS: [(f64, f64); 7] = [(0.0, 0.5), (0.05, 0.55), (0.1, 0.594), (0.2, 0.671), (0.3, 0.73), (0.5, 0.82), (1.0, 1.014)];
fn quietest_reads_low(share: f64) -> f64 {
    let s = js::min(1.0, js::max(0.0, share));
    for i in 1..QUIETEST_READS.len() {
        if s <= QUIETEST_READS[i].0 {
            let (x0, y0) = QUIETEST_READS[i - 1];
            let (x1, y1) = QUIETEST_READS[i];
            return y0 + (y1 - y0) * (s - x0) / (x1 - x0);
        }
    }
    1.0
}

fn fit_line(pts: &[(f64, f64)]) -> NoiseModel {
    let (mut sw, mut sx, mut sy, mut sxx, mut sxy) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for &(x, y) in pts {
        let w = 1.0 / (x + 0.02);
        sw += w;
        sx += w * x;
        sy += w * y;
        sxx += w * x * x;
        sxy += w * x * y;
    }
    let den = sw * sxx - sx * sx;
    let mut a = if den > 0.0 { (sw * sxy - sx * sy) / den } else { 0.0 };
    let mut b = if den > 0.0 { (sy - a * sx) / sw } else { 0.0 };
    if b < 0.0 {
        b = 0.0;
        a = sxy / sxx;
    }
    if !(a > 0.0) {
        a = 1e-6;
        b = js::max(0.0, sy / sw);
    }
    NoiseModel { a, b }
}

/// `estimateNoiseModelFrom` on a 16-bit RGB picture: the green channel in linear light, 0 and 65535 count as clipped.
pub fn estimate_noise_model(data: &[u16], width: usize, height: usize) -> Option<NoiseModel> {
    const B: usize = 8;
    const BINS: usize = 10;
    let lo = 0.004;
    let span = libm::log2(1.0 / lo);
    let mut bins: Vec<Vec<(f64, f64)>> = vec![Vec::new(); BINS];
    let mut d: Vec<f64> = Vec::with_capacity(80);
    let mut tile = [0f32; B * B];
    let skip = js::max(1.0, ((width * height) as f64 / NOISE_READ_PIXELS).sqrt().ceil()) as usize;
    let mut by = 0;
    while by + B <= height {
        let mut bx = 0;
        while bx + B <= width {
            let (mut sum, mut clips) = (0.0f64, 0usize);
            d.clear();
            for y in 0..B {
                for x in 0..B {
                    let v = data[((by + y) * width + bx + x) * 3 + 1];
                    if v == 0 || v == 65535 {
                        clips += 1;
                    }
                    let lin = srgb::decode(v);
                    tile[y * B + x] = lin;
                    sum += lin as f64;
                }
            }
            for y in 0..B {
                for x in 0..B {
                    if x + LAG < B {
                        d.push(tile[y * B + x] as f64 - tile[y * B + x + LAG] as f64);
                    }
                    if y + LAG < B {
                        d.push(tile[y * B + x] as f64 - tile[(y + LAG) * B + x] as f64);
                    }
                }
            }
            bx += B * skip;
            if clips > B * B / 8 {
                continue;
            }
            let m = sum / (B * B) as f64;
            if m < lo {
                continue;
            }
            let mut dd = d.clone();
            let centre = js::median(&mut dd);
            let mut dev: Vec<f64> = d.iter().map(|v| (v - centre).abs()).collect();
            let mad = js::median(&mut dev);
            if mad == 0.0 {
                continue;
            }
            let sd = 1.4826 * mad / SQ2;
            let bin = ((libm::log2(m / lo) / span * BINS as f64).floor() as usize).min(BINS - 1);
            bins[bin].push((m, sd * sd));
        }
        by += B * skip;
    }
    let mut pts: Vec<(f64, f64)> = Vec::new();
    for bin in bins.iter_mut() {
        if bin.len() < 6 {
            continue;
        }
        bin.sort_by(|p, q| p.1.partial_cmp(&q.1).unwrap_or(std::cmp::Ordering::Equal));
        let n = 3usize.max((bin.len() as f64 * 0.2).floor() as usize);
        let quiet = &bin[..n];
        let mean = quiet.iter().fold(0.0, |s, p| s + p.0) / quiet.len() as f64;
        let mut vars: Vec<f64> = quiet.iter().map(|p| p.1).collect();
        pts.push((mean, js::median(&mut vars) / quietest_reads_low(quiet.len() as f64 / bin.len() as f64)));
    }
    if pts.len() < 3 {
        return None;
    }
    let mut used = pts;
    let (mut a, mut b) = (0.0, 0.0);
    for _ in 0..6 {
        let m = fit_line(&used);
        a = m.a;
        b = m.b;
        let kept: Vec<(f64, f64)> = used.iter().cloned().filter(|p| p.1 <= 1.3 * (a * p.0 + b) + 1e-9).collect();
        if kept.len() == used.len() || kept.len() < 3 {
            break;
        }
        used = kept;
    }
    Some(NoiseModel { a: js::max(a, 1e-6), b })
}

/// Robust noise sd of a plane (`planeSigma`).
pub fn plane_sigma(p: &[f32], w: usize, h: usize) -> f64 {
    let mut reads: Vec<f64> = Vec::new();
    let mut d: Vec<f64> = Vec::with_capacity(80);
    let mut by = 0;
    while by + 8 <= h {
        let mut bx = 0;
        while bx + 8 <= w {
            d.clear();
            for y in 0..8 {
                for x in 0..8 {
                    let i = (by + y) * w + bx + x;
                    if x + LAG < 8 {
                        d.push(p[i] as f64 - p[i + LAG] as f64);
                    }
                    if y + LAG < 8 {
                        d.push(p[i] as f64 - p[i + LAG * w] as f64);
                    }
                }
            }
            let mut dd = d.clone();
            let c = js::median(&mut dd);
            let mut dev: Vec<f64> = d.iter().map(|v| (v - c).abs()).collect();
            reads.push(1.4826 * js::median(&mut dev) / SQ2);
            bx += 8;
        }
        by += 8;
    }
    reads.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    js::max(1e-3, if reads.is_empty() { 1.0 } else { reads[reads.len() / 3] })
}

fn pad(p: &[f32], w: usize, h: usize, n: usize) -> Vec<f32> {
    let ww = w + 2 * n;
    let mut out = vec![0f32; ww * (h + 2 * n)];
    for y in 0..h + 2 * n {
        let sy = (y as i64 - n as i64).clamp(0, h as i64 - 1) as usize;
        for x in 0..ww {
            out[y * ww + x] = p[sy * w + (x as i64 - n as i64).clamp(0, w as i64 - 1) as usize];
        }
    }
    out
}

const EXP_STEP: f64 = 64.0;
const EXP_MAX: usize = 40;
fn exp_table() -> &'static [f32] {
    static T: OnceLock<Vec<f32>> = OnceLock::new();
    T.get_or_init(|| (0..EXP_MAX * 64 + 2).map(|i| libm::exp(-(i as f64) / EXP_STEP) as f32).collect())
}

/// Patch-based weighted average over a square search window (`nonLocal`).
fn non_local(guides: &[(&[f32], f64)], apply: &[&[f32]], w: usize, h: usize, r: i64, tau: &[f32], sparse_from: i64) -> Vec<Vec<f32>> {
    let n = (r + 1) as usize;
    let ww_pad = w + 2 * n;
    let gp: Vec<Vec<f32>> = guides.iter().map(|g| pad(g.0, w, h, n)).collect();
    let ap: Vec<Vec<f32>> = apply.iter().map(|a| pad(a, w, h, n)).collect();
    let g_count = guides.len() as f64;
    let inv: Vec<f64> = guides.iter().map(|g| 1.0 / (g.1 * g.1 * g_count)).collect();
    let (ww, hh) = (w + 2, h + 2);
    let mut ring = vec![0f32; 3 * w];
    let mut drow = vec![0f32; ww];
    let mut num: Vec<Vec<f32>> = apply.iter().map(|a| a.to_vec()).collect();
    let mut den = vec![1f32; w * h];
    let mut inv_tau = vec![0f32; w * h];
    let mut cut = vec![0f32; w * h];
    for p in 0..w * h {
        inv_tau[p] = (1.0 / tau[p] as f64) as f32;
        cut[p] = (24.0 * tau[p] as f64 + 0.5) as f32;
    }
    let table = exp_table();
    let wp = ww_pad as i64;
    for dy in -r..=r {
        for dx in -r..=r {
            if dx == 0 && dy == 0 {
                continue;
            }
            if dx.abs().max(dy.abs()) >= sparse_from && ((dx + dy) & 1) != 0 {
                continue;
            }
            let shift = dy * wp + dx;
            for y in 0..hh {
                let row = ((y + n - 1) * ww_pad + n - 1) as i64;
                let o = (row + shift) as usize;
                let row = row as usize;
                {
                    let p0 = &gp[0];
                    let k0 = inv[0];
                    let (a, b) = (&p0[row..row + ww], &p0[o..o + ww]);
                    for x in 0..ww {
                        let df = a[x] as f64 - b[x] as f64;
                        drow[x] = (df * df * k0) as f32;
                    }
                }
                for g in 1..gp.len() {
                    let (a, b) = (&gp[g][row..row + ww], &gp[g][o..o + ww]);
                    let k = inv[g];
                    for x in 0..ww {
                        let df = a[x] as f64 - b[x] as f64;
                        drow[x] = (drow[x] as f64 + df * df * k) as f32;
                    }
                }
                let slot = y % 3;
                {
                    let hs = &mut ring[slot * w..slot * w + w];
                    for x in 0..w {
                        hs[x] = (drow[x] as f64 + drow[x + 1] as f64 + drow[x + 2] as f64) as f32;
                    }
                }
                if y < 2 {
                    continue;
                }
                let yy = y - 2;
                let (sa, sb, sc) = ((yy % 3) * w, ((yy + 1) % 3) * w, ((yy + 2) % 3) * w);
                let at = (((yy + n) * ww_pad + n) as i64 + shift) as usize;
                let p0 = yy * w;
                for x in 0..w {
                    let excess = (ring[sa + x] as f64 + ring[sb + x] as f64 + ring[sc + x] as f64) / 9.0 - 2.0;
                    let p = p0 + x;
                    if excess > cut[p] as f64 {
                        continue;
                    }
                    let mut wgt = 1.0;
                    if excess > 0.0 {
                        let t = excess * inv_tau[p] as f64 * EXP_STEP;
                        let i = t as i32 as usize;
                        let f = t - i as f64;
                        wgt = table[i] as f64 * (1.0 - f) + table[i + 1] as f64 * f;
                    }
                    den[p] = (den[p] as f64 + wgt) as f32;
                    for (a, plane) in num.iter_mut().enumerate() {
                        plane[p] = (plane[p] as f64 + wgt * ap[a][at + x] as f64) as f32;
                    }
                }
            }
        }
    }
    for plane in num.iter_mut() {
        for p in 0..plane.len() {
            plane[p] = (plane[p] as f64 / den[p] as f64) as f32;
        }
    }
    num
}

/// Stabilised, orthonormal planes of a linear RGB block: luminance and two colour axes.
fn stabilised_planes(lin: &[f32], n: usize, model: &NoiseModel) -> (Vec<f32>, Vec<f32>, Vec<f32>) {
    let (s3, s6) = (sq3(), sq6());
    let (mut y, mut u, mut v) = (vec![0f32; n], vec![0f32; n], vec![0f32; n]);
    for p in 0..n {
        let r = gat(lin[p * 3] as f64, model);
        let g = gat(lin[p * 3 + 1] as f64, model);
        let b = gat(lin[p * 3 + 2] as f64, model);
        y[p] = ((r + g + b) / s3) as f32;
        u[p] = ((r - b) / SQ2) as f32;
        v[p] = ((r + b - 2.0 * g) / s6) as f32;
    }
    (y, u, v)
}

fn green_of(y: &[f32], v: &[f32]) -> Vec<f32> {
    let (s3, s6) = (sq3(), sq6());
    y.iter().zip(v).map(|(&y, &v)| (y as f64 / s3 - v as f64 * s6 / 3.0) as f32).collect()
}

/// `planeSigmasOf`.
pub fn plane_sigmas_of(lin: &[f32], width: usize, height: usize, model: &NoiseModel) -> PlaneSigmas {
    let (y, u, v) = stabilised_planes(lin, width * height, model);
    let g = green_of(&y, &v);
    PlaneSigmas { y: plane_sigma(&y, width, height), u: plane_sigma(&u, width, height), v: plane_sigma(&v, width, height), g: plane_sigma(&g, width, height) }
}

fn smoothstep(t: f64) -> f64 {
    let c = js::min(1.0, js::max(0.0, t));
    c * c * (3.0 - 2.0 * c)
}

/// `denoiseLinear`: three floats per pixel (linear, 0 to 1) in, the same out.
pub fn denoise_linear(lin: &[f32], width: usize, height: usize, model: &NoiseModel, options: &TileOptions, sigmas: Option<&PlaneSigmas>) -> Vec<f32> {
    let n = width * height;
    let s = options.strength;
    let fast = options.search == Search::Fast;
    let dense = options.search == Search::Dense;
    let zones = options.zones.filter(|z| z.iter().any(|v| *v > 0.0));
    let (y_p, u_p, v_p) = stabilised_planes(lin, n, model);
    let sig = match sigmas {
        Some(s) => *s,
        None => {
            let g = green_of(&y_p, &v_p);
            PlaneSigmas { y: plane_sigma(&y_p, width, height), u: plane_sigma(&u_p, width, height), v: plane_sigma(&v_p, width, height), g: plane_sigma(&g, width, height) }
        }
    };
    let share = options.chroma_share.unwrap_or(1.4);
    let mut local = vec![0f32; n];
    let mut local_chroma = vec![0f32; n];
    for p in 0..n {
        let sp = match &zones {
            Some(z) => {
                let bright = (srgb::encode8(0.2126 * lin[p * 3] as f64 + 0.7152 * lin[p * 3 + 1] as f64 + 0.0722 * lin[p * 3 + 2] as f64) / 255.0) as f32;
                strength_at(s * 2.0, z, bright as f64) / 2.0
            }
            None => s,
        };
        local[p] = (0.12 + 2.2 * sp * sp + 1.2 * sp) as f32;
        local_chroma[p] = (0.05 + 6.0 * js::pow(js::min(1.0, sp * share), 1.5)) as f32;
    }
    let sparse = if dense { 99 } else { 3 };
    let mut yd = non_local(&[(&y_p, sig.y)], &[&y_p], width, height, if fast { 2 } else { 3 }, &local, sparse).pop().unwrap();
    let restore = options.detail_restore.unwrap_or(1.0);
    if restore > 0.0 {
        for p in 0..n {
            let residual = y_p[p] as f64 - yd[p] as f64;
            yd[p] = (yd[p] as f64 + residual * restore * smoothstep((residual.abs() / sig.y - 2.2) / 2.0)) as f32;
        }
    }
    let mut uv = non_local(&[(&yd, sig.y), (&u_p, sig.u), (&v_p, sig.v)], &[&u_p, &v_p], width, height, if fast { 3 } else { 4 }, &local_chroma, sparse);
    let mut v2 = uv.pop().unwrap();
    let mut u2 = uv.pop().unwrap();
    if let Some(target) = options.local_guard {
        let before = green_of(&y_p, &v_p);
        let after = green_of(&yd, &v2);
        protect_detail(&before, &after, &mut [(&y_p, &mut yd), (&u_p, &mut u2), (&v_p, &mut v2)], width, height, sig.g, target);
    }
    let (s3, s6) = (sq3(), sq6());
    let mut out = vec![0f32; lin.len()];
    for p in 0..n {
        let (y, u, v) = (yd[p] as f64, u2[p] as f64, v2[p] as f64);
        out[p * 3] = gat_inverse(y / s3 + u / SQ2 + v / s6, model) as f32;
        out[p * 3 + 1] = gat_inverse(y / s3 - 2.0 * v / s6, model) as f32;
        out[p * 3 + 2] = gat_inverse(y / s3 - u / SQ2 + v / s6, model) as f32;
    }
    out
}

/// `protectDetail`: per 16 px block, blend back towards the original where too much structure was lost.
fn protect_detail(y: &[f32], yd: &[f32], blend: &mut [(&Vec<f32>, &mut Vec<f32>)], w: usize, h: usize, sigma: f64, target: f64) {
    let b = GUARD_BLOCK;
    let floor = 4.5 * sigma;
    let (nbx, nby) = (w.div_ceil(b), h.div_ceil(b));
    let mut alpha = vec![1f32; nbx * nby];
    for by in 0..nby {
        for bx in 0..nbx {
            let (x1, y1) = (w.min((bx + 1) * b), h.min((by + 1) * b));
            let (mut old, mut keep, mut edges) = (0.0f64, 0.0f64, 0usize);
            for yy in by * b..y1 {
                for xx in bx * b..x1 {
                    let p = yy * w + xx;
                    let mut d = 1;
                    while d <= 3 {
                        if xx + d < x1 {
                            let step = (y[p] as f64 - y[p + d] as f64).abs();
                            if step >= floor {
                                old += step;
                                keep += js::min(step, (yd[p] as f64 - yd[p + d] as f64).abs());
                                edges += 1;
                            }
                        }
                        if yy + d < y1 {
                            let step = (y[p] as f64 - y[p + d * w] as f64).abs();
                            if step >= floor {
                                old += step;
                                keep += js::min(step, (yd[p] as f64 - yd[p + d * w] as f64).abs());
                                edges += 1;
                            }
                        }
                        d += 2;
                    }
                }
            }
            if edges < 10 || old == 0.0 {
                continue;
            }
            let r = keep / old;
            if r < target {
                alpha[by * nbx + bx] = js::max(0.0, js::min(1.0, (1.0 - target) / (1.0 - r))) as f32;
            }
        }
    }
    let at = |bx: i64, by: i64| alpha[by.clamp(0, nby as i64 - 1) as usize * nbx + bx.clamp(0, nbx as i64 - 1) as usize] as f64;
    let bf = b as f64;
    for yy in 0..h {
        let fy = (yy as f64 + 0.5) / bf - 0.5;
        let by = fy.floor();
        let ty = fy - by;
        let by = by as i64;
        for xx in 0..w {
            let fx = (xx as f64 + 0.5) / bf - 0.5;
            let bx = fx.floor();
            let tx = fx - bx;
            let bx = bx as i64;
            let a = (at(bx, by) * (1.0 - tx) + at(bx + 1, by) * tx) * (1.0 - ty) + (at(bx, by + 1) * (1.0 - tx) + at(bx + 1, by + 1) * tx) * ty;
            if a < 1.0 {
                let p = yy * w + xx;
                for (before, after) in blend.iter_mut() {
                    after[p] = (before[p] as f64 + (after[p] as f64 - before[p] as f64) * a) as f32;
                }
            }
        }
    }
}

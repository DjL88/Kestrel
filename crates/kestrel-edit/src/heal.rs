//! Spot healing and cloning (`src/core/heal.ts`), on the whole framed picture. Spots run in order, each on the picture
//! the earlier ones left, so they stay on one thread; each spot is small.
use crate::{js, recipe::{HealSpot, Spot}};
use std::f64::consts::PI;

const ANGLES: usize = 32;
const DEFAULT_HEAL_FEATHER: f64 = 0.5;
const MAX: f64 = 65535.0;

struct Placement { cx: f64, cy: f64, dx: i64, dy: i64, radius: f64 }

fn place(spot: &Spot, width: usize, height: usize, image_edge: f64) -> Placement {
    let (fw, fh) = (width as f64, height as f64);
    Placement {
        cx: spot.x * fw,
        cy: spot.y * fh,
        dx: js::round((spot.sx - spot.x) * fw) as i64,
        dy: js::round((spot.sy - spot.y) * fh) as i64,
        radius: js::max(0.75, spot.r * image_edge),
    }
}

fn sample_box(px: &[u16], width: usize, height: usize, x: f64, y: f64, half: i64, out: &mut [f64; 3]) -> bool {
    let (w1, h1) = (width as i64 - 1, height as i64 - 1);
    let (rx, ry) = (js::round(x) as i64, js::round(y) as i64);
    let (x0, x1) = ((rx - half).max(0), (rx + half).min(w1));
    let (y0, y1) = ((ry - half).max(0), (ry + half).min(h1));
    if x0 > x1 || y0 > y1 {
        return false;
    }
    *out = [0.0; 3];
    let mut count = 0.0;
    for row in y0..=y1 {
        for col in x0..=x1 {
            let i = (row as usize * width + col as usize) * 3;
            for c in 0..3 {
                out[c] += px[i + c] as f64;
            }
            count += 1.0;
        }
    }
    for v in out.iter_mut() {
        *v /= count;
    }
    true
}

fn edge_shift(px: &[u16], width: usize, height: usize, at: &Placement) -> ([f64; ANGLES * 3], [f64; 3]) {
    let mut ring = [0f64; ANGLES * 3];
    let mut known = [false; ANGLES];
    let mut mean = [0f64; 3];
    let (mut target, mut source) = ([0f64; 3], [0f64; 3]);
    let reach = at.radius + js::max(1.0, at.radius * 0.12);
    let half = js::max(1.0, js::round(at.radius * 0.1)) as i64;
    let (w1, h1) = ((width - 1) as f64, (height - 1) as f64);
    let (adx, ady) = (at.dx as f64, at.dy as f64);
    let mut count = 0.0;
    for a in 0..ANGLES {
        let angle = (a as f64 / ANGLES as f64) * PI * 2.0;
        let x = at.cx + libm::cos(angle) * reach;
        let y = at.cy + libm::sin(angle) * reach;
        if x < 0.0 || y < 0.0 || x > w1 || y > h1 || x + adx < 0.0 || y + ady < 0.0 || x + adx > w1 || y + ady > h1 {
            continue;
        }
        if !sample_box(px, width, height, x, y, half, &mut target) || !sample_box(px, width, height, x + adx, y + ady, half, &mut source) {
            continue;
        }
        for c in 0..3 {
            ring[a * 3 + c] = target[c] - source[c];
            mean[c] += ring[a * 3 + c];
        }
        known[a] = true;
        count += 1.0;
    }
    if count > 0.0 {
        for m in mean.iter_mut() {
            *m /= count;
        }
    }
    for a in 0..ANGLES {
        if !known[a] {
            for c in 0..3 {
                ring[a * 3 + c] = mean[c];
            }
        }
    }
    let mut smooth = [0f64; ANGLES * 3];
    for a in 0..ANGLES {
        let (before, after) = ((a + ANGLES - 1) % ANGLES, (a + 1) % ANGLES);
        for c in 0..3 {
            smooth[a * 3 + c] = (ring[before * 3 + c] + 2.0 * ring[a * 3 + c] + ring[after * 3 + c]) / 4.0;
        }
    }
    (smooth, mean)
}

fn smoothstep(x: f64) -> f64 {
    let t = js::min(1.0, js::max(0.0, x));
    t * t * (3.0 - 2.0 * t)
}

fn heal_one(px: &mut [u16], width: usize, height: usize, spot: &Spot, at: &Placement) {
    let Placement { cx, cy, dx, dy, radius } = *at;
    if dx == 0 && dy == 0 {
        return;
    }
    let x0 = js::max(0.0, (cx - radius).floor()) as i64;
    let x1 = js::min((width - 1) as f64, (cx + radius).ceil()) as i64;
    let y0 = js::max(0.0, (cy - radius).floor()) as i64;
    let y1 = js::min((height - 1) as f64, (cy + radius).ceil()) as i64;
    if x0 > x1 || y0 > y1 {
        return;
    }
    let feather = spot.feather.unwrap_or(DEFAULT_HEAL_FEATHER);
    let inner = js::max(0.0, radius * (1.0 - 0.6 * feather) - if feather == 0.0 { 1.0 } else { 0.0 });
    let shift = if spot.heal { Some(edge_shift(px, width, height, at)) } else { None };
    let (bw, bh) = ((x1 - x0 + 1) as usize, (y1 - y0 + 1) as usize);
    let mut patch = vec![0f64; bw * bh * 3];
    let mut inside = vec![false; bw * bh];
    for row in y0..=y1 {
        let sy = row + dy;
        if sy < 0 || sy >= height as i64 {
            continue;
        }
        for col in x0..=x1 {
            let sx = col + dx;
            if sx < 0 || sx >= width as i64 {
                continue;
            }
            let cell = (row - y0) as usize * bw + (col - x0) as usize;
            let from = (sy as usize * width + sx as usize) * 3;
            for c in 0..3 {
                patch[cell * 3 + c] = px[from + c] as f64;
            }
            inside[cell] = true;
        }
    }
    for row in y0..=y1 {
        for col in x0..=x1 {
            let cell = (row - y0) as usize * bw + (col - x0) as usize;
            if !inside[cell] {
                continue;
            }
            let ox = col as f64 + 0.5 - cx;
            let oy = row as f64 + 0.5 - cy;
            let distance = js::hypot(ox, oy);
            if distance >= radius {
                continue;
            }
            let alpha = if distance <= inner { 1.0 } else { 1.0 - smoothstep((distance - inner) / js::max(1e-6, radius - inner)) };
            if alpha <= 0.0 {
                continue;
            }
            let to = (row as usize * width + col as usize) * 3;
            let (mut at_i, mut next_i, mut weight, mut blend) = (0usize, 0usize, 0.0, 0.0);
            if shift.is_some() {
                let position = ((libm::atan2(oy, ox) / (PI * 2.0) + 1.0) % 1.0) * ANGLES as f64;
                at_i = (position.floor() as usize) % ANGLES;
                next_i = (at_i + 1) % ANGLES;
                weight = position - position.floor();
                blend = js::min(1.0, distance / radius);
            }
            for c in 0..3 {
                let mut value = patch[cell * 3 + c];
                if let Some((ring, mean)) = &shift {
                    let rim = ring[at_i * 3 + c] * (1.0 - weight) + ring[next_i * 3 + c] * weight;
                    value += mean[c] + (rim - mean[c]) * blend;
                }
                let here = px[to + c] as f64;
                let mixed = here + (value - here) * alpha;
                px[to + c] = js::round(js::min(MAX, js::max(0.0, mixed))) as u16;
            }
        }
    }
}

/// Every visible, valid spot in order, in place. `image_edge` is the framed photo's long edge in these pixels.
pub fn apply_heal(px: &mut [u16], width: usize, height: usize, spots: Option<&[HealSpot]>, image_edge: f64) {
    let Some(spots) = spots else { return };
    if width == 0 || height == 0 {
        return;
    }
    for spot in spots {
        if let Some(spot) = spot.usable() {
            let at = place(&spot, width, height, image_edge);
            heal_one(px, width, height, &spot, &at);
        }
    }
}

import type { Box } from '../objectDetection';

/**
 * Synthetic composites with TRUE alpha, generated in code (no photos, no models). They exist to judge subject masks:
 * the current soft-oval fallback, the model-free refinement, and later the owner's own trained mask network.
 * Passing them proves nothing about real feathers or fur; that is only known once the owner runs a mask on their own
 * photos. Everything is deterministic from the seed.
 */

export interface SyntheticScene {
  name: string;
  /** What this scene stresses, in plain words. */
  stress: string;
  width: number;
  height: number;
  /** Interleaved RGBA, 8-bit, alpha 255: the composite a mask would be made from. */
  rgba: Uint8ClampedArray;
  /** Ground-truth subject alpha, 0 to 1, one value per pixel. */
  alpha: Float32Array;
  /** A coarse detector-style box around the subject, as fractions of the frame (padded, slightly off-centre). */
  box: Box;
}

export const SCENE_NAMES = ['feather-fringe', 'wing-tips', 'propeller', 'motion-blur', 'soft-edge', 'similar-colour', 'bright-sky-dark-subject'] as const;
export type SceneName = (typeof SCENE_NAMES)[number];

/** Small deterministic generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Prim =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; angle: number; weight: number }
  | { kind: 'capsule'; x0: number; y0: number; x1: number; y1: number; r0: number; r1: number; weight: number };

const SS = 4;

/** Rasterise primitives (pixel units) at SS× resolution and average down: anti-aliased, fractional alpha at fine edges. */
function rasterise(prims: Prim[], w: number, h: number): Float32Array {
  const W = w * SS, H = h * SS;
  const hi = new Float32Array(W * H);
  for (const p of prims) {
    let x0: number, x1: number, y0: number, y1: number;
    if (p.kind === 'ellipse') { const r = Math.max(p.rx, p.ry) + 1; x0 = p.cx - r; x1 = p.cx + r; y0 = p.cy - r; y1 = p.cy + r; }
    else { const r = Math.max(p.r0, p.r1) + 1; x0 = Math.min(p.x0, p.x1) - r; x1 = Math.max(p.x0, p.x1) + r; y0 = Math.min(p.y0, p.y1) - r; y1 = Math.max(p.y0, p.y1) + r; }
    const ix0 = Math.max(0, Math.floor(x0 * SS)), ix1 = Math.min(W - 1, Math.ceil(x1 * SS));
    const iy0 = Math.max(0, Math.floor(y0 * SS)), iy1 = Math.min(H - 1, Math.ceil(y1 * SS));
    const cos = p.kind === 'ellipse' ? Math.cos(p.angle) : 0, sin = p.kind === 'ellipse' ? Math.sin(p.angle) : 0;
    for (let y = iy0; y <= iy1; y += 1) for (let x = ix0; x <= ix1; x += 1) {
      const px = (x + 0.5) / SS, py = (y + 0.5) / SS;
      let inside = false;
      if (p.kind === 'ellipse') {
        const dx = px - p.cx, dy = py - p.cy;
        const u = (dx * cos + dy * sin) / p.rx, v = (-dx * sin + dy * cos) / p.ry;
        inside = u * u + v * v <= 1;
      } else {
        const vx = p.x1 - p.x0, vy = p.y1 - p.y0;
        const len2 = vx * vx + vy * vy || 1e-9;
        const t = Math.min(1, Math.max(0, ((px - p.x0) * vx + (py - p.y0) * vy) / len2));
        const d = Math.hypot(px - (p.x0 + vx * t), py - (p.y0 + vy * t));
        inside = d <= p.r0 + (p.r1 - p.r0) * t;
      }
      if (inside) { const i = y * W + x; if (p.weight > hi[i]) hi[i] = p.weight; }
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let s = 0;
    for (let sy = 0; sy < SS; sy += 1) for (let sx = 0; sx < SS; sx += 1) s += hi[(y * SS + sy) * W + x * SS + sx];
    out[y * w + x] = s / (SS * SS);
  }
  return out;
}

/** Horizontal box blur of the given length (motion blur), clamped at the borders. */
function motionBlur(a: Float32Array, w: number, h: number, length: number): Float32Array {
  const out = new Float32Array(a.length);
  const r = Math.max(1, Math.floor(length / 2));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let s = 0;
    for (let k = -r; k <= r; k += 1) s += a[y * w + Math.min(w - 1, Math.max(0, x + k))];
    out[y * w + x] = s / (2 * r + 1);
  }
  return out;
}

/** Separable Gaussian blur (out-of-focus edges). */
function gaussianBlur(a: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((s, v) => s + v, 0);
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let s = 0;
    for (let i = -r; i <= r; i += 1) s += a[y * w + Math.min(w - 1, Math.max(0, x + i))] * k[i + r];
    tmp[y * w + x] = s / sum;
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let s = 0;
    for (let i = -r; i <= r; i += 1) s += tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x] * k[i + r];
    out[y * w + x] = s / sum;
  }
  return out;
}

/** A body ellipse with fine hair or feather barbs: thin (about one pixel) tapered strokes leaving the edge. */
function bodyWithBarbs(rand: () => number, cx: number, cy: number, rx: number, ry: number, count: number, scale: number): Prim[] {
  const prims: Prim[] = [{ kind: 'ellipse', cx, cy, rx, ry, angle: 0, weight: 1 }];
  for (let i = 0; i < count; i += 1) {
    const a = rand() * Math.PI * 2;
    const sx = cx + Math.cos(a) * rx * 0.95, sy = cy + Math.sin(a) * ry * 0.95;
    const len = (6 + rand() * 10) * scale, bend = (rand() - 0.5) * 0.8;
    prims.push({ kind: 'capsule', x0: sx, y0: sy, x1: sx + Math.cos(a + bend) * len, y1: sy + Math.sin(a + bend) * len, r0: 0.8 * scale, r1: 0.35 * scale, weight: 0.55 + rand() * 0.45 });
  }
  return prims;
}

/** Smooth-ish texture: gradient plus sinusoids plus pixel noise, around a base colour. */
function paint(rand: () => number, w: number, h: number, base: [number, number, number], texture: number, gradient: [number, number, number]) {
  const f1 = 0.05 + rand() * 0.1, f2 = 0.04 + rand() * 0.12, p1 = rand() * 6.28, p2 = rand() * 6.28;
  return (x: number, y: number): [number, number, number] => {
    const wave = Math.sin(x * f1 + p1) * Math.cos(y * f2 + p2);
    const t = (y / h) - 0.5;
    const n = (rand() - 0.5) * 2;
    return [0, 1, 2].map((c) => base[c] + gradient[c] * t + texture * (wave * 0.7 + n * 0.5)) as [number, number, number];
  };
}

export function makeScene(name: SceneName, seed = 1, width = 192, height = 144): SyntheticScene {
  const rand = rng(seed * 7919 + SCENE_NAMES.indexOf(name) * 104729 + 1);
  const w = width, h = height, s = Math.min(w, h) / 144;
  const cx = w * (0.45 + rand() * 0.1), cy = h * (0.48 + rand() * 0.08);
  let prims: Prim[] = [];
  let alpha: Float32Array;
  let fg = paint(rand, w, h, [70, 55, 40], 26, [20, 10, 0]);
  let bg = paint(rand, w, h, [110, 140, 90], 18, [-30, -10, 20]);
  let stress = '';
  switch (name) {
    case 'feather-fringe':
      stress = 'hair-like barbs about one pixel wide leaving a soft body';
      prims = bodyWithBarbs(rand, cx, cy, 34 * s, 24 * s, 110, s);
      alpha = rasterise(prims, w, h); break;
    case 'wing-tips':
      stress = 'long thin tapered wing tips and tail streamers';
      prims = [{ kind: 'ellipse', cx, cy, rx: 22 * s, ry: 11 * s, angle: 0.2, weight: 1 }];
      for (const side of [-1, 1]) {
        prims.push({ kind: 'capsule', x0: cx + side * 14 * s, y0: cy - 2 * s, x1: cx + side * 78 * s, y1: cy - 26 * s, r0: 6 * s, r1: 0.6 * s, weight: 1 });
        prims.push({ kind: 'capsule', x0: cx + side * 10 * s, y0: cy + 4 * s, x1: cx + side * 52 * s, y1: cy + 30 * s, r0: 2.2 * s, r1: 0.5 * s, weight: 1 });
      }
      alpha = rasterise(prims, w, h); break;
    case 'propeller':
      stress = 'two thin blades and a semi-transparent blur disc';
      bg = paint(rand, w, h, [150, 175, 205], 10, [30, 20, 0]);
      prims = [{ kind: 'ellipse', cx, cy, rx: 12 * s, ry: 9 * s, angle: 0, weight: 1 },
        { kind: 'ellipse', cx: cx - 14 * s, cy, rx: 30 * s, ry: 8 * s, angle: 0, weight: 1 },
        { kind: 'ellipse', cx, cy, rx: 40 * s, ry: 40 * s, angle: 0, weight: 0.2 }];
      for (const side of [-1, 1]) prims.push({ kind: 'capsule', x0: cx, y0: cy, x1: cx + side * 38 * s * Math.cos(0.5), y1: cy + side * 38 * s * Math.sin(0.5), r0: 1.8 * s, r1: 1.0 * s, weight: 0.9 });
      alpha = rasterise(prims, w, h); break;
    case 'motion-blur':
      stress = 'horizontal motion blur of the whole outline (about 15 px)';
      prims = bodyWithBarbs(rand, cx, cy, 30 * s, 20 * s, 60, s);
      alpha = motionBlur(rasterise(prims, w, h), w, h, 15 * s); break;
    case 'soft-edge':
      stress = 'out-of-focus subject with a wide, soft edge';
      prims = bodyWithBarbs(rand, cx, cy, 32 * s, 22 * s, 30, s);
      alpha = gaussianBlur(rasterise(prims, w, h), w, h, 4 * s); break;
    case 'similar-colour':
      stress = 'subject and background almost the same colour, told apart only by texture';
      fg = paint(rand, w, h, [112, 138, 92], 30, [0, 0, 0]);
      bg = paint(rand, w, h, [108, 140, 90], 8, [0, 0, 0]);
      prims = bodyWithBarbs(rand, cx, cy, 34 * s, 24 * s, 70, s);
      alpha = rasterise(prims, w, h); break;
    case 'bright-sky-dark-subject':
      stress = 'dark subject against bright, nearly clipped sky';
      fg = paint(rand, w, h, [28, 26, 30], 12, [0, 0, 0]);
      bg = paint(rand, w, h, [236, 242, 250], 4, [10, 6, 0]);
      prims = bodyWithBarbs(rand, cx, cy, 30 * s, 20 * s, 80, s);
      for (const side of [-1, 1]) prims.push({ kind: 'capsule', x0: cx + side * 12 * s, y0: cy, x1: cx + side * 70 * s, y1: cy - 20 * s, r0: 5 * s, r1: 0.7 * s, weight: 1 });
      alpha = rasterise(prims, w, h); break;
  }
  const rgba = new Uint8ClampedArray(w * h * 4);
  let minX = w, minY = h, maxX = 0, maxY = 0;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x, a = Math.min(1, Math.max(0, alpha[i]));
    alpha[i] = a;
    const f = fg(x, y), b = bg(x, y);
    for (let c = 0; c < 3; c += 1) rgba[i * 4 + c] = Math.round(f[c] * a + b[c] * (1 - a));
    rgba[i * 4 + 3] = 255;
    if (a > 0.05) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  }
  // A detector-style box: tight on the extent, padded by 4 to 10 %, nudged a little off-centre.
  const padX = (maxX - minX + 1) * (0.04 + rand() * 0.06), padY = (maxY - minY + 1) * (0.04 + rand() * 0.06);
  const bx = Math.max(0, (minX - padX) / w), by = Math.max(0, (minY - padY) / h);
  const box: Box = { x: bx, y: by, w: Math.min(1 - bx, (maxX + 1 + padX) / w - bx), h: Math.min(1 - by, (maxY + 1 + padY) / h - by) };
  return { name, stress, width: w, height: h, rgba, alpha, box };
}

export const allScenes = (seed = 1, width = 192, height = 144): SyntheticScene[] => SCENE_NAMES.map((n) => makeScene(n, seed, width, height));

/**
 * Evaluate the model-free subject finder (src/core/classicalSubject.ts).
 *
 *   node --import tsx scripts/v3/subject-eval.ts                      synthetic scenes only
 *   node --import tsx scripts/v3/subject-eval.ts --images DIR --masks DIR [--boxes boxes.json] [--edge 1024]
 *
 * Folder mode pairs each photo (JPEG or PNG) with a mask of the same base name (PNG or JPEG; `name.png`,
 * `name_mask.png` or `name-mask.png`), white = subject. `--boxes` is an optional JSON file { "name": {x,y,w,h} } of AF
 * boxes as fractions. Photos are read from disk and never copied, uploaded or committed. Reports IoU (both masks at
 * 0.5) and boundary F (2 px) from src/core/maskEval, by subject size, so the numbers compare with earlier matte runs.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import jpeg from 'jpeg-js';
import { findSubjectClassical, type SubjectFound } from '../../src/core/classicalSubject';
import { boundaryFScore } from '../../src/core/maskEval/metrics';
import { allScenes, rng } from '../../src/core/maskEval/synthScenes';

// ---------------------------------------------------------------- synthetic scenes

export interface EvalScene { name: string; rgba: Uint8ClampedArray; width: number; height: number; alpha: Float32Array; focusBox?: { x: number; y: number; w: number; h: number } | null; expectSubject: boolean }

type Shape = { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; angle?: number } | { kind: 'capsule'; x0: number; y0: number; x1: number; y1: number; r0: number; r1: number };

/** Anti-aliased coverage (about 1 px soft) of a union of shapes, in pixel units. */
function rasterShapes(shapes: Shape[], w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (const s of shapes) {
    const r = s.kind === 'ellipse' ? Math.max(s.rx, s.ry) + 2 : Math.max(s.r0, s.r1) + 2;
    const bx0 = s.kind === 'ellipse' ? s.cx - r : Math.min(s.x0, s.x1) - r, bx1 = s.kind === 'ellipse' ? s.cx + r : Math.max(s.x0, s.x1) + r;
    const by0 = s.kind === 'ellipse' ? s.cy - r : Math.min(s.y0, s.y1) - r, by1 = s.kind === 'ellipse' ? s.cy + r : Math.max(s.y0, s.y1) + r;
    const cos = Math.cos(s.kind === 'ellipse' ? s.angle ?? 0 : 0), sin = Math.sin(s.kind === 'ellipse' ? s.angle ?? 0 : 0);
    for (let y = Math.max(0, Math.floor(by0)); y <= Math.min(h - 1, Math.ceil(by1)); y += 1) for (let x = Math.max(0, Math.floor(bx0)); x <= Math.min(w - 1, Math.ceil(bx1)); x += 1) {
      const px = x + 0.5, py = y + 0.5;
      let sd: number;
      if (s.kind === 'ellipse') {
        const dx = px - s.cx, dy = py - s.cy;
        const u = (dx * cos + dy * sin) / s.rx, v = (-dx * sin + dy * cos) / s.ry;
        sd = (Math.hypot(u, v) - 1) * Math.min(s.rx, s.ry);
      } else {
        const vx = s.x1 - s.x0, vy = s.y1 - s.y0, len2 = vx * vx + vy * vy || 1e-9;
        const t = Math.min(1, Math.max(0, ((px - s.x0) * vx + (py - s.y0) * vy) / len2));
        sd = Math.hypot(px - (s.x0 + vx * t), py - (s.y0 + vy * t)) - (s.r0 + (s.r1 - s.r0) * t);
      }
      const a = Math.min(1, Math.max(0, 0.5 - sd));
      if (a > out[y * w + x]) out[y * w + x] = a;
    }
  }
  return out;
}

/** Three box blurs ≈ a Gaussian of this sigma (separable, edges clamped). */
function blur(a: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0) return a;
  const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2));
  let cur = a;
  for (let pass = 0; pass < 3; pass += 1) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += cur[y * w + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x += 1) {
        tmp[y * w + x] = s / (2 * r + 1);
        s += cur[y * w + Math.min(w - 1, x + r + 1)] - cur[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x += 1) {
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y += 1) {
        out[y * w + x] = s / (2 * r + 1);
        s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    cur = out;
  }
  return cur;
}

type Planes = [Float32Array, Float32Array, Float32Array];

function noisePlanes(rand: () => number, w: number, h: number, base: [number, number, number], amp: number, sigma: number): Planes {
  return base.map((b) => {
    const p = new Float32Array(w * h);
    for (let i = 0; i < p.length; i += 1) p[i] = (rand() - 0.5) * 2;
    const q = blur(p, w, h, sigma);
    // Re-normalise the blurred noise so its contrast does not vanish with the blur.
    let s2 = 0;
    for (let i = 0; i < q.length; i += 1) s2 += q[i] * q[i];
    const k = amp / Math.sqrt(s2 / q.length + 1e-12);
    for (let i = 0; i < q.length; i += 1) q[i] = b + q[i] * k;
    return q;
  }) as Planes;
}

function gradientPlanes(w: number, h: number, top: [number, number, number], bottom: [number, number, number]): Planes {
  return [0, 1, 2].map((c) => {
    const p = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) p[y * w + x] = top[c] + (bottom[c] - top[c]) * (y / (h - 1)) + 6 * (x / w - 0.5);
    return p;
  }) as Planes;
}

function composite(bg: Planes, fg: Planes, alpha: Float32Array, w: number, h: number, grain: number, rand: () => number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const a = alpha[i];
    for (let c = 0; c < 3; c += 1) out[i * 4 + c] = bg[c][i] * (1 - a) + fg[c][i] * a + (grain ? grain * gauss(rand) : 0);
    out[i * 4 + 3] = 255;
  }
  return out;
}

function gauss(rand: () => number): number {
  const u = Math.max(1e-9, rand()), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function birdShapes(cx: number, cy: number, s: number): Shape[] {
  return [
    { kind: 'ellipse', cx, cy, rx: 34 * s, ry: 13 * s, angle: -0.1 },
    { kind: 'ellipse', cx: cx + 36 * s, cy: cy - 8 * s, rx: 10 * s, ry: 9 * s },
    { kind: 'capsule', x0: cx - 5 * s, y0: cy - 4 * s, x1: cx - 45 * s, y1: cy - 60 * s, r0: 11 * s, r1: 3 * s },
    { kind: 'capsule', x0: cx + 5 * s, y0: cy - 4 * s, x1: cx + 25 * s, y1: cy - 62 * s, r0: 11 * s, r1: 3 * s },
    { kind: 'capsule', x0: cx - 30 * s, y0: cy, x1: cx - 52 * s, y1: cy + 6 * s, r0: 6 * s, r1: 2 * s },
  ];
}

/** The finder's own synthetic scenes, at any size (default 1024 × 683, the size the app feeds it). */
export function makeSubjectScenes(width = 1024, height = 683, seed = 1, only?: readonly string[]): EvalScene[] {
  const w = width, h = height, s = Math.min(w, h) / 683;
  const all: EvalScene[] = [];
  // Each scene is built only when asked for, so a caller wanting one does not pay for all of them.
  const want = (name: string) => !only || only.includes(name);
  const scenes = all;
  const disc = (cx: number, cy: number, r: number): Shape => ({ kind: 'ellipse', cx, cy, rx: r, ry: r * 0.85 });
  const texturedSubject = (rand: () => number, base: [number, number, number]) => noisePlanes(rand, w, h, base, 40, 0.7);
  const blurredBackground = (rand: () => number, base: [number, number, number]) => noisePlanes(rand, w, h, base, 30, 8 * s);
  if (want('sharp-disc-on-bokeh')) {
    const rand = rng(seed * 31 + 1);
    const alpha = rasterShapes([disc(w * 0.52, h * 0.5, 120 * s)], w, h);
    scenes.push({ name: 'sharp-disc-on-bokeh', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(blurredBackground(rand, [90, 110, 70]), texturedSubject(rand, [150, 120, 90]), alpha, w, h, 2, rand) });
  }
  if (want('bird-against-sky')) {
    const rand = rng(seed * 31 + 2);
    const alpha = blur(rasterShapes(birdShapes(w * 0.48, h * 0.55, 2 * s), w, h), w, h, 0.8);
    const sky = gradientPlanes(w, h, [120, 160, 215], [195, 215, 235]);
    const bird = noisePlanes(rand, w, h, [45, 40, 38], 10, 1);
    scenes.push({ name: 'bird-against-sky', width: w, height: h, alpha, expectSubject: true, rgba: composite(sky, bird, alpha, w, h, 1.5, rand) });
  }
  if (want('aircraft-against-sky')) {
    const rand = rng(seed * 31 + 3);
    const shapes: Shape[] = [
      { kind: 'capsule', x0: w * 0.3, y0: h * 0.42, x1: w * 0.68, y1: h * 0.45, r0: 22 * s, r1: 14 * s },
      { kind: 'capsule', x0: w * 0.47, y0: h * 0.44, x1: w * 0.42, y1: h * 0.2, r0: 14 * s, r1: 5 * s },
      { kind: 'capsule', x0: w * 0.47, y0: h * 0.44, x1: w * 0.43, y1: h * 0.7, r0: 14 * s, r1: 5 * s },
      { kind: 'capsule', x0: w * 0.32, y0: h * 0.42, x1: w * 0.3, y1: h * 0.32, r0: 6 * s, r1: 4 * s },
    ];
    const alpha = rasterShapes(shapes, w, h);
    const sky = gradientPlanes(w, h, [70, 120, 190], [140, 175, 220]);
    const plane = noisePlanes(rand, w, h, [205, 205, 210], 6, 2);
    scenes.push({ name: 'aircraft-against-sky', width: w, height: h, alpha, expectSubject: true, rgba: composite(sky, plane, alpha, w, h, 1.5, rand) });
  }
  if (want('two-subjects')) {
    const rand = rng(seed * 31 + 4);
    const alpha = rasterShapes([disc(w * 0.3, h * 0.5, 85 * s), disc(w * 0.7, h * 0.48, 80 * s)], w, h);
    scenes.push({ name: 'two-subjects', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(blurredBackground(rand, [70, 90, 110]), texturedSubject(rand, [170, 140, 100]), alpha, w, h, 2, rand) });
  }
  if (want('empty-smooth-frame')) {
    const rand = rng(seed * 31 + 5);
    const alpha = new Float32Array(w * h);
    scenes.push({ name: 'empty-smooth-frame', width: w, height: h, alpha, expectSubject: false,
      rgba: composite(gradientPlanes(w, h, [100, 140, 200], [180, 200, 230]), gradientPlanes(w, h, [0, 0, 0], [0, 0, 0]), alpha, w, h, 2, rand) });
  }
  if (want('noisy-high-iso')) {
    const rand = rng(seed * 31 + 6);
    const alpha = rasterShapes([disc(w * 0.5, h * 0.52, 110 * s)], w, h);
    scenes.push({ name: 'noisy-high-iso', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(blurredBackground(rand, [80, 85, 75]), texturedSubject(rand, [140, 115, 95]), alpha, w, h, 14, rand) });
  }
  if (want('subject-at-edge')) {
    const rand = rng(seed * 31 + 7);
    const alpha = rasterShapes([disc(w * 0.93, h * 0.5, 120 * s)], w, h);
    scenes.push({ name: 'subject-at-edge', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(blurredBackground(rand, [90, 110, 70]), texturedSubject(rand, [150, 120, 90]), alpha, w, h, 2, rand) });
  }
  if (want('same-colour-sharp-on-soft')) {
    const rand = rng(seed * 31 + 8);
    const alpha = rasterShapes([disc(w * 0.45, h * 0.5, 115 * s)], w, h);
    scenes.push({ name: 'same-colour-sharp-on-soft', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(blurredBackground(rand, [110, 100, 80]), texturedSubject(rand, [110, 100, 80]), alpha, w, h, 2, rand) });
  }
  if (want('off-centre-with-af-box')) {
    const rand = rng(seed * 31 + 9);
    const alpha = rasterShapes([disc(w * 0.62, h * 0.4, 100 * s)], w, h);
    scenes.push({ name: 'off-centre-with-af-box', width: w, height: h, alpha, expectSubject: true, focusBox: { x: 0.58, y: 0.33, w: 0.08, h: 0.12 },
      rgba: composite(noisePlanes(rand, w, h, [60, 95, 60], 12, 8 * s), texturedSubject(rand, [200, 120, 50]), alpha, w, h, 2, rand) });
  }
  if (want('all-over-texture')) {
    const rand = rng(seed * 31 + 10);
    const alpha = new Float32Array(w * h);
    scenes.push({ name: 'all-over-texture', width: w, height: h, alpha, expectSubject: false,
      rgba: composite(texturedSubject(rand, [100, 120, 80]), texturedSubject(rand, [0, 0, 0]), alpha, w, h, 2, rand) });
  }
  if (want('bird-on-sharp-branch')) {
    // A bird on a branch: the branch is as sharp as the bird and runs to the frame's edge, but it is not the subject.
    const rand = rng(seed * 31 + 11);
    const alpha = rasterShapes([{ kind: 'ellipse', cx: w * 0.5, cy: h * 0.42, rx: 60 * s, ry: 45 * s }, { kind: 'ellipse', cx: w * 0.55, cy: h * 0.34, rx: 26 * s, ry: 24 * s }], w, h);
    const branchA = rasterShapes([{ kind: 'capsule', x0: 0, y0: h * 0.62, x1: w * 0.75, y1: h * 0.5, r0: 14 * s, r1: 9 * s }], w, h);
    const bg = noisePlanes(rand, w, h, [70, 100, 60], 14, 10 * s);
    const branch = noisePlanes(rand, w, h, [95, 70, 50], 30, 0.7);
    const withBranch = bg.map((p, c) => p.map((v, i) => v * (1 - branchA[i]) + branch[c][i] * branchA[i])) as Planes;
    scenes.push({ name: 'bird-on-sharp-branch', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(withBranch, noisePlanes(rand, w, h, [190, 150, 60], 35, 0.8), alpha, w, h, 2, rand) });
  }
  if (want('bokeh-highlights')) {
    // Bright out-of-focus highlights (bokeh balls) behind a sharp subject.
    const rand = rng(seed * 31 + 12);
    const alpha = rasterShapes([disc(w * 0.5, h * 0.5, 100 * s)], w, h);
    const bg = noisePlanes(rand, w, h, [40, 60, 45], 10, 8 * s);
    const balls: Shape[] = [];
    for (let k = 0; k < 14; k += 1) balls.push({ kind: 'ellipse', cx: rand() * w, cy: rand() * h, rx: (20 + rand() * 30) * s, ry: (20 + rand() * 30) * s });
    const ballA = blur(rasterShapes(balls, w, h), w, h, 4 * s);
    const lit = bg.map((p, c) => p.map((v, i) => v + ballA[i] * [190, 200, 150][c])) as Planes;
    scenes.push({ name: 'bokeh-highlights', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(lit, texturedSubject(rand, [150, 110, 80]), alpha, w, h, 2, rand) });
  }
  if (want('small-bird-in-sky')) {
    const rand = rng(seed * 31 + 13);
    const alpha = blur(rasterShapes(birdShapes(w * 0.6, h * 0.4, 1.2 * s), w, h), w, h, 0.6);
    scenes.push({ name: 'small-bird-in-sky', width: w, height: h, alpha, expectSubject: true,
      rgba: composite(gradientPlanes(w, h, [110, 150, 205], [185, 205, 230]), noisePlanes(rand, w, h, [40, 38, 36], 8, 1), alpha, w, h, 1.5, rand) });
  }
  if (want('tiny-bird-in-sky')) {
    const rand = rng(seed * 31 + 14);
    const alpha = blur(rasterShapes(birdShapes(w * 0.3, h * 0.6, 0.55 * s), w, h), w, h, 0.5);
    scenes.push({ name: 'tiny-bird-in-sky', width: w, height: h, alpha, expectSubject: false,
      rgba: composite(gradientPlanes(w, h, [110, 150, 205], [185, 205, 230]), noisePlanes(rand, w, h, [40, 38, 36], 8, 1), alpha, w, h, 1.5, rand) });
  }
  return all;
}

// ---------------------------------------------------------------- scoring

export function iou(estimate: Float32Array, truth: Float32Array): number {
  let inter = 0, union = 0;
  for (let i = 0; i < truth.length; i += 1) {
    const e = estimate[i] > 0.5, t = truth[i] > 0.5;
    if (e && t) inter += 1;
    if (e || t) union += 1;
  }
  return union ? inter / union : 1;
}

export interface EvalRow { name: string; iou: number; boundaryF: number; truthShare: number; coverage: number; confidence: string; method: string; ms: number }

export function evaluate(name: string, rgba: Uint8ClampedArray, width: number, height: number, alpha: Float32Array, focusBox?: EvalScene['focusBox']): EvalRow {
  const t0 = performance.now();
  const found: SubjectFound | null = findSubjectClassical({ rgba, width, height, focusBox: focusBox ?? null });
  const ms = performance.now() - t0;
  const estimate = found ? found.weights : new Float32Array(width * height);
  let truthShare = 0;
  for (let i = 0; i < alpha.length; i += 1) truthShare += alpha[i] > 0.5 ? 1 : 0;
  truthShare /= alpha.length;
  return {
    name, iou: iou(estimate, alpha), boundaryF: boundaryFScore(estimate, alpha, width, height, 2), truthShare,
    coverage: found?.coverage ?? 0, confidence: found?.confidence ?? 'null', method: found?.method ?? '-', ms,
  };
}

const fmt = (v: number, d = 3) => v.toFixed(d);

function printRows(title: string, rows: EvalRow[]): void {
  console.log(`\n## ${title}\n`);
  console.log('| scene | IoU | boundary F | truth share | coverage | confidence | method | ms |');
  console.log('|---|---|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.name} | ${fmt(r.iou)} | ${fmt(r.boundaryF)} | ${fmt(r.truthShare * 100, 2)}% | ${fmt(r.coverage * 100, 2)}% | ${r.confidence} | ${r.method} | ${fmt(r.ms, 0)} |`);
}

function printBuckets(rows: EvalRow[]): void {
  const buckets: [string, (r: EvalRow) => boolean][] = [
    ['all', () => true], ['subject < 0.5%', (r) => r.truthShare < 0.005], ['0.5% to 2%', (r) => r.truthShare >= 0.005 && r.truthShare < 0.02], ['>= 2%', (r) => r.truthShare >= 0.02],
  ];
  console.log('\n| bucket | n | mean IoU | mean boundary F | null | low | medium | high |');
  console.log('|---|---|---|---|---|---|---|---|');
  for (const [label, test] of buckets) {
    const sel = rows.filter(test);
    if (!sel.length) continue;
    const mean = (f: (r: EvalRow) => number) => sel.reduce((s, r) => s + f(r), 0) / sel.length;
    const n = (c: string) => sel.filter((r) => r.confidence === c).length;
    console.log(`| ${label} | ${sel.length} | ${fmt(mean((r) => r.iou))} | ${fmt(mean((r) => r.boundaryF))} | ${n('null')} | ${n('low')} | ${n('medium')} | ${n('high')} |`);
  }
}

// ---------------------------------------------------------------- folder mode (photos never leave the disk)

interface Img { rgba: Uint8ClampedArray; width: number; height: number }

/** Minimal PNG reader: 8 or 16-bit, grey / grey+alpha / RGB / RGBA / palette, not interlaced. */
function decodePng(buf: Buffer): Img {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8, width = 0, height = 0, depth = 8, type = 0, interlace = 0;
  const idat: Buffer[] = [];
  let palette: Buffer | null = null;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'PLTE') palette = Buffer.from(data);
    else if (kind === 'IDAT') idat.push(Buffer.from(data));
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  if (interlace) throw new Error('interlaced PNG not supported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type as 0 | 2 | 3 | 4 | 6];
  if (!channels || (depth !== 8 && depth !== 16)) throw new Error(`unsupported PNG (type ${type}, depth ${depth})`);
  const bpp = channels * (depth / 8), stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y > 0 ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let v = src[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  const step = depth / 8;
  for (let i = 0; i < width * height; i += 1) {
    const at = (k: number) => px[i * bpp + k * step];
    let r: number, g: number, b: number, al = 255;
    if (type === 0) { r = g = b = at(0); }
    else if (type === 4) { r = g = b = at(0); al = at(1); }
    else if (type === 2) { r = at(0); g = at(1); b = at(2); }
    else if (type === 6) { r = at(0); g = at(1); b = at(2); al = at(3); }
    else { const p = at(0) * 3; r = palette?.[p] ?? 0; g = palette?.[p + 1] ?? 0; b = palette?.[p + 2] ?? 0; }
    rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = al;
  }
  return { rgba, width, height };
}

function loadImage(path: string): Img {
  const buf = readFileSync(path);
  if (buf.readUInt32BE(0) === 0x89504e47) return decodePng(buf);
  const d = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
  return { rgba: new Uint8ClampedArray(d.data.buffer, d.data.byteOffset, d.data.byteLength), width: d.width, height: d.height };
}

/** Area-average resize to exactly w × h. */
function resize(img: Img, w: number, h: number): Img {
  if (img.width === w && img.height === h) return img;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * img.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * img.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w));
      const s = [0, 0, 0, 0];
      let n = 0;
      for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) { const i = (yy * img.width + xx) * 4; for (let c = 0; c < 4; c += 1) s[c] += img.rgba[i + c]; n += 1; }
      for (let c = 0; c < 4; c += 1) out[(y * w + x) * 4 + c] = s[c] / n;
    }
  }
  return { rgba: out, width: w, height: h };
}

function maskFor(masksDir: string, stem: string): string | null {
  for (const name of [stem, `${stem}_mask`, `${stem}-mask`, `${stem}.mask`]) for (const ext of ['.png', '.PNG', '.jpg', '.jpeg', '.JPG']) {
    const p = join(masksDir, name + ext);
    if (existsSync(p)) return p;
  }
  return null;
}

function runFolder(imagesDir: string, masksDir: string, boxesPath: string | null, edge: number): EvalRow[] {
  const boxes: Record<string, EvalScene['focusBox']> = boxesPath ? JSON.parse(readFileSync(boxesPath, 'utf8')) : {};
  const rows: EvalRow[] = [];
  for (const file of readdirSync(imagesDir).sort()) {
    if (!/\.(jpe?g|png)$/i.test(file)) continue;
    const stem = basename(file, extname(file));
    const maskPath = maskFor(masksDir, stem);
    if (!maskPath) { console.warn(`no mask for ${file}; skipped`); continue; }
    try {
      const photo = loadImage(join(imagesDir, file));
      const scale = Math.min(1, edge / Math.max(photo.width, photo.height));
      const w = Math.max(16, Math.round(photo.width * scale)), h = Math.max(16, Math.round(photo.height * scale));
      const small = resize(photo, w, h), mask = resize(loadImage(maskPath), w, h);
      const alpha = new Float32Array(w * h);
      for (let i = 0; i < w * h; i += 1) alpha[i] = (0.299 * mask.rgba[i * 4] + 0.587 * mask.rgba[i * 4 + 1] + 0.114 * mask.rgba[i * 4 + 2]) / 255 * (mask.rgba[i * 4 + 3] / 255);
      rows.push(evaluate(stem, small.rgba, w, h, alpha, boxes[stem] ?? boxes[file] ?? null));
    } catch (error) {
      console.warn(`${file}: ${(error as Error).message}; skipped`);
    }
  }
  return rows;
}

function main(argv: string[]): void {
  const arg = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] ?? null : null; };
  const edge = Number(arg('--edge') ?? 1024);
  const synthetic = makeSubjectScenes(1024, 683).map((s) => evaluate(s.name, s.rgba, s.width, s.height, s.alpha, s.focusBox));
  printRows('Finder scenes, 1024 × 683', synthetic);
  printBuckets(synthetic.filter((r) => r.truthShare > 0));
  const harness = allScenes(1, 768, 576).map((s) => evaluate(s.name, s.rgba, s.width, s.height, s.alpha, null));
  printRows('maskEval scenes (src/core/maskEval/synthScenes), 768 × 576, no AF box', harness);
  printBuckets(harness);
  const images = arg('--images'), masks = arg('--masks');
  if (images && masks) {
    const rows = runFolder(images, masks, arg('--boxes'), edge);
    printRows(`Folder ${images} (${rows.length} pairs, long edge ${edge})`, rows);
    printBuckets(rows);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));

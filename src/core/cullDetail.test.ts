import assert from 'node:assert/strict';
import test from 'node:test';
import { measureDetail, measureDetailParts, shrinkArea, type Rgba8Picture } from './cullDetail';
import { measureForCull } from './cullSignals';

// Synthetic pictures only: a soft sky-like gradient with a small textured subject, at the size of a camera's 1,620 px
// embedded preview, its subject crisp or very slightly soft (as two frames of one burst are).
const W = 1620, H = 1080;
const CX = 900, CY = 500, R = 70;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Luma plane: gradient sky and a disc of fine (1-2 px) feather-like texture. */
function scene(seed: number): Float32Array {
  const r = rng(seed);
  const cells = new Float32Array(Math.ceil(W / 2) * Math.ceil(H / 2));
  for (let i = 0; i < cells.length; i += 1) cells[i] = (r() - 0.5) * 2;
  const luma = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const inside = (x - CX) ** 2 + (y - CY) ** 2 <= R * R;
    luma[y * W + x] = inside ? 110 + 55 * cells[(y >> 1) * Math.ceil(W / 2) + (x >> 1)] : 150 + 40 * (y / H);
  }
  return luma;
}

/** A 3x3 binomial blur `passes` times inside the subject's square only: a frame focused a hair off. */
function soften(luma: Float32Array, passes: number): Float32Array {
  let src = luma;
  for (let p = 0; p < passes; p += 1) {
    const dst = new Float32Array(src);
    for (let y = CY - R - 4; y <= CY + R + 4; y += 1) for (let x = CX - R - 4; x <= CX + R + 4; x += 1) {
      const i = y * W + x;
      dst[i] = (4 * src[i] + 2 * (src[i - 1] + src[i + 1] + src[i - W] + src[i + W]) + src[i - W - 1] + src[i - W + 1] + src[i + W - 1] + src[i + W + 1]) / 16;
    }
    src = dst;
  }
  return src;
}

function toPicture(luma: Float32Array): Rgba8Picture {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) { data[i * 4] = luma[i]; data[i * 4 + 1] = luma[i]; data[i * 4 + 2] = luma[i]; data[i * 4 + 3] = 255; }
  return { width: W, height: H, data };
}

const BOX = { x: (CX - R) / W, y: (CY - R) / H, w: (2 * R) / W, h: (2 * R) / H };
const CRISP = toPicture(scene(7));
const SOFTER = toPicture(soften(scene(7), 1));

test('a hair of softness that the 512 px measures barely see is plain at the 1,620 px preview', () => {
  const small = (p: Rgba8Picture) => { const s = shrinkArea(p, 512); return measureForCull(s.data, s.width, s.height, BOX); };
  const a512 = small(CRISP), b512 = small(SOFTER);
  const a = measureDetail(CRISP.data, W, H, BOX), b = measureDetail(SOFTER.data, W, H, BOX);
  assert.ok(a > 0 && b > 0);
  const at512 = (a512.focusSharpness ?? 0) / Math.max(1e-9, b512.focusSharpness ?? 0);
  const at1620 = a / b;
  // At 512 px both read as sharp (within a few per cent); at 1,620 px the crisp frame clearly has more detail.
  assert.ok(at512 < 1.1, `512 px focus ratio ${at512.toFixed(3)}`);
  assert.ok(at1620 > 1.5, `1,620 px detail ratio ${at1620.toFixed(3)} (${a} vs ${b})`);
});

test('without a window the sharpest part of the frame is measured; flat sky alone measures (almost) nothing', () => {
  const whole = measureDetail(CRISP.data, W, H, null);
  assert.ok(whole > 10, `subject detail ${whole}`);
  const sky = toPicture(new Float32Array(W * H).map((_, i) => 150 + 40 * (Math.floor(i / W) / H)));
  assert.ok(measureDetail(sky.data, W, H, null) < 1);
});

test('odd input gives 0, never a throw', () => {
  assert.equal(measureDetail(new Uint8ClampedArray(0), 10, 10), 0);
  assert.equal(measureDetail(CRISP.data, 0, 0), 0);
  assert.equal(measureDetail(CRISP.data, W, H, { x: Number.NaN, y: 0, w: 1, h: 1 }) > 0, true, 'a broken window falls back to the frame');
});

test('shrinkArea keeps the shape, never enlarges, and averages', () => {
  const s = shrinkArea(CRISP, 512);
  assert.deepEqual([s.width, s.height], [512, 341]);
  assert.equal(shrinkArea(s, 1024), s);
  const flat = shrinkArea({ width: 4, height: 2, data: new Uint8ClampedArray(32).fill(100) }, 2);
  assert.deepEqual([flat.width, flat.height], [2, 1]);
  assert.deepEqual(Array.from(flat.data), new Array(8).fill(100));
});

// ---------------------------------------------------------------- the subject, not the clutter around it

/** A grey picture with a disc of fine texture at (cx, cy) radius r, and optionally crisp clutter (twigs) all round it. */
function discScene(cx: number, cy: number, r: number, clutter: boolean, seed = 11): Rgba8Picture {
  const rand = rng(seed);
  const cells = new Float32Array(Math.ceil(W / 2) * Math.ceil(H / 2)).map(() => (rand() - 0.5) * 2);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const t = cells[(y >> 1) * Math.ceil(W / 2) + (x >> 1)];
    const inside = (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
    // Twigs: thin crisp lines every 9 px each way.
    const twig = clutter && (x - cx) ** 2 + (y - cy) ** 2 <= (4 * r) ** 2 && (x % 9 === 0 || y % 9 === 0 || (x + y) % 13 === 0);
    const v = inside ? 100 + 55 * t : twig ? 60 : 165 + 20 * (y / H);
    const o = (y * W + x) * 4;
    data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
  }
  return { width: W, height: H, data };
}
const windowOn = (cx: number, cy: number, r: number) => ({ x: (cx - r * 0.6) / W, y: (cy - r * 0.6) / H, w: (1.2 * r) / W, h: (1.2 * r) / H });

test('the same subject lost in crisp clutter ranks below it against a clean background (twigs are not the subject)', () => {
  const clean = measureDetailParts(discScene(900, 500, 70, false).data, W, H, windowOn(900, 500, 70));
  const busy = measureDetailParts(discScene(900, 500, 70, true).data, W, H, windowOn(900, 500, 70));
  assert.ok(Math.abs(clean.subject - busy.subject) / clean.subject < 0.1, `subject ${clean.subject} vs ${busy.subject}`);
  assert.ok(busy.ring > 3 * clean.ring, `ring ${busy.ring} vs ${clean.ring}`);
  assert.ok(clean.value > 1.3 * busy.value, `clean ${clean.value} vs busy ${busy.value}`);
});

test('a subject cut by the frame edge, or too small to judge, ranks below a whole one of the same sharpness', () => {
  const whole = measureDetailParts(discScene(900, 500, 70, false).data, W, H, windowOn(900, 500, 70));
  const cut = measureDetailParts(discScene(1600, 500, 70, false).data, W, H, windowOn(1580, 500, 50));
  assert.equal(whole.edge, false);
  assert.equal(cut.edge, true);
  assert.ok(cut.value < 0.9 * whole.value, `cut ${cut.value} vs whole ${whole.value}`);
  const tiny = measureDetailParts(discScene(900, 500, 14, false).data, W, H, windowOn(900, 500, 14));
  assert.ok(tiny.area < 0.002, `tiny area ${tiny.area}`);
  assert.ok(tiny.value < 0.9 * tiny.subject, `tiny ${tiny.value} of ${tiny.subject}`);
  assert.ok(whole.value >= 0.99 * whole.subject, 'a whole, clean, large enough subject keeps its reading');
});

test('measuring only the window, its ring and a sparse grid is quick at 1,620 px', () => {
  // Against the whole frame (no window) under the same load, so a busy machine does not fail it.
  const picture = discScene(900, 500, 70, true);
  const time = (window: ReturnType<typeof windowOn> | null) => {
    measureDetail(picture.data, W, H, window);
    let fastest = Infinity; // the quickest of five, so a moment of load elsewhere does not decide
    for (let k = 0; k < 5; k += 1) { const t = performance.now(); measureDetail(picture.data, W, H, window); fastest = Math.min(fastest, performance.now() - t); }
    return fastest;
  };
  const windowed = time(windowOn(900, 500, 70)), whole = time(null);
  assert.ok(windowed < 0.8 * whole, `${windowed.toFixed(1)} ms windowed vs ${whole.toFixed(1)} ms for the whole frame`);
});

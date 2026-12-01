import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignPictures, boxBlur, compare, crop, laplacianRms, lumaOf, measureColourTone, noiseSigma, orient, srgbToOklab, type Picture } from './metrics';
import { judge, missedTargets, TOLERANCE, type Baseline, type FileMetrics } from './gate';
import { crc32, encodePng } from './png';

/** A deterministic pseudo-random sequence (no Math.random, so every run is the same). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** A synthetic scene: fine texture and hard edges on the left, flat smooth areas on the right. */
function scene(width: number, height: number, seed = 7): Float32Array {
  const rand = rng(seed);
  const rgb = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let v: number;
      if (x < width / 2) {
        const checker = ((x >> 2) + (y >> 2)) & 1 ? 0.7 : 0.3;
        v = checker + (rand() - 0.5) * 0.2;
      } else {
        v = 0.4 + 0.2 * (y / height); // a smooth ramp: flat to a 5 x 5 blur
      }
      const i = (y * width + x) * 3;
      rgb[i] = v; rgb[i + 1] = v * 0.9; rgb[i + 2] = v * 0.8;
    }
  }
  return rgb;
}

const to16 = (rgb: Float32Array, width: number, height: number): Picture => ({ width, height, channels: 3, max: 65535, data: Uint16Array.from(rgb, v => Math.round(Math.min(1, Math.max(0, v)) * 65535)) });
const to8 = (rgb: Float32Array, width: number, height: number): Picture => ({ width, height, channels: 3, max: 255, data: Uint8Array.from(rgb, v => Math.round(Math.min(1, Math.max(0, v)) * 255)) });

function blurred(rgb: Float32Array, w: number, h: number, r: number): Float32Array {
  const out = new Float32Array(rgb.length);
  for (let k = 0; k < 3; k += 1) {
    const ch = new Float32Array(w * h);
    for (let i = 0; i < w * h; i += 1) ch[i] = rgb[i * 3 + k];
    const b = boxBlur(ch, w, h, r);
    for (let i = 0; i < w * h; i += 1) out[i * 3 + k] = b[i];
  }
  return out;
}

function withNoise(rgb: Float32Array, amount: number, seed: number): Float32Array {
  const rand = rng(seed);
  return rgb.map(v => v + (rand() - 0.5) * amount);
}

test('OKLab: white is L 1 with no colour, black is 0', () => {
  const [l, a, b] = srgbToOklab(1, 1, 1);
  assert.ok(Math.abs(l - 1) < 1e-3 && Math.abs(a) < 1e-3 && Math.abs(b) < 1e-3);
  assert.deepEqual(srgbToOklab(0, 0, 0).map(v => Math.round(v * 1e6) / 1e6), [0, 0, 0]);
  assert.ok(srgbToOklab(1, 0, 0)[1] > 0.2, 'red has a positive a');
});

test('detail: a blurred copy has less Laplacian energy than the original', () => {
  const w = 96, h = 96, rgb = scene(w, h);
  const sharp = laplacianRms(lumaOf(rgb), w, h), soft = laplacianRms(lumaOf(blurred(rgb, w, h, 1)), w, h);
  assert.ok(soft < sharp * 0.6, `soft ${soft} vs sharp ${sharp}`);
});

test('noise: the residual after a 5 x 5 blur rises with added noise and is near zero on a smooth ramp', () => {
  const w = 64, h = 64;
  const ramp = new Float32Array(w * h).map((_, i) => 0.3 + 0.4 * (Math.floor(i / w) / h));
  assert.ok(noiseSigma(ramp, w, h) < 1e-3);
  const noisy = withNoise(ramp, 0.1, 3);
  const noisier = withNoise(ramp, 0.2, 3);
  assert.ok(noiseSigma(noisier, w, h) > noiseSigma(noisy, w, h) * 1.7);
});

test('orientation: 6 then 8 is the identity, and 6 moves the top-left pixel to the top-right', () => {
  const p: Picture = { width: 3, height: 2, channels: 3, max: 255, data: Uint8Array.from({ length: 18 }, (_, i) => i) };
  const turned = orient(p, 6);
  assert.equal(turned.width, 2); assert.equal(turned.height, 3);
  assert.deepEqual([...turned.data.subarray(3, 6)], [0, 1, 2]); // source (0,0) is now at (1,0)
  assert.deepEqual([...orient(turned, 8).data], [...p.data]);
  assert.deepEqual([...orient(orient(p, 3), 3).data], [...p.data]);
});

test('alignment: finds a shift between a developed picture and a slightly smaller camera crop', () => {
  // Non-repeating texture (blurred noise), so only one shift fits.
  const W = 400, H = 300, full = blurred(withNoise(new Float32Array(W * H * 3).fill(0.5), 0.8, 11), W, H, 2);
  // The camera keeps a 394 x 296 window starting at (5, 3), like the few pixels a camera crops off the sensor edge.
  const cw = 394, ch = 296, ox = 5, oy = 3;
  const camRgb = new Float32Array(cw * ch * 3);
  for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) for (let k = 0; k < 3; k += 1) camRgb[(y * cw + x) * 3 + k] = full[((y + oy) * W + x + ox) * 3 + k];
  const found = alignPictures(to16(full, W, H), to8(camRgb, cw, ch), 24);
  assert.equal(found.mapping.scale, 1);
  assert.equal(found.mapping.offsetX, ox);
  assert.equal(found.mapping.offsetY, oy);
  assert.ok(found.ncc > 0.99);
  const a = crop(to16(full, W, H), 5, 5, 8, 8, found.mapping), b = crop(to8(camRgb, cw, ch), 5, 5, 8, 8);
  for (let i = 0; i < a.length; i += 1) assert.ok(Math.abs(a[i] - b[i]) < 0.01);
});

test('compare: the same picture scores 1.0 detail, 1.0 noise and no colour difference', () => {
  const w = 320, h = 256, rgb = withNoise(scene(w, h), 0.02, 5);
  const result = compare(to16(rgb, w, h), to8(rgb, w, h), { mapping: { scale: 1, offsetX: 0, offsetY: 0 }, crops: 3, flatTiles: 4 });
  assert.ok(Math.abs(result.detail.ratio - 1) < 0.02, `detail ${result.detail.ratio}`);
  assert.ok(Math.abs(result.noise.ratio - 1) < 0.1, `noise ${result.noise.ratio}`);
  assert.ok(result.colour.dE < 0.3, `dE ${result.colour.dE}`);
  assert.ok(result.tone.maxDiff < 0.3);
});

test('compare: a softer develop scores below 1.0 detail; a sharper one above', () => {
  const w = 320, h = 256, rgb = scene(w, h);
  const camera = to8(blurred(rgb, w, h, 1), w, h);
  const softer = compare(to16(blurred(rgb, w, h, 2), w, h), camera, { mapping: { scale: 1, offsetX: 0, offsetY: 0 }, crops: 3 });
  const sharper = compare(to16(rgb, w, h), camera, { mapping: { scale: 1, offsetX: 0, offsetY: 0 }, crops: 3 });
  assert.ok(softer.detail.ratio < 0.8, `softer ${softer.detail.ratio}`);
  assert.ok(sharper.detail.ratio > 1.2, `sharper ${sharper.detail.ratio}`);
});

test('colour and tone: a darker, bluer develop shows negative dL and negative db', () => {
  const w = 128, h = 128, rgb = scene(w, h);
  const shifted = new Float32Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) { shifted[i] = rgb[i] * 0.85; shifted[i + 1] = rgb[i + 1] * 0.85; shifted[i + 2] = Math.min(1, rgb[i + 2] * 0.85 + 0.08); }
  const { colour, tone } = measureColourTone(to16(shifted, w, h), to8(rgb, w, h), { scale: 1, offsetX: 0, offsetY: 0 }, 16);
  assert.ok(colour.dL < -2, `dL ${colour.dL}`);
  assert.ok(colour.db < -1, `db ${colour.db}`);
  assert.ok(colour.dE > 2);
  assert.ok(tone.maxDiff > 2);
});

const metric = (over: Partial<FileMetrics> = {}): FileMetrics => ({ file: 'a.NEF', sha256: 'abc', detailRatio: 0.8, gradientRatio: 0.85, noiseRatio: 0.6, dE: 3, dL: -0.5, da: 0, db: 0, chromaRatio: 0.98, toneMaxDiff: 1, contrastRatio: 0.97, ...over });
const baseline = (m: FileMetrics): Baseline => ({ note: '', engine: 'wasm', files: [m] });

test('gate: unchanged numbers pass; a softer develop beyond the tolerance fails', () => {
  assert.deepEqual(judge([metric()], baseline(metric())).regressions, []);
  assert.deepEqual(judge([metric({ detailRatio: 0.8 - TOLERANCE.detailRatio / 2 })], baseline(metric())).regressions, []);
  const verdict = judge([metric({ detailRatio: 0.7 })], baseline(metric()));
  assert.equal(verdict.regressions.length, 1);
  assert.match(verdict.regressions[0], /detail ratio fell/);
});

test('gate: noise may rise to the camera level, not above it; colour and tone must not drift', () => {
  assert.deepEqual(judge([metric({ noiseRatio: 1.0 })], baseline(metric())).regressions, []);
  assert.match(judge([metric({ noiseRatio: 1.2 })], baseline(metric())).regressions[0], /noise/);
  assert.match(judge([metric({ dE: 4 })], baseline(metric())).regressions[0], /colour/);
  assert.match(judge([metric({ dL: -1.5 })], baseline(metric())).regressions[0], /lightness/);
  assert.match(judge([metric({ toneMaxDiff: 3 })], baseline(metric())).regressions[0], /tone/);
});

test('gate: a missing file or a changed sample fails; improvements and missed targets are reported', () => {
  assert.match(judge([], baseline(metric())).regressions[0], /not measured/);
  assert.match(judge([metric({ sha256: 'other' })], baseline(metric())).regressions[0], /sample file changed/);
  const better = judge([metric({ detailRatio: 1.05 })], baseline(metric()));
  assert.equal(better.regressions.length, 0);
  assert.match(better.improvements[0], /detail ratio rose/);
  assert.ok(missedTargets(metric()).some(t => /softer than the camera/.test(t)));
  assert.deepEqual(missedTargets(metric({ detailRatio: 1.01, gradientRatio: 1.0, dE: 1.5, dL: 0.2, toneMaxDiff: 1 })), []);
});

test('png: a valid signature, header and CRC', () => {
  const png = encodePng(2, 1, new Uint8Array([255, 0, 0, 0, 255, 0]));
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 2);
  assert.equal(png.readUInt32BE(20), 1);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

// Owner, 1 Dec 2026: "it says full detail but it still doesn't look it". Sharpening cut hard at the neighbourhood's range
// pinned neighbours to the same value: flat patches inside texture with crisp outlines, which the detail ratio scores
// as more detail. The flat-in-texture measure sees it, and the gate fails when it rises.
test('flat-in-texture: posterised texture reads flatter than the same texture smooth', async () => {
  const { flatInTexture } = await import('./metrics');
  const w = 96, h = 96;
  const smooth = new Float32Array(w * h), painted = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const v = 0.5 + 0.3 * Math.sin(x * 0.45) * Math.cos(y * 0.37);
    smooth[y * w + x] = v;
    painted[y * w + x] = Math.round(v * 4) / 4; // the same pattern in four flat levels with crisp steps
  }
  const a = flatInTexture(smooth, w, h), b = flatInTexture(painted, w, h);
  assert.ok(b > a + 0.15, `painted ${b.toFixed(3)} vs smooth ${a.toFixed(3)}`);
  assert.equal(flatInTexture(new Float32Array(w * h).fill(0.5), w, h), 0, 'no texture, nothing to call flat');
});

test('gate: flat-in-texture rising past 1.4x the baseline fails; an old baseline without it is not judged on it', () => {
  const base: FileMetrics = { file: 'a.NEF', sha256: 'x', detailRatio: 1, gradientRatio: 0.85, noiseRatio: 0.3, dE: 1.3, dL: 0.2, da: 0.1, db: -0.1, chromaRatio: 0.97, toneMaxDiff: 0.6, contrastRatio: 0.99, flatInTexture: 0.0034 };
  const shipped = { ...base, flatInTexture: 0.0057 }; // the hard clamp before look 8
  assert.match(judge([shipped], { note: '', engine: 'wasm', files: [base] }).regressions.join(' '), /flat-in-texture/);
  assert.deepEqual(judge([{ ...base, flatInTexture: 0.004 }], { note: '', engine: 'wasm', files: [base] }).regressions, []);
  const { flatInTexture: _drop, ...old } = base;
  assert.deepEqual(judge([shipped], { note: '', engine: 'wasm', files: [old] }).regressions, []);
});

test('noise ratio: neither picture counts as quieter than 8-bit rounding (1/sqrt(12) of a level)', async () => {
  const { QUANTISATION_SIGMA } = await import('./metrics');
  assert.ok(Math.abs(QUANTISATION_SIGMA * 255 - 0.2887) < 1e-3);
  // The CC0 Z5 II DX sky: Kestrel 0.33 / 255, camera 0.094 / 255. Unfloored that read 3.5; floored it is about 1.14.
  const floored = Math.max(QUANTISATION_SIGMA, 0.33 / 255) / Math.max(QUANTISATION_SIGMA, 0.094 / 255);
  assert.ok(Math.abs(floored - 0.33 * Math.sqrt(12)) < 1e-9 && floored < 1.2);
  // Real noise above the floor is compared as before.
  assert.equal(Math.max(QUANTISATION_SIGMA, 2 / 255) / Math.max(QUANTISATION_SIGMA, 1 / 255), 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { applyPhotoEdit, applyPhotoEditLinear, isNeutralTone, shoulderCurve, shoulderParams, type PhotoEdit } from './photoEdits';
import { editRgb16, editStageRgb16Threaded, finishStageRgb16, master16Blocker } from './master16';

/**
 * The highlight shoulder (`rolloff`). Without the key every renderer must give exactly the output it gave before the
 * key existed: the hashes below were taken from main at c726cc985 (before `rolloff`) with this same synthetic picture.
 */
const W = 64, H = 48;
function picture() {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    rgba[i] = (x * 4) & 255; rgba[i + 1] = (y * 5 + x) & 255; rgba[i + 2] = (x * y) & 255; rgba[i + 3] = 255;
  }
  const rgb16 = new Uint16Array(W * H * 3);
  for (let p = 0; p < W * H; p++) for (let c = 0; c < 3; c++) rgb16[p * 3 + c] = Math.min(65535, rgba[p * 4 + c] * 257 + ((p * 37 + c * 11) % 257));
  return { rgba, rgb16 };
}
const hash = (b: ArrayBufferView) => createHash('sha256').update(new Uint8Array(b.buffer, b.byteOffset, b.byteLength)).digest('hex').slice(0, 16);

const GOLDEN: [PhotoEdit, string, string, string][] = [
  [{ exposure: 0, warmth: 0, colour: 0 }, 'fe02c1bf9f77a609', 'ece6f1a7c9561bea', 'ab8a11cea95af211'],
  [{ exposure: 2.5, warmth: 0.3, colour: 0, shadows: 0.6, highlights: -0.5 }, 'f4d09f46fa48911d', '0c0e5dc0a46d79c9', 'aa204a14dd07ddb0'],
  [{ exposure: -1, warmth: -0.5, colour: 0.4, tint: 0.3, contrast: 0.5, whites: 0.4, blacks: -0.3, vibrance: 0.2, brightness: 0.5 }, '643cf9cc2aeb97e8', '45b959449f70c892', 'ff53f34797c9f234'],
  [{ exposure: 5, warmth: 0, colour: -2 }, 'b27583f404e16ba2', '247179e5a44b5634', 'ec29ffd594843c5a'],
];

test('a recipe without rolloff renders byte for byte as before the shoulder existed (8-bit, float and 16-bit paths)', () => {
  const { rgba, rgb16 } = picture();
  for (const [edit, eight, float, sixteen] of GOLDEN) {
    for (const variant of [edit, { ...edit, rolloff: 0 }]) {
      const a = new Uint8ClampedArray(rgba); applyPhotoEdit(a, variant);
      const f = new Float32Array(W * H * 4); for (let i = 0; i < f.length; i++) f[i] = (rgba[i] / 255) ** 2.2; applyPhotoEditLinear(f, variant);
      const img = { width: W, height: H, data: rgb16.slice() }; editRgb16(img, variant);
      assert.deepEqual([hash(a), hash(f), hash(img.data)], [eight, float, sixteen], JSON.stringify(variant));
    }
  }
});

test('the shoulder curve is the identity below the knee, monotonic, continuous and never above 1', () => {
  for (const r of [0.1, 0.25, 0.5, 0.75, 1]) {
    const { knee, head } = shoulderParams(r)!;
    assert.ok(knee >= 0.5 && knee < 1 && head > 1 && head <= 4);
    let last = -1;
    for (let i = 0; i <= 5000; i++) {
      const x = (i / 5000) * 5;
      const y = shoulderCurve(x, knee, head);
      if (x <= knee) assert.equal(y, x);
      assert.ok(y <= 1, `y ${y} at ${x}`);
      assert.ok(y >= last - 1e-12, `not monotonic at ${x}`);
      // Continuous: no step bigger than the input step.
      if (last >= 0) assert.ok(y - last <= 5 / 5000 + 1e-9);
      last = y;
    }
    assert.equal(shoulderCurve(head, knee, head), 1);
    assert.ok(shoulderCurve(head * 0.999, knee, head) < 1);
  }
  assert.equal(shoulderParams(undefined), null);
  assert.equal(shoulderParams(0), null);
  assert.equal(shoulderParams(Number.NaN), null);
  assert.deepEqual(shoulderParams(3), shoulderParams(1));
});

test('with rolloff a +2 EV lift keeps bright, unclipped tones apart instead of clipping them, and keeps hue', () => {
  // A ramp of bright neutral and coloured pixels, lifted 2 EV (5 exposure units).
  const values = [150, 170, 190, 210, 230];
  const px = new Uint8ClampedArray(values.flatMap((v) => [v, v, v, 255, v, Math.round(v * 0.7), Math.round(v * 0.4), 255]));
  const plain = new Uint8ClampedArray(px), shoulder = new Uint8ClampedArray(px);
  applyPhotoEdit(plain, { exposure: 5, warmth: 0, colour: 0 });
  applyPhotoEdit(shoulder, { exposure: 5, warmth: 0, colour: 0, rolloff: 1 });
  const greys = (a: Uint8ClampedArray) => values.map((_, k) => a[k * 8]);
  assert.ok(greys(plain).every((v) => v === 255), 'without the shoulder they all clip');
  const kept = greys(shoulder);
  for (let k = 1; k < kept.length; k++) assert.ok(kept[k] > kept[k - 1], `tones stay apart: ${kept}`);
  assert.ok(Math.max(...kept) < 255);
  // The orange keeps its order of channels and no channel clips.
  for (let k = 0; k < values.length; k++) {
    const [r, g, b] = [shoulder[k * 8 + 4], shoulder[k * 8 + 5], shoulder[k * 8 + 6]];
    assert.ok(r > g && g > b && r < 255, `orange ${r},${g},${b}`);
  }
  // Midtones (below the knee after the lift) are untouched by the shoulder.
  const mid = new Uint8ClampedArray([60, 60, 60, 255]), midShoulder = new Uint8ClampedArray(mid);
  applyPhotoEdit(mid, { exposure: 5, warmth: 0, colour: 0 });
  applyPhotoEdit(midShoulder, { exposure: 5, warmth: 0, colour: 0, rolloff: 1 });
  assert.deepEqual(midShoulder, mid);
});

test('rolloff counts as a tone edit, exports at 16 bits, and a bad value blocks the export', () => {
  assert.equal(isNeutralTone({ exposure: 0, warmth: 0, colour: 0, rolloff: 0.5 }), false);
  assert.equal(isNeutralTone({ exposure: 0, warmth: 0, colour: 0, rolloff: 0 }), true);
  assert.equal(master16Blocker({ exposure: 1, warmth: 0, colour: 0, rolloff: 0.6 }, undefined), null);
  assert.match(master16Blocker({ exposure: 1, warmth: 0, colour: 0, rolloff: 1.5 }, undefined) ?? '', /invalid/);
  assert.match(master16Blocker({ exposure: 1, warmth: 0, colour: 0, rolloff: Number.NaN }, undefined) ?? '', /invalid/);
});

test('the GPU shader mirrors the CPU shoulder (same uniforms, same formula)', () => {
  const shader = readFileSync(new URL('../providers/webglEdit.ts', import.meta.url), 'utf8');
  assert.match(shader, /uniform bool useShoulder;/);
  assert.match(shader, /uniform float shoulderKnee, shoulderHead;/);
  assert.match(shader, /float slope = \(shoulderHead - shoulderKnee\) \/ \(1\.0 - shoulderKnee\);/);
  assert.match(shader, /y = shoulderKnee \+ \(1\.0 - shoulderKnee\) \* \(slope \* t \/ \(1\.0 \+ \(slope - 1\.0\) \* t\)\);/);
  assert.match(shader, /c \*= y \/ peak;/);
  // The shoulder runs right after calibration, before highlights and shadows, as on the CPU.
  assert.ok(shader.indexOf('if (useShoulder)') > shader.indexOf('if (useCalib) c = max'));
  assert.ok(shader.indexOf('if (useShoulder)') < shader.indexOf('if (highlights != 0.0'));
});

/**
 * Own-denoise hashes taken with main's own denoise (before the half-stop lift, noiseReduction.ts denoiseLiftEv) on the
 * same synthetic picture. Each Exposure lift is on a half stop (0.5 and 1 EV), where
 * the half-stop rounding changes nothing, so these still prove the render is as before.
 */
const OWN_DENOISE_GOLDEN: [PhotoEdit, string, string][] = [
  [{ exposure: 1.25, warmth: 0, colour: 0, denoiseOwn: 0.05 }, '9ef185155befcbf7', 'f3300be7fe661eb9'],
  [{ exposure: 2.5, warmth: 0, colour: 0, denoiseOwn: 0.6, shadows: 0.3 }, '60a37e1c0dab1f49', '1d16873afd9d0e85'],
];

test('own denoise renders as before this change, on the canvas path and in the 16-bit export (V2 recipes unchanged)', async () => {
  const { applyNoiseReduction } = await import('./noiseReduction');
  const { rgba, rgb16 } = picture();
  for (const [edit, canvas, sixteen] of OWN_DENOISE_GOLDEN) {
    const a = new Uint8ClampedArray(applyNoiseReduction(new Uint8ClampedArray(rgba), W, H, edit)); applyPhotoEdit(a, edit);
    const img = { width: W, height: H, data: rgb16.slice() }; editRgb16(img, edit);
    assert.deepEqual([hash(a), hash(img.data)], [canvas, sixteen], JSON.stringify(edit));
  }
});

test('own denoise on helper threads (V3 export and 100% develop) keeps the same 16-bit hashes', async () => {
  const { runTileTask } = await import('./ownDenoiseImage');
  const { rgb16 } = picture();
  for (const [edit, , sixteen] of OWN_DENOISE_GOLDEN) {
    let tiles = 0;
    // A thread pool stand-in: each tile is done on a later turn, as on a helper thread.
    const runner = (task: Parameters<typeof runTileTask>[0]) => new Promise<Uint16Array>((resolve) => { tiles += 1; setTimeout(() => resolve(runTileTask(task)), 0); });
    const img = { width: W, height: H, data: rgb16.slice() };
    await editStageRgb16Threaded(img, edit, undefined, async () => ({ runner, concurrency: 3 }));
    finishStageRgb16(img, edit);
    assert.ok(tiles > 0, 'the tiles went to the stand-in threads');
    assert.equal(hash(img.data), sixteen, JSON.stringify(edit));
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_EDIT, type PhotoEdit } from './photoEdits';
import { finishStageRgb16, master16Blocker, shrinkRgb16, type Rgb16Image } from './master16';
import { applyGlowRgb16, validGlow } from './glow';
import { validZoomBurst } from './zoomBurstEdit';
import { applyZoomBurstRgb16 } from './zoomBurstApply';
import type { Mask } from './maskTypes';

/**
 * Effects B2/B3: preview equals export, following goldenRender.test.ts, on a synthetic fixture only.
 * V3's exact preview shrinks the staged picture and then finishes it (editWorker.ts, detailTile.ts); the export finishes
 * the full-size picture. For a spatial effect the two can only agree if its reach scales with the long edge. The test
 * renders both ways and compares at preview size, against the same comparison with the effect off, so only the
 * difference the effect itself adds is measured.
 */
const W = 384, H = 256, PREVIEW = 96;

function fixture(): Rgb16Image {
  const data = new Uint16Array(W * H * 3);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const p = (y * W + x) * 3;
    // A dark gradient with a bright window and a bright disc: something to glow and something to streak.
    let r = 0.1 + 0.25 * (x / W), g = 0.12 + 0.2 * (y / H), b = 0.2;
    if (x > 60 && x < 130 && y > 50 && y < 140) { r = 0.95; g = 0.9; b = 0.75; }
    if ((x - 260) ** 2 + (y - 160) ** 2 < 40 ** 2) { r = 0.85; g = 0.3; b = 0.2; }
    data[p] = Math.round(r * 65535); data[p + 1] = Math.round(g * 65535); data[p + 2] = Math.round(b * 65535);
  }
  return { width: W, height: H, data };
}
const copy = (image: Rgb16Image): Rgb16Image => ({ ...image, data: image.data.slice() });

function previewVsExport(recipe: PhotoEdit): { mean: number; worst: number } {
  const preview = shrinkRgb16(copy(fixture()), PREVIEW);
  finishStageRgb16(preview, recipe);
  const full = copy(fixture());
  finishStageRgb16(full, recipe);
  const exported = shrinkRgb16(full, PREVIEW);
  assert.equal(preview.width, exported.width);
  let sum = 0, worst = 0;
  for (let i = 0; i < preview.data.length; i += 1) {
    const d = Math.abs(preview.data[i] - exported.data[i]) / 257;
    sum += d; worst = Math.max(worst, d);
  }
  return { mean: sum / preview.data.length, worst };
}

function effectChange(recipe: PhotoEdit): number {
  const off = copy(fixture()); finishStageRgb16(off, DEFAULT_EDIT);
  const on = copy(fixture()); finishStageRgb16(on, recipe);
  let sum = 0;
  for (let i = 0; i < on.data.length; i += 1) sum += Math.abs(on.data[i] - off.data[i]) / 257;
  return sum / on.data.length;
}

const GLOW: PhotoEdit = { ...DEFAULT_EDIT, glow: { amount: 0.8, size: 0.6 } };
const MOTION: Mask = { kind: 'brush', id: 'bg', invert: true, feather: 0.3, strokes: [], edit: {}, motionBlur: { amount: 100, angle: 20 } };
const MOTION_BLUR: PhotoEdit = { ...DEFAULT_EDIT, masks: [MOTION] };

test('glow: preview equals export within the error a plain resize already has', () => {
  const base = previewVsExport(DEFAULT_EDIT);
  const glow = previewVsExport(GLOW);
  const change = effectChange(GLOW);
  assert.ok(change > 1, `glow visibly changes the picture: mean ${change.toFixed(2)} levels`);
  // The parity error the glow adds is a small share of the change it makes.
  assert.ok(glow.mean - base.mean < Math.max(0.6, 0.1 * change), `glow parity mean ${glow.mean.toFixed(2)} vs base ${base.mean.toFixed(2)}, change ${change.toFixed(2)}`);
  assert.ok(glow.worst <= base.worst + 12, `glow parity worst ${glow.worst.toFixed(1)} vs base ${base.worst.toFixed(1)}`);
});

test('background motion blur: preview equals export within the error a plain resize already has', () => {
  const base = previewVsExport(DEFAULT_EDIT);
  const blur = previewVsExport(MOTION_BLUR);
  const change = effectChange(MOTION_BLUR);
  assert.ok(change > 0.3, `motion blur changes the picture: mean ${change.toFixed(2)} levels`);
  assert.ok(blur.mean - base.mean < Math.max(0.6, 0.15 * change), `blur parity mean ${blur.mean.toFixed(2)} vs base ${base.mean.toFixed(2)}, change ${change.toFixed(2)}`);
});

test('glow: off is no field, invalid values are refused by the export, and the maths is deterministic and bounded', () => {
  assert.equal(validGlow({ amount: 0.5, size: 0.5 }), true);
  assert.equal(validGlow({ amount: 1.5, size: 0.5 }), false);
  assert.equal(validGlow({ amount: 0.5, size: 0.5, extra: 1 }), false);
  assert.equal(master16Blocker(GLOW, undefined), null);
  assert.match(master16Blocker({ ...DEFAULT_EDIT, glow: { amount: Number.NaN, size: 0 } } as PhotoEdit, undefined) ?? '', /glow is invalid/);
  const a = copy(fixture()), b = copy(fixture());
  applyGlowRgb16(a.data, W, H, GLOW.glow); applyGlowRgb16(b.data, W, H, GLOW.glow);
  assert.deepEqual(a.data, b.data, 'same recipe, same pixels');
  // Screen blend: glow only ever lightens, and never touches a pure black far from any light.
  const src = fixture();
  for (let i = 0; i < a.data.length; i += 1) assert.ok(a.data[i] >= src.data[i], `glow lightens only (sample ${i})`);
  const none = copy(fixture()); applyGlowRgb16(none.data, W, H, { amount: 0, size: 0.5 });
  assert.deepEqual(none.data, src.data, 'amount 0 leaves the picture alone');
});

const ZOOM: PhotoEdit = { ...DEFAULT_EDIT, zoomBurst: { amount: 0.8 } };

test('zoom burst: preview equals export within the error a plain resize already has', () => {
  const base = previewVsExport(DEFAULT_EDIT);
  const zoom = previewVsExport(ZOOM);
  const change = effectChange(ZOOM);
  assert.ok(change > 1, `zoom burst visibly changes the picture: mean ${change.toFixed(2)} levels`);
  assert.ok(zoom.mean - base.mean < Math.max(0.6, 0.15 * change), `zoom parity mean ${zoom.mean.toFixed(2)} vs base ${base.mean.toFixed(2)}, change ${change.toFixed(2)}`);
});

test('zoom burst: off is no field, invalid values are refused, the centre stays sharp and the maths is deterministic', () => {
  assert.equal(validZoomBurst({ amount: 0.5 }), true);
  assert.equal(validZoomBurst({ amount: 1.5 }), false);
  assert.equal(validZoomBurst({ amount: 0.5, extra: 1 }), false);
  assert.equal(master16Blocker(ZOOM, undefined), null);
  assert.match(master16Blocker({ ...DEFAULT_EDIT, zoomBurst: { amount: Number.NaN } } as PhotoEdit, undefined) ?? '', /zoom burst is invalid/);
  const a = copy(fixture()), b = copy(fixture());
  applyZoomBurstRgb16(a.data, W, H, ZOOM.zoomBurst); applyZoomBurstRgb16(b.data, W, H, ZOOM.zoomBurst);
  assert.deepEqual(a.data, b.data, 'same recipe, same pixels');
  const src = fixture();
  const at = (img: Rgb16Image, x: number, y: number) => img.data[(y * W + x) * 3];
  assert.ok(Math.abs(at(a, W / 2, H / 2) - at(src, W / 2, H / 2)) < 257, 'centre stays sharp');
  const none = copy(fixture()); applyZoomBurstRgb16(none.data, W, H, { amount: 0 });
  assert.deepEqual(none.data, src.data, 'amount 0 leaves the picture alone');
});

test('zoom burst: timing on a 2048-pixel preview', () => {
  const w = 2048, h = 1365, data = new Uint16Array(w * h * 3).map((_, i) => (i * 2654435761) & 0xffff);
  const t = performance.now();
  applyZoomBurstRgb16(data, w, h, { amount: 0.8 });
  console.log(`zoom burst 2048x1365: ${(performance.now() - t).toFixed(0)} ms`);
});

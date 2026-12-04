import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPhotoEdit, DEFAULT_EDIT, type PhotoEdit } from './photoEdits';
import { editRgb16, type Rgb16Image } from './master16';
import { pureWhiteShare } from './highlightRecovery';

/**
 * X4 golden images (docs/DIFFERENTIATORS-PIPELINE.md), on a synthetic 64x64 fixture only.
 *  1. Preview equals export: the 8-bit preview and the 16-bit export master of the same recipe agree within one
 *     preview rounding (previewMasterParity.test.ts documents why 0.51 levels).
 *  2. Golden digest: the export master's bytes for a pinned recipe are pinned, so any change to the render maths is a
 *     deliberate, reviewed update of GOLDEN below.
 *  3. Highlight non-regression: pulling highlights never adds pure white and keeps near-white levels apart.
 */
const W = 64, H = 64;
const RECIPE: PhotoEdit = { ...DEFAULT_EDIT, exposure: 0.5, warmth: 0.2, contrast: 0.4, highlights: -0.6, shadows: 0.5, vibrance: 0.4 };

function fixture(): { eight: Uint8ClampedArray; sixteen: Rgb16Image } {
  const eight = new Uint8ClampedArray(W * H * 4);
  const data = new Uint16Array(W * H * 3);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const p = y * W + x;
    const rgb = [Math.round((x / (W - 1)) * 255), Math.round((y / (H - 1)) * 255), (x * 3 + y * 5) % 256];
    eight.set([...rgb, 255], p * 4);
    data.set(rgb.map((c) => c * 257), p * 3);
  }
  return { eight, sixteen: { width: W, height: H, data } };
}

function fnv1a(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of bytes) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

test('golden: preview equals export for the synthetic fixture', () => {
  const { eight, sixteen } = fixture();
  applyPhotoEdit(eight, RECIPE);
  editRgb16(sixteen, RECIPE);
  let worst = 0;
  for (let p = 0; p < W * H; p += 1) for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(sixteen.data[p * 3 + c] / 257 - eight[p * 4 + c]));
  assert.ok(worst <= 0.51, `worst ${worst.toFixed(3)} levels`);
});

const GOLDEN = '80f9da00';
test('golden: export master digest is pinned and deterministic', () => {
  const render = () => { const { sixteen } = fixture(); editRgb16(sixteen, RECIPE); return fnv1a(new Uint8Array(sixteen.data.buffer)); };
  const digest = render();
  assert.equal(render(), digest, 'same recipe, same pixels');
  assert.equal(digest, GOLDEN, 'render maths changed: review the change, then update GOLDEN');
});

test('golden: pulling highlights never adds pure white and keeps near-white levels apart', () => {
  // A bright ramp from 80% to 100% white, plus a clipped quarter.
  const w = 256, h = 4;
  const make = (): Rgb16Image => {
    const data = new Uint16Array(w * h * 3);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const v = y === 3 ? 65535 : Math.round(65535 * (0.8 + 0.2 * (x / (w - 1))));
      data.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3);
    }
    return { width: w, height: h, data };
  };
  const before = make();
  const pulled = make();
  editRgb16(pulled, { ...DEFAULT_EDIT, highlights: -1 });
  assert.ok(pureWhiteShare(pulled) <= pureWhiteShare(before), 'no new pure white');
  const row = Array.from({ length: w }, (_, x) => pulled.data[x * 3]);
  for (let x = 1; x < w; x += 1) assert.ok(row[x] >= row[x - 1], `tone order kept at ${x}`);
  const distinct8 = new Set(row.map((v) => Math.round(v / 257))).size;
  assert.ok(distinct8 >= 30, `near-white separation kept: ${distinct8} distinct 8-bit levels`);
});

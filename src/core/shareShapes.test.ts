import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dragOverride, newShapeId, parseRatio, planShape, printQuality, ratioLabel, shapeAspect, shareFileName, SHARE_PRESETS, type ShareShape } from './shareShapes';

const shape = (preset: ShareShape['preset'], aspect?: number): ShareShape => ({ id: preset, preset, ...(aspect ? { aspect } : {}) });
const bird = { x: 0.6, y: 0.4, w: 0.12, h: 0.15 };

test('ratios are read from the ways people type them, and refused outside 0.2 to 5', () => {
  assert.equal(parseRatio('5:4'), 1.25);
  assert.equal(parseRatio('1.91:1'), 1.91);
  assert.equal(parseRatio('2x3'), 0.6667);
  assert.equal(parseRatio('2 × 3'), 0.6667);
  assert.equal(parseRatio('1,5'), 1.5);
  assert.equal(parseRatio('10:1'), null);
  assert.equal(parseRatio('wide'), null);
  assert.equal(parseRatio(''), null);
  assert.equal(ratioLabel(4 / 5), '4:5');
  assert.equal(ratioLabel(16 / 9), '16:9');
  assert.equal(ratioLabel(1.91), '1.91:1');
});

test('every shape is full size for its shape inside the base frame, and never larger than it', () => {
  for (const preset of SHARE_PRESETS) {
    for (const [W, H] of [[6000, 4000], [4000, 6000], [5504, 5504]]) {
      for (const subject of [bird, null]) {
        const plan = planShape(shape(preset.id), W, H, subject)!;
        assert.ok(plan, preset.id);
        assert.ok(plan.rect.x >= 0 && plan.rect.y >= 0 && plan.rect.x + plan.rect.width <= W && plan.rect.y + plan.rect.height <= H, `${preset.id} inside`);
        assert.deepEqual(plan.output, { width: plan.rect.width, height: plan.rect.height }, 'never resized, never enlarged');
        assert.ok(Math.abs(plan.output.width / plan.output.height - plan.aspect) < 0.01, `${preset.id} keeps its shape`);
        // The largest frame of the shape: it touches both sides or both ends.
        assert.ok(plan.rect.width >= W - 2 || plan.rect.height >= H - 2, `${preset.id} is the largest of its shape`);
      }
    }
  }
});

test('Your frame is the whole base frame; a print shape turns with a wide photo and states its ppi in words', () => {
  const frame = planShape(shape('frame'), 8256, 5504, bird)!;
  assert.deepEqual(frame.rect, { x: 0, y: 0, width: 8256, height: 5504 });
  assert.equal(frame.fit, 'whole');
  assert.ok(Math.abs(shapeAspect(shape('a4'), 8256, 5504) - 297 / 210) < 1e-9, 'A4 lies on its side on a wide photo');
  assert.ok(Math.abs(shapeAspect(shape('a4'), 4000, 6000) - 210 / 297) < 1e-9);
  const a4 = planShape(shape('a4'), 8256, 5504, bird)!;
  assert.ok(a4.print && a4.print.ppi >= 300 && a4.print.quality === 'sharp', `${a4.print?.ppi}`);
  const small = planShape(shape('a3'), 2000, 1400, null)!;
  assert.equal(small.print?.quality, 'soft');
  assert.equal(printQuality(250), 'good');
});

test('a custom ratio keeps its own shape; a dragged shape stays inside the base frame and says it was placed by you', () => {
  const custom = planShape(shape('custom', 2.5), 6000, 4000, null)!;
  assert.ok(Math.abs(custom.output.width / custom.output.height - 2.5) < 0.01);
  const auto = planShape(shape('ig45'), 6000, 4000, bird)!;
  assert.equal(auto.fit, 'subject');
  const moved = planShape(shape('ig45'), 6000, 4000, bird, dragOverride(auto, -2, 0))!;
  assert.equal(moved.rect.x, 0, 'dragged past the edge stops at the edge');
  assert.equal(moved.fit, 'moved-cut', 'the subject is cut, and it is said');
  const nudged = planShape(shape('ig45'), 6000, 4000, bird, dragOverride(auto, 0.01, 0))!;
  assert.equal(nudged.fit, 'moved');
});

test('shape ids and file names are unique and say the shape and version', () => {
  assert.equal(newShapeId('ig45', ['frame']), 'ig45');
  assert.equal(newShapeId('custom', ['custom-2']), 'custom-3');
  const used = new Set<string>();
  assert.equal(shareFileName('DSC_1.NEF', shape('frame'), 1.5, false, 'jpg', used), 'DSC_1-inflight.jpg');
  assert.equal(shareFileName('DSC_1.NEF', shape('ig45'), 0.8, true, 'jpg', used), 'DSC_1-inflight-4x5-overlay.jpg');
  assert.equal(shareFileName('DSC_1.NEF', shape('a4'), 0.7, false, 'jpg', used), 'DSC_1-inflight-a4.jpg');
  assert.equal(shareFileName('DSC_1.NEF', shape('frame'), 1.5, false, 'jpg', used), 'DSC_1-inflight-2.jpg');
});

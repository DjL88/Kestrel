import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveAlpha, fullContext, lumaFromRgba8 } from './masks';
import { validMasks, type Mask, type SubjectGrid } from './maskTypes';
import {
  addLayer, addStrokes, backgroundLayer, brightnessLimitOf, brushLayer, canAddLayer, featherLayer, gradientFields, gradientLayer,
  invertLayer, layerKind, limitToBrightness, masksFromJson, masksToJson, nextMaskId, nudgeOval, ovalFields, ovalLayer,
  radiusForPressure, rangeLayer, removeLayer, setLayerValue, showLayer, similarLayer, strokesFromPoints, subjectDrawnBy, subjectLayer,
  V3_MASK_WORDS_EN, V3_MAX_LAYERS, v3Layers, withGradientFields, withOvalFields,
} from './v3Masks';

const grid: SubjectGrid = { w: 8, h: 8, data: Buffer.from(new Uint8Array(64).fill(128)).toString('base64') };
const add = (masks: Mask[], build: ReturnType<typeof gradientLayer>): Mask[] => {
  const result = addLayer(masks, build);
  assert.ok(result.ok, JSON.stringify(result));
  return result.masks;
};

test('subject and background are refused at low confidence or with no subject, with the reason', () => {
  assert.deepEqual(subjectLayer('a', null, 'k'), { ok: false, reason: 'noSubject' });
  assert.deepEqual(subjectLayer('a', { grid, confidence: 'low' }, 'k'), { ok: false, reason: 'lowConfidence' });
  assert.deepEqual(backgroundLayer('a', { grid, confidence: 'low' }, 'k'), { ok: false, reason: 'lowConfidence' });
  const subject = subjectLayer('a', { grid, confidence: 'medium' }, 'k');
  assert.ok(subject.ok && !subject.mask.invert && layerKind(subject.mask) === 'subject');
  const background = backgroundLayer('b', { grid, confidence: 'high' }, 'k');
  assert.ok(background.ok && background.mask.invert && layerKind(background.mask) === 'background');
});

test('similar area is always approximate and low confidence; a spreading tap is refused', () => {
  assert.deepEqual(similarLayer('s', { mask: grid, share: 0.7, refused: 'spreads' }, 'k'), { ok: false, reason: 'spreads' });
  assert.deepEqual(similarLayer('s', { mask: grid, share: 0, refused: null }, 'k'), { ok: false, reason: 'nothingSelected' });
  const built = similarLayer('s', { mask: grid, share: 0.2, refused: null }, 'k');
  assert.ok(built.ok);
  assert.equal(built.mask.kind === 'subject' && built.mask.confidence, 'low');
  assert.equal(built.mask.kind === 'subject' && built.mask.approximate, true);
  assert.equal(layerKind(built.mask), 'similar');
});

test('subject layers record what drew them: the outline pack, or the built-in finder', () => {
  const outlined = subjectLayer('a', { grid, confidence: 'high', method: 'subject-outline' }, 'k');
  assert.ok(outlined.ok && outlined.mask.kind === 'subject' && outlined.mask.drawnBy === 'outline-pack');
  const classical = subjectLayer('a', { grid, confidence: 'medium', method: 'classical' }, 'k');
  assert.ok(classical.ok && classical.mask.kind === 'subject' && classical.mask.drawnBy === 'built-in');
  const background = backgroundLayer('b', { grid, confidence: 'high', method: 'subject-outline' }, 'k');
  assert.ok(background.ok && background.mask.kind === 'subject' && background.mask.drawnBy === 'outline-pack' && background.mask.invert);
  assert.equal(subjectDrawnBy(undefined), 'built-in');
});

test('a tapped area drawn by the outline pack is an outline, not approximate, and survives the recipe round trip', () => {
  const built = similarLayer('t', { mask: grid, share: 0.2, refused: null }, 'k', 'outline-pack');
  assert.ok(built.ok && built.mask.kind === 'subject');
  assert.equal(built.mask.approximate, undefined);
  assert.equal(built.mask.confidence, 'medium');
  assert.equal(built.mask.drawnBy, 'outline-pack');
  assert.equal(layerKind(built.mask), 'tapped');
  assert.ok(validMasks([built.mask]));
  const back = masksFromJson(masksToJson([built.mask]));
  assert.deepEqual(back, [built.mask]);
  const builtIn = similarLayer('u', { mask: grid, share: 0.2, refused: null }, 'k');
  assert.ok(builtIn.ok && builtIn.mask.kind === 'subject' && builtIn.mask.drawnBy === 'built-in' && layerKind(builtIn.mask) === 'similar');
});

test('an unknown drawnBy is refused by the recipe check; an older mask without one still passes', () => {
  const built = similarLayer('t', { mask: grid, share: 0.2, refused: null }, 'k', 'outline-pack');
  assert.ok(built.ok);
  assert.equal(validMasks([{ ...built.mask, drawnBy: 'cloud' } as unknown as Mask]), false);
  const { drawnBy: _unused, ...older } = built.mask as Mask & { drawnBy?: string };
  assert.equal(validMasks([older as Mask]), true);
});

test('a second tapped area gets its own id (the first holds its id under the Similar prefix)', () => {
  const first = similarLayer(nextMaskId([]), { mask: grid, share: 0.2, refused: null }, 'k', 'outline-pack');
  assert.ok(first.ok);
  const masks = add([], first);
  const second = similarLayer(nextMaskId(masks), { mask: grid, share: 0.2, refused: null }, 'k', 'outline-pack');
  assert.ok(second.ok && second.mask.id !== first.mask.id);
  assert.equal(add(masks, second).length, 2);
});

test('at most six layers; helpers do not count', () => {
  let masks: Mask[] = [];
  for (let i = 0; i < V3_MAX_LAYERS; i += 1) masks = add(masks, ovalLayer(nextMaskId(masks)));
  assert.equal(canAddLayer(masks), false);
  assert.deepEqual(addLayer(masks, gradientLayer('extra')), { ok: false, reason: 'full' });
  masks = limitToBrightness(masks, masks[0].id, 'highlights');
  assert.equal(masks.length, V3_MAX_LAYERS + 1);
  assert.equal(v3Layers(masks).length, V3_MAX_LAYERS);
});

test('every kind round-trips through JSON', () => {
  let masks: Mask[] = [];
  masks = add(masks, subjectLayer('subject', { grid, confidence: 'high' }, 'k'));
  masks = add(masks, backgroundLayer('background', { grid, confidence: 'high' }, 'k'));
  masks = add(masks, similarLayer('sky', { mask: grid, share: 0.3, refused: null }, 'k'));
  masks = add(masks, gradientLayer('grad'));
  masks = add(masks, brushLayer('brush'));
  masks = add(masks, rangeLayer('range', 'shadows'));
  masks = addStrokes(masks, 'brush', strokesFromPoints([{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }], 0.05, false, false));
  masks = limitToBrightness(masks, 'grad', 'highlights');
  masks = setLayerValue(masks, 'grad', 'exposure', -0.4);
  assert.ok(validMasks(masks));
  assert.deepEqual(masksFromJson(masksToJson(masks)), masks);
  assert.equal(masksFromJson('not json'), null);
  assert.equal(masksFromJson('[{"id":"x"}]'), null);
});

test('show/hide, invert, feather and values each change only what they say', () => {
  let masks = add([], ovalLayer('o'));
  masks = showLayer(masks, 'o', false);
  assert.equal(masks[0].hidden, true);
  masks = showLayer(masks, 'o', true);
  assert.equal('hidden' in masks[0], false);
  masks = invertLayer(masks, 'o');
  assert.equal(masks[0].invert, true);
  masks = featherLayer(masks, 'o', 3);
  assert.equal(masks[0].feather, 1);
  masks = setLayerValue(masks, 'o', 'denoise', -1);
  assert.equal(masks[0].edit.denoise, undefined, 'noise is never negative');
  masks = setLayerValue(masks, 'o', 'exposure', 0.5);
  assert.equal(masks[0].edit.exposure, 0.5);
  masks = setLayerValue(masks, 'o', 'exposure', 0);
  assert.equal('exposure' in masks[0].edit, false);
});

test('removing a layer removes its helper and references to it', () => {
  let masks = add(add([], gradientLayer('g')), ovalLayer('o'));
  masks = limitToBrightness(masks, 'g', 'highlights');
  assert.ok(masks.some((m) => m.id === 'g~range'));
  const removed = removeLayer(masks, 'g');
  assert.deepEqual(removed.map((m) => m.id), ['o']);
  assert.ok(validMasks(removed));
});

test('limit to brightness and back', () => {
  let masks = add([], gradientLayer('g'));
  masks = limitToBrightness(masks, 'g', 'highlights');
  assert.deepEqual(brightnessLimitOf(masks, 'g'), { band: 'highlights', low: 0.65, high: 1 });
  masks = limitToBrightness(masks, 'g', 'range', { low: 0.5, high: 0.9 });
  assert.deepEqual(brightnessLimitOf(masks, 'g'), { band: 'range', low: 0.5, high: 0.9 });
  assert.equal(masks.filter((m) => m.id === 'g~range').length, 1);
  masks = limitToBrightness(masks, 'g', null);
  assert.deepEqual(masks.map((m) => m.id), ['g']);
  assert.equal(masks[0].parts, undefined);
  assert.equal(masks[0].limit, undefined);
});

test('a gradient limited to highlights is a model-free sky: dark ground below a bright sky stays out', () => {
  const width = 32, height = 32;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    // A bright sky in the top half, a dark tree in the top-left corner, dark ground below.
    const sky = y < height / 2 && !(x < 8 && y < 8);
    rgba[i] = sky ? 225 : 40; rgba[i + 1] = sky ? 232 : 45; rgba[i + 2] = sky ? 245 : 35; rgba[i + 3] = 255;
  }
  let masks = add([], gradientLayer('g', { x: 0.5, y: 0 }, { x: 0.5, y: 0.6 }));
  masks = setLayerValue(masks, 'g', 'exposure', -0.3);
  masks = limitToBrightness(masks, 'g', 'highlights');
  const context = { ...fullContext(width, height), luma: lumaFromRgba8(rgba) };
  const alpha = effectiveAlpha(masks.find((m) => m.id === 'g')!, masks, width, height, context);
  const at = (x: number, y: number) => alpha[y * width + x];
  assert.ok(at(20, 2) > 0.5, `sky ${at(20, 2)}`);
  assert.ok(at(2, 2) < 0.05, `tree ${at(2, 2)}`);
  assert.ok(at(20, 28) < 0.05, `ground ${at(20, 28)}`);
});

test('number fields set an oval and a gradient exactly, and arrows nudge it', () => {
  const oval = ovalLayer('o');
  assert.ok(oval.ok);
  const placed = withOvalFields(oval.mask, { centreX: 30, centreY: 40, width: 20, height: 10, angle: 200 });
  assert.deepEqual(ovalFields(placed), { centreX: 30, centreY: 40, width: 20, height: 10, angle: -160 });
  assert.deepEqual(ovalFields(nudgeOval(placed, 1, -1, true)), { centreX: 40, centreY: 30, width: 20, height: 10, angle: -160 });
  const grad = gradientLayer('g');
  assert.ok(grad.ok);
  const moved = withGradientFields(grad.mask, { startY: 5, endY: 70 });
  assert.deepEqual(gradientFields(moved), { startX: 50, startY: 5, endX: 50, endY: 70 });
  assert.equal(ovalFields(grad.mask), null);
});

test('pencil pressure scales the brush; a mouse draws at the chosen size', () => {
  assert.equal(radiusForPressure(0.1, 0.5, false), 0.1);
  assert.ok(radiusForPressure(0.1, 0.1, true) < radiusForPressure(0.1, 1, true));
  assert.equal(radiusForPressure(0.1, 0, true), 0.1, 'a pen reporting no pressure (hover) draws at the chosen size');
  const pressing = Array.from({ length: 20 }, (_, i) => ({ x: i / 20, y: 0.5, pressure: i / 19 }));
  const strokes = strokesFromPoints(pressing, 0.1, false, false, true);
  assert.ok(strokes.length > 1, 'a pressure ramp splits into strokes of growing size');
  assert.ok(strokes[0].radius < strokes[strokes.length - 1].radius);
  // Pieces join: each starts where the last ended.
  for (let i = 1; i < strokes.length; i += 1) {
    const prev = strokes[i - 1].points;
    assert.deepEqual(strokes[i].points.slice(0, 2), prev.slice(-2));
  }
  assert.equal(strokesFromPoints(pressing, 0.1, false, false, false).length, 1);
  const erase = strokesFromPoints([{ x: 0.2, y: 0.2 }], 0.1, true, false);
  assert.equal(erase[0].erase, true);
});

test('words never mention eyes', () => {
  for (const words of Object.values(V3_MASK_WORDS_EN)) assert.doesNotMatch(words, /\beyes?\b/i);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { cropResize, noisy, rendered, syntheticScene } from './styleCalibration.fixtures';
import { findCrop, pairSamples, type Rgba8 } from './styleAlign';
import {
  FIT_KEYS, aggregate, cameraName, fitPair, isFit, parsePairSamples, priorSamples, summaryNotes,
  type PairFit, type StylePairSamples,
} from './styleCalibration';
import { EMPTY_STYLE, MIN_EXAMPLES, leaningFor, parseStyle, priorPhotos, recordOutcome, removePriors, seedPriors, styleCameraKey } from './editStyle';
import type { PhotoEdit } from './photoEdits';

const meta = { id: 'abcdef12', camera: { make: 'NIKON CORPORATION', model: 'NIKON Z 8' }, iso: 400, editor: 'lightroom', pairedBy: 'same-folder' as const };
const scene = syntheticScene(640, 427, 3);
const whole = { x: 0, y: 0, w: 1, h: 1 };

test('a known recipe is recovered in Kestrel slider units, also through a crop and resize', () => {
  const recipe = { exposure: 0.8, warmth: 0.2, colour: 0.1, contrast: 0.3, shadows: 0.3, tint: -0.1 };
  for (const [crop, width] of [[whole, 640], [{ x: 0.1, y: 0.15, w: 0.7, h: 0.7 }, 360]] as const) {
    const final = noisy(cropResize(rendered(scene, recipe), crop, width));
    const fit = fitPair(pairSamples(scene, final, meta));
    assert.ok(isFit(fit), JSON.stringify(fit));
    for (const key of FIT_KEYS) {
      const want = (recipe as Record<string, number>)[key] ?? 0;
      assert.ok(Math.abs(fit.recipe[key] - want) <= 0.1, `${key}: ${fit.recipe[key]} vs ${want}`);
    }
    for (const k of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(fit.crop[k] - crop[k]) < 0.01, `crop ${k}`);
    assert.ok(fit.rmse < 3 && fit.rmse < fit.rmseNeutral, `rmse ${fit.rmse}`);
  }
});

test('black-and-white conversions, heavy local edits and other pictures are left out with a reason', () => {
  const bw = rendered(scene, { exposure: 0, warmth: 0, colour: -2 });
  assert.deepEqual(fitPair(pairSamples(scene, bw, meta)), { id: meta.id, reason: 'black-and-white' });

  const local = rendered(scene, { exposure: 0.3, warmth: 0, colour: 0 });
  // A brushed-in brightening over the left third only.
  for (let y = 0; y < local.height; y += 1) for (let x = 0; x < local.width / 3; x += 1) {
    const i = (y * local.width + x) * 4;
    for (let c = 0; c < 3; c += 1) local.data[i + c] = Math.min(255, local.data[i + c] * 1.6 + 20);
  }
  assert.equal((fitPair(pairSamples(scene, local, meta)) as { reason: string }).reason, 'heavy-local-edits');

  const other = syntheticScene(640, 427, 99);
  assert.equal((fitPair(pairSamples(scene, other, meta)) as { reason: string }).reason, 'not-aligned');
});

test('the crop search finds a square crop of a 3:2 frame', () => {
  const crop = { x: 0.3, y: 0.05, w: 0.5, h: 0.75 };
  const final = cropResize(scene, crop, 200);
  const match = findCrop(scene, final);
  assert.ok(match.score > 0.7, String(match.score));
  for (const k of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(match.crop[k] - crop[k]) < 0.01, `${k} ${match.crop[k]}`);
});

test('samples are parsed strictly: extra fields, paths and bad values are refused', () => {
  const s = pairSamples(scene, rendered(scene, { exposure: 0.2, warmth: 0, colour: 0 }), meta);
  const round = parsePairSamples(JSON.parse(JSON.stringify(s)));
  assert.ok(round);
  assert.equal(parsePairSamples({ ...s, path: 'C:/photos/a.nef' }), null);
  assert.equal(parsePairSamples({ ...s, camera: { ...s.camera, serial: '123' } }), null);
  assert.equal(parsePairSamples({ ...s, id: '../x' }), null);
  assert.equal(parsePairSamples({ ...s, final: s.final.slice(1) }), null);
});

test('camera names read naturally', () => {
  assert.equal(cameraName('NIKON CORPORATION', 'NIKON Z 8'), 'Nikon Z 8');
  assert.equal(cameraName('Canon', 'Canon EOS R5'), 'Canon EOS R5');
  assert.equal(cameraName('SONY', 'ILCE-7M4'), 'Sony ILCE-7M4');
});

const fakeFit = (camera: string, exposure: number, iso: number, warmth = 0.1): PairFit => ({
  id: 'aaaaaa', camera, iso, editor: 'lightroom', crop: whole, rmse: 1, rmseNeutral: 9, regional: 0.5,
  recipe: { exposure, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, warmth, tint: 0, colour: 0, vibrance: 0 },
});

test('aggregates are robust medians per camera, with ISO bands only when they have enough pairs', () => {
  const fits = [
    ...Array.from({ length: 8 }, (_, i) => fakeFit('Nikon Z 8', 0.75 + (i % 3) * 0.05, 200)),
    ...Array.from({ length: 6 }, () => fakeFit('Nikon Z 8', 1.5, 6400)),
    fakeFit('Nikon Z 8', 4, 200),
    fakeFit('Canon EOS R5', -0.5, 100),
  ];
  const cal = aggregate([...fits, { id: 'b', reason: 'black-and-white' }, { id: 'c', reason: 'black-and-white' }]);
  assert.equal(cal.pairsOffered, 18);
  assert.equal(cal.pairsUsed, 16);
  assert.deepEqual(cal.leftOut, { 'black-and-white': 2 });
  const z8 = cal.cameras[0];
  assert.equal(z8.camera, 'Nikon Z 8');
  assert.equal(z8.pairs, 15);
  assert.equal(z8.sliders.exposure.median, 0.85, 'one wild pair does not drag the median');
  assert.equal(z8.byIso.low?.pairs, 9);
  assert.equal(z8.byIso.high?.pairs, 6);
  assert.equal(z8.byIso.high?.sliders.exposure.median, 1.5);
  assert.equal(z8.confidence, 'medium');
  assert.equal(cal.cameras[1].confidence, 'low');
  const notes = summaryNotes(z8);
  assert.deepEqual(notes.map((n) => [n.key, n.direction]), [['exposure', 'up'], ['warmth', 'up']]);
});

test('library pairs seed the personal style as priors that count half, give way to real edits, and can be removed', () => {
  const fits = Array.from({ length: 10 }, () => fakeFit('Nikon Z 8', 0.9, 400));
  // Auto would have suggested +0.6 exposure; the person went to +0.9, i.e. 1.5 times Auto's change.
  const priors = priorSamples(fits, () => ({ exposure: 0.6 }), 1000);
  assert.equal(priors.length, 10);
  assert.ok(priors.every((p) => p.prior === true && p.key === 'exposure' && p.kept === 1.5));
  let style = seedPriors(EMPTY_STYLE, priors);
  assert.equal(priorPhotos(style), 10);
  const lean = leaningFor(style, 'exposure');
  assert.ok(lean && lean.multiplier > 1.2, JSON.stringify(lean));
  // Fewer than 2 × MIN_EXAMPLES priors alone are not enough to lean (each counts half).
  assert.equal(leaningFor(seedPriors(EMPTY_STYLE, priors.slice(0, MIN_EXAMPLES * 2 - 1)), 'exposure'), null);
  // Stored and read back intact; a malformed prior flag is dropped.
  assert.equal(parseStyle(JSON.parse(JSON.stringify(style))).samples.length, 10);
  assert.equal(parseStyle({ version: 1, samples: [{ ...priors[0], prior: 'yes' }] }).samples.length, 0);
  // Real edits that keep Auto as suggested pull the leaning back.
  const base: PhotoEdit = { exposure: 0, warmth: 0, colour: 0 };
  for (let i = 0; i < 20; i += 1) style = recordOutcome(style, { base, applied: { ...base, exposure: 0.6 }, final: { ...base, exposure: 0.6 }, at: 5000 + i });
  const after = leaningFor(style, 'exposure');
  assert.ok(!after || after.multiplier < lean!.multiplier);
  const cleared = removePriors(style);
  assert.equal(priorPhotos(cleared), 0);
  assert.equal(cleared.samples.length, 20);
});

test('priors carry the same camera key Auto\'s leaning asks with, so they count for that camera only', () => {
  const fit = fitPair(pairSamples(scene, rendered(scene, { exposure: 0.9, warmth: 0, colour: 0 }), meta));
  assert.ok(isFit(fit));
  const z8 = styleCameraKey('Nikon', 'Z 8');
  assert.equal(fit.cameraKey, z8);
  const priors = priorSamples(Array.from({ length: 10 }, () => fit), () => ({ exposure: 0.6 }), 1000);
  assert.ok(priors.every((p) => p.camera === z8));
  const style = seedPriors(EMPTY_STYLE, priors);
  assert.ok(leaningFor(style, 'exposure', { camera: z8 }));
  assert.equal(leaningFor(style, 'exposure', { camera: styleCameraKey('Canon', 'EOS R5') }), null);
});

test('Auto changes too small to learn from, or no Auto at all, give no priors', () => {
  assert.equal(priorSamples([fakeFit('X', 0.5, 100)], () => null).length, 0);
  assert.equal(priorSamples([fakeFit('X', 0.5, 100)], () => ({ exposure: 0.001 })).length, 0);
});

// Keep the type import used.
export type _S = StylePairSamples | Rgba8;

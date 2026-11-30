import assert from 'node:assert/strict';
import test from 'node:test';
import { crossCheck, mapLrPhoto, preferCatalogue, readLrcatLines } from './lrcatStyleMap';
import { NEUTRAL_RECIPE } from './styleCalibration';

test('Lightroom develop values map to Kestrel sliders, clamped, with unknown left unknown', () => {
  const m = mapLrPhoto({ camera: 'NIKON Z 8', iso: 800, develop: { ProcessVersion: '15.4', Exposure2012: 0.4, Contrast2012: 25, Shadows2012: '40', Whites2012: -300, Saturation: 10, WhiteBalance: 'As Shot' } });
  assert.ok('values' in m);
  assert.deepEqual(m.values, { exposure: 1, contrast: 0.25, shadows: 0.4, whites: -2, colour: 0.1, warmth: 0, tint: 0 });
  const custom = mapLrPhoto({ develop: { Exposure2012: 0, WhiteBalance: 'Custom', Temperature: 6100 } });
  assert.ok('values' in custom && custom.values.warmth === undefined, 'a custom white balance is not guessed');
});

test('black and white, local adjustments and old process versions are left out with a reason', () => {
  assert.deepEqual(mapLrPhoto({ develop: { ConvertToGrayscale: true } }), { reason: 'black-and-white' });
  assert.deepEqual(mapLrPhoto({ develop: { has_masks: true } }), { reason: 'local-adjustments' });
  assert.deepEqual(mapLrPhoto({ develop: { ProcessVersion: '5.0' } }), { reason: 'old-process' });
  assert.deepEqual(mapLrPhoto({}), { reason: 'no-develop' });
});

test('JSON lines are read; broken lines are counted, not guessed', () => {
  const r = readLrcatLines('{"camera":"X","develop":{}}\nnot json\n\n{"camera":"Y"}\n');
  assert.equal(r.photos.length, 2);
  assert.equal(r.unreadable, 1);
});

test('the catalogue is preferred only for sliders that agree with the pixel fit', () => {
  const pixels = { ...NEUTRAL_RECIPE, exposure: 1, contrast: 0.2 };
  const both = Array.from({ length: 6 }, () => ({ catalogue: { exposure: 1.1, contrast: 0.9 }, pixels }));
  const checks = crossCheck(both);
  assert.equal(checks.find((c) => c.key === 'exposure')?.agrees, true);
  assert.equal(checks.find((c) => c.key === 'contrast')?.agrees, false);
  const chosen = preferCatalogue({ exposure: 1.1, contrast: 0.9 }, pixels, checks);
  assert.equal(chosen.exposure, 1.1);
  assert.equal(chosen.contrast, 0.2);
  assert.equal(crossCheck(both.slice(0, 4)).find((c) => c.key === 'exposure')?.agrees, false, 'too few pairs to agree');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whiteBalanceGains } from './asShotWhite';
import { balancedSample } from './neutralWhite';
import {
  AS_SHOT_PATCH, KELVIN_SLIDER_MAX, KELVIN_SLIDER_MIN, KELVIN_SLIDER_STEPS, balancePatch, isAsShot, kelvinOf, kelvinPatch,
  kelvinToPosition, pickNeutral, positionToKelvin, roundKelvin, whiteBalanceSource,
} from './whiteBalanceControl';

const LIMITS = { warmth: [-1, 1] as const, tint: [-1, 1] as const };
const shot = { kelvin: 5200, duv: 0.002 };

test('kelvin comes only from a RAW estimate: JPEGs and RAWs without one keep relative warmth', () => {
  assert.equal(whiteBalanceSource(shot), 'raw-estimate');
  assert.equal(whiteBalanceSource(null), 'relative');
  assert.equal(whiteBalanceSource(undefined), 'relative');
  assert.equal(whiteBalanceSource({ kelvin: 900, duv: 0 }), 'relative', 'outside 2,000–25,000 K is not a light to name');
  assert.equal(kelvinOf({ exposure: 0, warmth: 0, colour: 0 }, null), null);
});

test('the kelvin slider is even in mireds, its ends are 2,000 and 12,000 K, and it round-trips', () => {
  assert.equal(kelvinToPosition(KELVIN_SLIDER_MIN), 0);
  assert.equal(kelvinToPosition(KELVIN_SLIDER_MAX), KELVIN_SLIDER_STEPS);
  assert.equal(positionToKelvin(0), 2000);
  assert.equal(positionToKelvin(KELVIN_SLIDER_STEPS), 12000);
  // Even in mireds: the middle of the slider is the middle mired (about 3,430 K), not 7,000 K.
  assert.ok(Math.abs(positionToKelvin(KELVIN_SLIDER_STEPS / 2) - 3430) <= 10);
  for (const k of [2500, 3200, 4300, 5500, 6500, 9000]) assert.ok(Math.abs(positionToKelvin(kelvinToPosition(k)) - k) <= 30, `${k}`);
  assert.equal(kelvinToPosition(40000), KELVIN_SLIDER_STEPS, 'beyond the end sits at the end');
  assert.equal(roundKelvin(5487), 5490);
});

test('the shown temperature is the recipe\'s own against the same estimate, else as shot', () => {
  assert.equal(kelvinOf({ exposure: 0, warmth: 0, colour: 0 }, shot), 5200);
  assert.equal(kelvinOf({ exposure: 0, warmth: 0, colour: 0, whiteBalance: { asShotK: 5200, kelvin: 6100 } }, shot), 6100);
  // Made against another estimate (a decoder change): not this photo's figure, so show as shot.
  assert.equal(kelvinOf({ exposure: 0, warmth: 0, colour: 0, whiteBalance: { asShotK: 4800, kelvin: 6100 } }, shot), 5200);
});

test('setting the temperature back to as shot removes the field; As shot clears Warmth and Tint too', () => {
  assert.deepEqual(kelvinPatch(5200, 5200), { whiteBalance: undefined });
  assert.deepEqual(kelvinPatch(5200, 6003), { whiteBalance: { asShotK: 5200, kelvin: 6000 } });
  assert.deepEqual({ ...AS_SHOT_PATCH }, { whiteBalance: undefined, warmth: 0, tint: 0 });
  assert.equal(isAsShot({ exposure: 1, warmth: 0, colour: 0 }), true);
  assert.equal(isAsShot({ exposure: 0, warmth: 0.2, colour: 0 }), false);
  assert.equal(isAsShot({ exposure: 0, warmth: 0, colour: 0, tint: -0.1 }), false);
  assert.equal(isAsShot({ exposure: 0, warmth: 0, colour: 0, whiteBalance: { asShotK: 5200, kelvin: 4000 } }), false);
  assert.equal(isAsShot(null), true);
});

/** A flat picture of one linear colour, sRGB-encoded as a canvas gives it. */
function flat(linear: [number, number, number], size = 64): Uint8ClampedArray {
  const encode = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  const pixels = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i += 1) pixels.set([encode(linear[0]), encode(linear[1]), encode(linear[2]), 255], i * 4);
  return pixels;
}

test('the eyedropper on a warm grey card under a JPEG makes it neutral with Warmth and Tint', () => {
  const card: [number, number, number] = [0.27, 0.25, 0.23];
  const found = pickNeutral(flat(card), 64, 64, 0.5, 0.5, null, LIMITS);
  assert.equal(found.refused, null);
  assert.ok(found.patch);
  assert.equal(found.limited, false);
  assert.equal(found.patch!.whiteBalance, undefined, 'no kelvin without a RAW estimate');
  assert.ok((found.patch!.warmth ?? 0) < 0, 'a warm card is cooled');
  const out = balancedSample(card, { warmth: found.patch!.warmth!, tint: found.patch!.tint! });
  assert.ok(Math.abs(out[0] - out[2]) < 0.01 && Math.abs(out[1] - (out[0] + out[2]) / 2) < 0.01, `neutral: ${out}`);
});

test('the eyedropper on a RAW puts the blue-amber correction in kelvin, against the estimate', () => {
  // Grey under light the develop took as 5,200 K that was really warmer: what 3,800 K looks like at 5,200 K.
  const g = whiteBalanceGains(5200, 3800);
  const card: [number, number, number] = [0.2 / g[0], 0.2 / g[1], 0.2 / g[2]];
  const found = balancePatch(card, shot, LIMITS);
  const wb = found.patch!.whiteBalance!;
  assert.equal(wb.asShotK, 5200);
  assert.ok(Math.abs(wb.kelvin - 3800) <= 20, `kelvin ${wb.kelvin}`);
  assert.equal(found.patch!.warmth, 0);
  assert.ok(Math.abs(found.patch!.tint ?? 0) < 0.05);
});

test('a clipped, black or missed spot changes nothing and says it could not be read', () => {
  assert.equal(pickNeutral(flat([1, 1, 1]), 64, 64, 0.5, 0.5, shot, LIMITS).refused, 'unreadable');
  assert.equal(pickNeutral(flat([0, 0, 0]), 64, 64, 0.5, 0.5, shot, LIMITS).refused, 'unreadable');
  assert.equal(pickNeutral(flat([0.2, 0.2, 0.2]), 64, 64, 1.2, 0.5, shot, LIMITS).refused, 'unreadable');
});

test('a strong cast beyond the sliders is kept inside them and said to be limited', () => {
  const found = balancePatch([0.6, 0.2, 0.05], null, LIMITS);
  assert.equal(found.limited, true);
  assert.ok(found.patch!.warmth! >= -1 && found.patch!.warmth! <= 1);
  assert.ok(found.patch!.tint! >= -1 && found.patch!.tint! <= 1);
});

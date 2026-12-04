import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adviceStep, explainLight, linearLuminance, subjectStops } from './explainEdit';
import { photoChecks } from './photoChecks';

const LOOK = { highlight: 0.005, subjectClip: 0.002, shadow: 0.02 };
/** A flat picture with an optional square patch (fractions) of another grey. */
function picture(bg: number, patch?: { value: number; x: number; y: number; w: number; h: number }, size = 64) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let p = 0; p < size * size; p += 1) {
    const x = (p % size) / size, y = Math.floor(p / size) / size;
    const inside = patch && x >= patch.x && x < patch.x + patch.w && y >= patch.y && y < patch.y + patch.h;
    const v = inside ? patch.value : bg;
    data.set([v, v, v, 255], p * 4);
  }
  return { data, width: size, height: size };
}

test('linear luminance: sRGB 118 is close to mid-grey 18%', () => {
  assert.ok(Math.abs(linearLuminance(118, 118, 118) - 0.18) < 0.01);
});

test('dark subject: the stops are measured from the box, and the step never exceeds the measured headroom', () => {
  // Subject at sRGB 30 (linear ~0.013, ~3.8 stops under mid-grey); the frame tops out at sRGB 200 (~1.2 stops headroom).
  const proxy = picture(200, { value: 30, x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  const box = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
  const s = subjectStops(proxy, box)!;
  assert.ok(Math.abs(s.below - Math.log2(0.18 / linearLuminance(30, 30, 30))) < 1e-6);
  const advice = explainLight({ proxy, subject: box, highlights: 0, shadows: 0, subjectClip: 0 }, LOOK)!;
  assert.equal(advice.key, 'explainSubjectDark');
  assert.equal(advice.field, 'exposure');
  assert.equal(advice.values.stops, Math.round(s.below * 10) / 10);
  assert.ok(advice.delta <= s.headroom + 0.05 && advice.delta > 0);
});

test('clipped highlights and shadows: the measured share is said, one slider moves', () => {
  const proxy = picture(128);
  const hi = explainLight({ proxy, subject: null, highlights: 0.12, shadows: 0, subjectClip: null }, LOOK)!;
  assert.deepEqual([hi.key, hi.field, hi.values.share], ['explainHighlights', 'highlights', 0.12]);
  assert.ok(hi.delta < 0);
  const lo = explainLight({ proxy, subject: null, highlights: 0, shadows: 0.05, subjectClip: null }, LOOK)!;
  assert.deepEqual([lo.key, lo.field, lo.values.share], ['explainShadows', 'shadows', 0.05]);
  const subj = explainLight({ proxy, subject: null, highlights: 0.001, shadows: 0, subjectClip: 0.01 }, LOOK)!;
  assert.equal(subj.key, 'explainSubjectClipped');
});

test('unknown stays unknown: no subject and nothing clipped gives no advice; a pure-black subject is not measured', () => {
  assert.equal(explainLight({ proxy: picture(128), subject: null, highlights: 0, shadows: 0, subjectClip: null }, LOOK), null);
  assert.equal(subjectStops(picture(128, { value: 0, x: 0, y: 0, w: 0.5, h: 0.5 }), { x: 0, y: 0, w: 0.5, h: 0.5 }), null);
});

test('the step adds to the current slider value and stays inside its limits (one recipe patch, one Undo)', () => {
  assert.deepEqual(adviceStep({ field: 'highlights', delta: -0.5 }, { exposure: 0, warmth: 0, colour: 0, highlights: -1.8 }), { highlights: -2 });
  assert.deepEqual(adviceStep({ field: 'exposure', delta: 0.7 }, { exposure: 0.3, warmth: 0, colour: 0 }), { exposure: 1 });
});

test('photoChecks: the Light "look" line carries the advice; an "ok" line does not', () => {
  const dark = photoChecks({ proxy: picture(200, { value: 20, x: 0.25, y: 0.25, w: 0.5, h: 0.5 }), subject: { box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, confidence: 'high' } })[1];
  assert.equal(dark.status, 'look');
  assert.equal(dark.advice?.key, 'explainSubjectDark');
  const fine = photoChecks({ proxy: picture(128) })[1];
  assert.equal(fine.status, 'ok');
  assert.equal(fine.advice, undefined);
});

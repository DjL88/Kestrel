import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_EDIT } from './photoEdits';
import { validMasks } from './maskTypes';
import { estimateSky, measureSkyClip, planSkyFix, shareWords, SKY_FIX_WORDS_EN, type Rgb16 } from './clippedSky';

const CLIP = 60000;
const SHOWN = 40000;

/**
 * A synthetic 100 × 100 frame: a sky in the top half (blue-ish), dark ground below. In the sky, set counts of pixels:
 * recoverable (above shown white, below the sensor clip), rebuildable (red and green at the clip, blue below) and blown
 * (all three at the clip).
 */
function frame(recoverable: number, rebuildable: number, blown: number): Rgb16 {
  const width = 100, height = 100;
  const data = new Uint16Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 3;
    if (y < 50) { data[i] = 26000; data[i + 1] = 30000; data[i + 2] = 36000; } else { data[i] = 5000; data[i + 1] = 6000; data[i + 2] = 4000; }
  }
  let at = 0;
  const put = (n: number, rgb: [number, number, number]) => {
    for (let k = 0; k < n; k += 1, at += 1) {
      const i = at * 3; // the first rows: inside the sky
      data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2];
    }
  };
  put(recoverable, [50000, 52000, 55000]);
  put(rebuildable, [CLIP, CLIP, 50000]);
  put(blown, [CLIP, CLIP, CLIP]);
  return { data, width, height };
}

test('the three groups add up to what looks white, as shares of the sky and of the frame', () => {
  const report = measureSkyClip({ picture: frame(210, 65, 25), sensorClip: CLIP, shownWhite: SHOWN })!;
  assert.equal(report.scope, 'sky-approximate');
  assert.equal(report.areaShare, 0.5);
  assert.equal(report.shares.recoverable, 210 / 5000);
  assert.equal(report.shares.rebuildable, 65 / 5000);
  assert.equal(report.shares.blown, 25 / 5000);
  assert.equal(report.shares.looksWhite, 300 / 5000);
  assert.equal(report.ofFrame.looksWhite, 300 / 10000);
  assert.ok(report.headroomEv > 0.4 && report.headroomEv < 0.5, `headroom ${report.headroomEv}`);
  assert.ok(report.blownMap.cells.some((v) => v > 0), 'the blown pixels are on the hatch map');
  assert.equal(shareWords(report.shares.looksWhite), '6%');
  assert.equal(shareWords(report.shares.recoverable), '4.2%');
  assert.equal(shareWords(report.shares.rebuildable), '1.3%');
  assert.equal(shareWords(report.shares.blown), '0.5%');
});

test('a given sky region is used as it is', () => {
  const picture = frame(100, 0, 0);
  const region = new Float32Array(100 * 100).fill(0);
  for (let i = 0; i < 1000; i += 1) region[i] = 1; // the top ten rows only
  const report = measureSkyClip({ picture, sensorClip: CLIP, shownWhite: SHOWN, region })!;
  assert.equal(report.scope, 'sky');
  assert.equal(report.areaShare, 0.1);
  assert.equal(report.shares.recoverable, 0.1);
});

test('no sky found: the whole frame is measured and said as the frame', () => {
  const width = 40, height = 40;
  const data = new Uint16Array(width * height * 3).fill(3000);
  for (let i = 0; i < 30; i += 1) data[(20 * width + i) * 3] = 65535; // a clipped red line in the middle of dark ground
  const report = measureSkyClip({ picture: { data, width, height } })!;
  assert.equal(report.scope, 'frame');
  assert.equal(report.shares.looksWhite, 30 / 1600);
  assert.equal(report.shares.rebuildable, 30 / 1600, 'one channel at the clip: rebuildable, not blown');
});

test('the sky estimate stays out of a dark ground and a bright warm wall not joined to the top', () => {
  const picture = frame(0, 0, 0);
  for (let y = 70; y < 90; y += 1) for (let x = 10; x < 30; x += 1) {
    const i = (y * 100 + x) * 3;
    picture.data[i] = 60000; picture.data[i + 1] = 50000; picture.data[i + 2] = 30000;
  }
  const sky = estimateSky(picture, SHOWN);
  assert.equal(sky[10 * 100 + 50], 255);
  assert.equal(sky[80 * 100 + 20], 0);
  assert.equal(sky[95 * 100 + 50], 0);
});

test('an unreadable picture gives no report', () => {
  assert.equal(measureSkyClip({ picture: { data: new Uint16Array(5), width: 2, height: 2 } }), null);
});

test('the fix is recipe changes only: shoulder sized from headroom, rebuild and ease never claimed when not available', () => {
  const report = measureSkyClip({ picture: frame(210, 65, 25), sensorClip: CLIP, shownWhite: SHOWN })!;
  const plan = planSkyFix(report, DEFAULT_EDIT);
  assert.ok(plan.patch.rolloff! >= 0.3 && plan.patch.rolloff! <= 1);
  assert.ok(plan.patch.highlights! < 0);
  assert.deepEqual(plan.steps.map((s) => [s.id, s.applied, s.key]), [
    ['recover', true, 'skyFixRecover'], ['rebuild', false, 'skyFixRebuildNotYet'], ['ease', false, 'skyFixEaseNotYet'], ['darken', true, 'skyFixDarken'],
  ]);
  assert.ok(plan.masks && validMasks(plan.masks));
  const sky = plan.masks!.find((m) => m.kind === 'linear')!;
  assert.equal(sky.edit.exposure, -0.25);
  assert.equal(sky.parts?.[0].mode, 'intersect');
  assert.equal(plan.empty, false);
  // When the develop can, the lines say so, still with nothing invented in the recipe.
  const able = planSkyFix(report, DEFAULT_EDIT, { canRebuild: true, canEaseWhite: true, darken: false });
  assert.deepEqual(able.steps.map((s) => s.key), ['skyFixRecover', 'skyFixRebuildInDevelop', 'skyFixEaseInDevelop']);
  assert.equal(able.masks, null);
});

test('a recipe that already has the shoulder is not changed again', () => {
  const report = measureSkyClip({ picture: frame(210, 0, 0), sensorClip: CLIP, shownWhite: SHOWN })!;
  const plan = planSkyFix(report, { ...DEFAULT_EDIT, rolloff: 1, highlights: -1 }, { darken: false });
  assert.deepEqual(plan.patch, {});
  assert.equal(plan.empty, true);
  assert.equal(plan.steps[0].applied, false);
});

test('only blown: nothing to bring back, never painted', () => {
  const report = measureSkyClip({ picture: frame(0, 0, 50), sensorClip: CLIP, shownWhite: SHOWN })!;
  const plan = planSkyFix(report, DEFAULT_EDIT, { darken: false });
  assert.deepEqual(plan.patch, {});
  assert.deepEqual(plan.steps.map((s) => s.id), ['ease']);
});

test('share words and drafts', () => {
  assert.equal(shareWords(0), '0%');
  assert.equal(shareWords(0.0004), 'less than 0.1%');
  assert.equal(shareWords(0.123), '12%');
  for (const words of Object.values(SKY_FIX_WORDS_EN)) assert.doesNotMatch(words, /\beyes?\b/i);
});

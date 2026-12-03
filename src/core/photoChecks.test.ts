import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECK_STATUS_MARK, PHOTO_CHECK_WORDS_EN, photoChecks, type PhotoChecksInput } from './photoChecks';
import { measureSkyClip } from './clippedSky';

const W = 160, H = 120;
const subject = { box: { x: 0.35, y: 0.3, w: 0.3, h: 0.4 }, confidence: 'high' as const };

/** A frame from a function of (x, y) giving [r, g, b]. */
function picture(fn: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const [r, g, b] = fn(x, y);
    const i = (y * W + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { data, width: W, height: H };
}

/** A soft frame: a slow smooth gradient, no edges anywhere. */
const soft = picture((x, y) => { const v = 90 + x * 0.3 + y * 0.2; return [v, v, v]; });
/** A sharp subject: a fine checker inside the subject box on a soft background. */
const sharpSubject = picture((x, y) => {
  const inside = x >= W * 0.35 && x < W * 0.65 && y >= H * 0.3 && y < H * 0.7;
  if (inside) { const v = (Math.floor(x / 2) + Math.floor(y / 2)) % 2 ? 180 : 70; return [v, v, v]; }
  const v = 100 + x * 0.2; return [v, v, v];
});

test('a uniformly soft frame: Detail on subject low; no subject: not measured', () => {
  const [focus] = photoChecks({ proxy: soft, subject });
  assert.equal(focus.status, 'look');
  assert.equal(focus.line.key, 'checkFocusDetailLow');
  assert.equal(PHOTO_CHECK_WORDS_EN[focus.line.key], 'Detail on subject: low');
  const [none] = photoChecks({ proxy: soft, subject: null });
  assert.equal(none.status, 'unknown');
  assert.equal(PHOTO_CHECK_WORDS_EN[none.line.key], 'Detail on subject: not measured');
  const [unsure] = photoChecks({ proxy: sharpSubject, subject: { ...subject, confidence: 'low' } });
  assert.equal(unsure.line.key, 'checkFocusNotMeasured', 'a low-confidence subject is never measured as the subject');
});

test('a sharp subject: Detail on subject high, sharpest areas marked as dashed squares over it', () => {
  const [focus] = photoChecks({ proxy: sharpSubject, subject, burst: { size: 6, sharpnessRank: 0 } });
  assert.equal(focus.status, 'ok');
  assert.equal(focus.line.key, 'checkFocusDetailHigh');
  assert.deepEqual(focus.notes[0], { key: 'checkFocusSharpestInBurst', values: { size: 6 } });
  const grid = focus.evidence!;
  assert.equal(grid.style, 'dashed-squares');
  const marked = [...grid.cells.keys()].filter((i) => grid.cells[i] > 0);
  assert.ok(marked.length > 0);
  for (const i of marked) {
    const gx = (i % grid.w + 0.5) / grid.w, gy = (Math.floor(i / grid.w) + 0.5) / grid.h;
    assert.ok(gx > 0.3 && gx < 0.7 && gy > 0.25 && gy < 0.75, `marked cell outside the subject: ${gx}, ${gy}`);
  }
});

test('noise is not detail: a noisy flat subject with its noise measured is not "high"', () => {
  let seed = 3;
  const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const noisy = picture(() => { const v = 120 + (random() - 0.5) * 2 * 6 * Math.sqrt(3); return [v, v, v]; });
  const [focus] = photoChecks({ proxy: noisy, subject, measures: { noise: 6 } });
  assert.notEqual(focus.line.key, 'checkFocusDetailHigh');
});

test('without a picture, focus falls back to the measured focus sharpness', () => {
  assert.equal(photoChecks({ subject, measures: { focusSharpness: 0.7 } })[0].line.key, 'checkFocusDetailHigh');
  assert.equal(photoChecks({ subject, measures: { focusSharpness: 0.1 } })[0].line.key, 'checkFocusDetailLow');
  assert.equal(photoChecks({ subject })[0].status, 'unknown');
});

test('a clipped frame: Light says how much in words, with hatched evidence', () => {
  // The top 5% of rows clipped to white, away from the subject.
  const clipped = picture((x, y) => (y < H * 0.05 ? [255, 255, 255] : [110, 110, 110]));
  const [, light] = photoChecks({ proxy: clipped, subject });
  assert.equal(light.status, 'look');
  assert.equal(light.line.key, 'checkLightHighlightsClipped');
  assert.equal(light.line.values?.share, '5%');
  assert.equal(PHOTO_CHECK_WORDS_EN[light.line.key].replace('{share}', String(light.line.values?.share)), 'Highlights: 5% clipped');
  assert.equal(light.evidence?.style, 'hatched');
  assert.ok(light.evidence!.cells[0] > 0, 'the clipped top is hatched');
  assert.equal(light.evidence!.cells[light.evidence!.cells.length - 1], 0);
});

test('a clipped subject comes first', () => {
  const hot = picture((x, y) => (x >= W * 0.4 && x < W * 0.5 && y >= H * 0.4 && y < H * 0.5 ? [255, 250, 240] : [110, 110, 110]));
  const [, light] = photoChecks({ proxy: hot, subject });
  assert.equal(light.line.key, 'checkLightSubjectClipped');
});

test('a well exposed frame is fine; with no picture or measures, not measured', () => {
  const [, light] = photoChecks({ proxy: sharpSubject, subject });
  assert.equal(light.status, 'ok');
  assert.equal(light.line.key, 'checkLightOkSubject');
  assert.equal(photoChecks({})[1].status, 'unknown');
  assert.equal(photoChecks({ measures: { clippedHighlights: 0.02 } })[1].line.values?.share, '2%');
});

test('a measured clipped sky makes Light offer the Fix', () => {
  const width = 50, height = 50;
  const data = new Uint16Array(width * height * 3);
  for (let p = 0; p < width * height; p += 1) {
    const top = p < width * 25;
    data[p * 3] = top ? 30000 : 4000; data[p * 3 + 1] = top ? 34000 : 5000; data[p * 3 + 2] = top ? 40000 : 3000;
  }
  for (let p = 0; p < 100; p += 1) data.fill(65535, p * 3, p * 3 + 3);
  const sky = measureSkyClip({ picture: { data, width, height }, shownWhite: 50000 });
  const [, light] = photoChecks({ sky, proxy: sharpSubject });
  assert.equal(light.action, 'skyFix');
  assert.equal(light.line.key, 'checkLightSkyClippedApprox');
  assert.equal(light.line.values?.share, '8%');
  assert.equal(light.notes[0].key, 'checkLightBlownInCamera');
});

test('colour: neutral greys look natural; a clear warm cast in the greys is worth a look', () => {
  const [, , natural] = photoChecks({ proxy: sharpSubject });
  assert.equal(natural.status, 'ok');
  assert.equal(natural.line.key, 'checkColourNatural');
  const warm = picture((x) => { const v = 90 + (x % 40) * 3; return [v + 22, v, v - 26]; });
  const [, , cast] = photoChecks({ proxy: warm });
  assert.ok(cast.line.key === 'checkColourCast' || cast.notes.some((n) => n.key === 'checkColourSlightCast'), JSON.stringify(cast));
  assert.equal(photoChecks({})[2].status, 'unknown');
});

test('always Focus, Light, Colour; every status has an icon and a word; no word says eye', () => {
  const checks = photoChecks({ proxy: soft, subject } as PhotoChecksInput);
  assert.deepEqual(checks.map((c) => c.id), ['focus', 'light', 'colour']);
  for (const mark of Object.values(CHECK_STATUS_MARK)) assert.ok(mark.icon && PHOTO_CHECK_WORDS_EN[mark.wordKey]);
  for (const [key, words] of Object.entries(PHOTO_CHECK_WORDS_EN)) {
    assert.doesNotMatch(words, /\beyes?\b/i, key);
    assert.doesNotMatch(key, /eye/i, key);
  }
  // Every key the checks can return has a draft.
  const used = [soft, sharpSubject].flatMap((proxy) => photoChecks({ proxy, subject, burst: { size: 3, sharpnessRank: 0 } }))
    .flatMap((c) => [c.line.key, ...c.notes.map((n) => n.key), c.evidence?.legendKey ?? 'checkStatusOk']);
  for (const key of used) assert.ok(PHOTO_CHECK_WORDS_EN[key], key);
});

test('the Colour check names the main measured colours, in area order, including neutrals', () => {
  const proxy = picture((x) => x < 96 ? [170, 16, 22] : x < 144 ? [24, 151, 32] : [115, 115, 115]);
  const colour = photoChecks({ proxy })[2];
  assert.deepEqual(colour.palette?.map(({ family, share }) => [family, share]), [['red', 0.6], ['green', 0.3], ['grey', 0.1]]);
  const noProxy = photoChecks({})[2];
  assert.equal(noProxy.palette, undefined);
  assert.equal(noProxy.status, 'unknown');
});

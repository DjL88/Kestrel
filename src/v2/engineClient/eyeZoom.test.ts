import test from 'node:test';
import assert from 'node:assert/strict';
import { adviceFocus } from '../ui/utils/adviceFocus';
import { adviceSubject, cameraFocusPoint, chooseActualFocus, chooseZoomFocus, cropWeights, detectorBoxToPicture, eyeOnPicture, focusPoint, focusZoom, padBox, pictureToScreen, sharedZoomFocus, subjectBox } from './eyeZoom';

const rect = { left: 100, top: 50, width: 400, height: 400 };

test('pictureToScreen maps a fill picture straight across its element', () => {
  assert.deepEqual(pictureToScreen({ x: 0.25, y: 0.5 }, { width: 800, height: 400 }, rect, 'fill'), { x: 200, y: 250 });
});

test('pictureToScreen allows for the bars of a contained picture', () => {
  // 800×400 in a 400×400 box: drawn 400×200, 100 px bar above and below.
  assert.deepEqual(pictureToScreen({ x: 0.5, y: 0 }, { width: 800, height: 400 }, rect, 'contain'), { x: 300, y: 150 });
});

test('pictureToScreen allows for the cropped edges of a covering picture, and refuses a point that is cropped away', () => {
  // 800×400 covering a 400×400 box: drawn 800×400, 200 px cut off each side.
  assert.deepEqual(pictureToScreen({ x: 0.5, y: 0.5 }, { width: 800, height: 400 }, rect, 'cover'), { x: 300, y: 250 });
  assert.equal(pictureToScreen({ x: 0.1, y: 0.5 }, { width: 800, height: 400 }, rect, 'cover'), null);
});

test('pictureToScreen refuses nonsense input rather than guessing', () => {
  assert.equal(pictureToScreen({ x: 1.5, y: 0.5 }, { width: 800, height: 400 }, rect, 'fill'), null);
  assert.equal(pictureToScreen({ x: 0.5, y: 0.5 }, { width: 0, height: 400 }, rect, 'fill'), null);
  assert.equal(pictureToScreen({ x: Number.NaN, y: 0.5 }, { width: 800, height: 400 }, rect, 'fill'), null);
});

const gridOf = (w: number, h: number, on: (x: number, y: number) => boolean) => {
  let raw = '';
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) raw += String.fromCharCode(on(x, y) ? 255 : 0);
  return { w, h, data: btoa(raw) };
};

test('subjectBox reads the sure cells of a subject grid as a box across the picture', () => {
  const box = subjectBox(gridOf(10, 8, (x, y) => x >= 6 && x <= 8 && y >= 2 && y <= 5));
  assert.deepEqual(box, { x: 0.6, y: 0.25, width: 0.3, height: 0.5 });
  assert.equal(subjectBox(gridOf(10, 8, () => false)), null);
  assert.equal(subjectBox({ w: 4, h: 4, data: btoa('short') }), null);
});

test('Zoom to eye goes to the eye (an unsure one marked so), else the subject, else the centre', () => {
  const subject = { x: 0.6, y: 0.2, width: 0.3, height: 0.4 };
  assert.deepEqual(chooseZoomFocus({ x: 0.8, y: 0.3, radius: 0.01, confidence: 'likely' }, subject), { kind: 'eye', x: 0.8, y: 0.3, sure: true });
  // A possible eye is still where Zoom to eye goes, but it is not sure: the note says to check it.
  assert.deepEqual(chooseZoomFocus({ x: 0.8, y: 0.3, radius: 0.01, confidence: 'possible' }, subject), { kind: 'eye', x: 0.8, y: 0.3, sure: false });
  assert.deepEqual(chooseZoomFocus(null, subject), { kind: 'subject', box: subject });
  assert.deepEqual(chooseZoomFocus(null, null), { kind: 'centre' });
  assert.deepEqual(focusPoint({ kind: 'subject', box: subject }), { x: 0.75, y: 0.4 });
  assert.deepEqual(focusPoint({ kind: 'centre' }), { x: 0.5, y: 0.5 });
});

test('focusZoom: eye and centre go to 100%; the subject fills about two thirds of the view, between Fit and 100%', () => {
  const base = { current: 1, actual: 4, pictureOnScreen: { width: 600, height: 400 }, view: { width: 900, height: 600 } };
  assert.equal(focusZoom({ kind: 'eye', x: 0.5, y: 0.5, sure: true }, base), 4);
  assert.equal(focusZoom({ kind: 'camera', x: 0.5, y: 0.5 }, base), 4);
  assert.equal(focusZoom({ kind: 'centre' }, base), 4);
  // A subject 0.3 of the picture each way is 180 × 120 px at Fit, so 3.3× makes it fill two thirds of the view.
  const small = focusZoom({ kind: 'subject', box: { x: 0.4, y: 0.4, width: 0.3, height: 0.3 } }, base);
  assert.ok(Math.abs(small - 3.3) < 1e-9);
  // A subject that already fills the picture stays at Fit; a tiny one stops at 100%.
  assert.equal(focusZoom({ kind: 'subject', box: { x: 0, y: 0, width: 1, height: 1 } }, base), 1);
  assert.equal(focusZoom({ kind: 'subject', box: { x: 0.5, y: 0.5, width: 0.01, height: 0.01 } }, base), 4);
  // Measured while already zoomed in: the same subject gives the same target.
  const zoomed = focusZoom({ kind: 'subject', box: { x: 0.4, y: 0.4, width: 0.3, height: 0.3 } }, { ...base, current: 2, pictureOnScreen: { width: 1200, height: 800 } });
  assert.ok(Math.abs(zoomed - small) < 1e-9);
});

test('100% goes to the camera AF point, else a sure eye, else the subject, else the centre', () => {
  const subject = { kind: 'subject' as const, box: { x: 0.6, y: 0.2, width: 0.2, height: 0.2 } };
  const sureEye = { kind: 'eye' as const, x: 0.7, y: 0.25, sure: true };
  assert.deepEqual(chooseActualFocus({ x: 0.3, y: 0.6 }, sureEye), { kind: 'camera', x: 0.3, y: 0.6 });
  assert.deepEqual(chooseActualFocus(null, sureEye), sureEye);
  assert.deepEqual(chooseActualFocus(null, subject), subject);
  // An unsure eye is fine for Zoom to eye, which says so, but 100% does not trust it: it goes to the subject instead.
  assert.deepEqual(chooseActualFocus(null, { ...sureEye, sure: false }, subject.box), subject);
  assert.deepEqual(chooseActualFocus(null, { ...sureEye, sure: false }), { kind: 'centre' });
  assert.deepEqual(chooseActualFocus(null, null), { kind: 'centre' });
  assert.deepEqual(focusPoint({ kind: 'camera', x: 0.3, y: 0.6 }), { x: 0.3, y: 0.6 });
});

test('cameraFocusPoint is the middle of the AF area, and never guesses on a turned portrait picture', () => {
  const area = { x: 0.2, y: 0.4, width: 0.1, height: 0.2 };
  const point = cameraFocusPoint(area, { width: 6000, height: 4000 });
  assert.ok(point && Math.abs(point.x - 0.25) < 1e-9 && Math.abs(point.y - 0.5) < 1e-9);
  assert.equal(cameraFocusPoint(area, { width: 4000, height: 6000 }), null);
  assert.equal(cameraFocusPoint(undefined, { width: 6000, height: 4000 }), null);
  assert.equal(cameraFocusPoint(area, null), null);
  assert.equal(cameraFocusPoint({ x: 1.2, y: 0, width: 0.1, height: 0.1 }, { width: 6000, height: 4000 }), null);
});

test('padBox grows a box within the picture, and cropWeights reads the subject grid for that crop', () => {
  const padded = padBox({ x: 0.1, y: 0.5, width: 0.2, height: 0.4 }, 0.5);
  assert.ok(Math.abs(padded.x - 0) < 1e-9 && Math.abs(padded.y - 0.3) < 1e-9);
  assert.ok(Math.abs(padded.width - 0.4) < 1e-9 && Math.abs(padded.height - 0.7) < 1e-9);
  // Subject in the right half of a 4×2 grid; a crop of the middle half sees subject on its right side only.
  const grid = gridOf(4, 2, (x) => x >= 2);
  const weights = cropWeights(grid, { x: 0.25, y: 0, width: 0.5, height: 1 }, 4, 2);
  assert.deepEqual(weights && [...weights], [0, 0, 1, 1, 0, 0, 1, 1]);
  assert.equal(cropWeights({ w: 4, h: 4, data: btoa('short') }, { x: 0, y: 0, width: 1, height: 1 }, 2, 2), null);
});

test('detectorBoxToPicture turns the detector\'s pixels into fractions, kept inside the picture', () => {
  assert.deepEqual(detectorBoxToPicture({ x: 100, y: 50, w: 200, h: 100 }, 0.8, 400, 200), { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
  const edge = detectorBoxToPicture({ x: -40, y: 150, w: 200, h: 100 }, 0.8, 400, 200)!;
  assert.deepEqual(edge, { x: 0, y: 0.75, width: 0.4, height: 0.25 });
});

test('detectorBoxToPicture refuses a doubtful score, damaged numbers or a box that misses the picture', () => {
  assert.equal(detectorBoxToPicture({ x: 10, y: 10, w: 50, h: 50 }, 0.34, 400, 200), null);
  assert.equal(detectorBoxToPicture({ x: 10, y: 10, w: 50, h: 50 }, Number.NaN, 400, 200), null);
  assert.equal(detectorBoxToPicture({ x: Number.NaN, y: 10, w: 50, h: 50 }, 0.8, 400, 200), null);
  assert.equal(detectorBoxToPicture({ x: 10, y: 10, w: 0, h: 50 }, 0.8, 400, 200), null);
  assert.equal(detectorBoxToPicture({ x: 500, y: 10, w: 50, h: 50 }, 0.8, 400, 200), null);
  assert.equal(detectorBoxToPicture(null, 0.8, 400, 200), null);
  assert.equal(detectorBoxToPicture({ x: 10, y: 10, w: 50, h: 50 }, 0.8, 0, 200), null);
});

test('detectorBoxToPicture refuses a box that is nearly the whole frame, which is not a subject to search for an eye in', () => {
  assert.equal(detectorBoxToPicture({ x: 0, y: 0, w: 400, h: 200 }, 0.8, 400, 200), null);
  // Running past the edges is kept inside the picture first, and still refused.
  assert.equal(detectorBoxToPicture({ x: -20, y: -10, w: 440, h: 220 }, 0.8, 400, 200), null);
  // 0.95 × 0.95 (about 0.90 of the frame) is kept; 0.96 × 0.96 (about 0.92, just over the bar) is refused.
  assert.ok(detectorBoxToPicture({ x: 10, y: 5, w: 380, h: 190 }, 0.8, 400, 200));
  assert.equal(detectorBoxToPicture({ x: 8, y: 4, w: 384, h: 192 }, 0.8, 400, 200), null);
});

test('eyeOnPicture puts a crop\'s eye back on the whole picture, and without subject weights never says more than possible', () => {
  const region = { x: 0.5, y: 0.2, width: 0.25, height: 0.5 };
  const eye = { x: 0.4, y: 0.6, radius: 0.02, confidence: 'likely' as const };
  assert.deepEqual(eyeOnPicture(eye, region, true), { x: 0.6, y: 0.5, radius: 0.005, confidence: 'likely' });
  assert.equal(eyeOnPicture(eye, region, false)!.confidence, 'possible');
  assert.equal(eyeOnPicture(null, region, true), null);
  // A 'possible' eye is shown as "check it", so Zoom to eye never says "Zoomed to the eye." for a box-only find.
  const focus = chooseZoomFocus(eyeOnPicture(eye, region, false), region);
  assert.equal(focus.kind === 'eye' && focus.sure, false);
  // Given one, 100% would not trust it either (it would go to the subject's middle); and it is not given one (below).
  assert.equal(chooseActualFocus(null, focus, region).kind, 'subject');
});

test('adviceSubject gives the colour advice a subject only from the outline, never a detector box alone', () => {
  const box = { x: 0.2, y: 0.2, width: 0.3, height: 0.3 };
  assert.deepEqual(adviceSubject({ kind: 'ready', focus: { kind: 'subject', box }, subject: box, subjectSource: 'outline' }), box);
  assert.equal(adviceSubject({ kind: 'ready', focus: { kind: 'subject', box }, subject: box, subjectSource: 'detectorBox' }), null);
  assert.equal(adviceSubject({ kind: 'ready', focus: { kind: 'centre' }, subject: null, subjectSource: null }), null);
  assert.equal(adviceSubject({ kind: 'unavailable' }), null);
});

test('sharedZoomFocus keeps a detector-box result to Zoom to eye: 100%, zoom-in and the focus ring see nothing found', () => {
  const box = { x: 0.2, y: 0.2, width: 0.3, height: 0.3 };
  const eye = { kind: 'eye' as const, x: 0.3, y: 0.3, sure: false };
  const shown = { width: 800, height: 600 };
  // From the outline: passed on unchanged, so the ring and 100% behave as before.
  const outline = { focus: eye, subject: box, subjectSource: 'outline' as const };
  assert.deepEqual(sharedZoomFocus(outline), { focus: eye, subject: box });
  assert.equal(adviceFocus(undefined, shown, sharedZoomFocus(outline)?.focus ?? null)?.kind, 'eyeMaybe');
  // From a detector box alone: nothing, so no ring is drawn and 100% goes to the middle, exactly as with the preview off.
  for (const focus of [eye, { kind: 'subject' as const, box }]) {
    const fromBox = { focus, subject: box, subjectSource: 'detectorBox' as const };
    assert.equal(sharedZoomFocus(fromBox), null);
    assert.equal(adviceFocus(undefined, shown, sharedZoomFocus(fromBox)?.focus ?? null), null);
    const known = sharedZoomFocus(fromBox);
    assert.equal(chooseActualFocus(null, known?.focus ?? null, known?.subject ?? null).kind, 'centre');
  }
  // The camera's own focus point still wins for 100%, whatever the look-ahead found.
  assert.equal(chooseActualFocus({ x: 0.4, y: 0.5 }, null, null).kind, 'camera');
  assert.equal(sharedZoomFocus(null), null);
  assert.deepEqual(sharedZoomFocus({ focus: { kind: 'centre' }, subject: null, subjectSource: null }), { focus: { kind: 'centre' }, subject: null });
});

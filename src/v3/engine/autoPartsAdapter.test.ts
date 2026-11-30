import assert from 'node:assert/strict';
import test from 'node:test';
import type { PhotoEdit } from '../../core/photoEdits';
import type { Mask } from '../../core/maskTypes';
import {
  autoPartsIn, boxInFrame, cameraMarks, choiceRating, isWholeFrame, isYourChoice, recipeWithParts, sanitiseFraming, sanitisePersisted,
  switchParts, withoutParts,
} from './helpers';

const pair: Mask[] = [
  { id: 'auto-denoise-background', kind: 'radial', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, invert: true, feather: 0.5, edit: { denoiseLuminance: 1 } } as Mask,
  { id: 'auto-denoise', kind: 'radial', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, invert: false, feather: 0.5, edit: { denoiseLuminance: 0.2 } } as Mask,
];
const auto: PhotoEdit = {
  exposure: 1.2, warmth: 0.3, colour: 0, tint: -0.1, shadows: 0.4, highlights: -0.5, rolloff: 0.6, blacks: -0.1,
  contrast: 0.2, vibrance: 0.1, denoiseOwn: 0.8, masks: pair,
};

test('the parts an automatic recipe uses are found in the fixed order', () => {
  assert.deepEqual(autoPartsIn(auto), ['lift', 'highlights', 'cast', 'points', 'finish', 'noise', 'background']);
  assert.deepEqual(autoPartsIn({ exposure: 0, warmth: 0, colour: 0 }), []);
});

test('a switched-off part goes back to neutral and its masks go', () => {
  const off = withoutParts(auto, ['lift', 'background']);
  assert.equal(off.exposure, 0);
  assert.equal(off.shadows, undefined);
  assert.equal(off.warmth, 0.3, 'other parts untouched');
  assert.equal(off.masks, undefined);
  assert.equal(auto.exposure, 1.2, 'the stored automatic recipe is not changed');
});

test('a switched-off part survives a Strength change, and hand changes stay on top unscaled', () => {
  const manual: Partial<PhotoEdit> = { whites: 0.3 };
  for (const strength of [0.25, 0.5, 1]) {
    const recipe = recipeWithParts(auto, strength, manual, ['cast']);
    assert.equal(recipe.warmth, 0, `cast stays off at strength ${strength}`);
    assert.equal(recipe.tint, undefined);
    assert.equal(recipe.whites, 0.3);
    assert.ok(Math.abs(recipe.exposure - 1.2 * strength) < 0.011);
  }
});

test('hand-carried mask lists still lose a switched-off part\'s masks', () => {
  const recipe = recipeWithParts(auto, 1, { masks: [...pair] }, ['background']);
  assert.equal(recipe.masks, undefined);
});

test('switching parts is a set in the fixed order', () => {
  assert.deepEqual(switchParts([], ['noise', 'lift'], false), ['lift', 'noise']);
  assert.deepEqual(switchParts(['lift', 'noise'], ['lift'], true), ['noise']);
  assert.deepEqual(switchParts(undefined, ['bogus' as never], false), []);
});

test('framing is checked and kept inside its ranges; a whole frame is recognised', () => {
  assert.equal(sanitiseFraming(null), null);
  assert.equal(sanitiseFraming({ ratio: 'x', turns: 0, straighten: 0, x: 0.5, y: 0.5 }), null);
  assert.deepEqual(sanitiseFraming({ ratio: 0.8, turns: 5, straighten: 90, x: 2, y: -1, size: 0.5 }),
    { ratio: 0.8, turns: 1, straighten: 45, x: 1, y: 0, size: 0.5 });
  assert.equal(isWholeFrame({ ratio: null, turns: 0, straighten: 0, x: 0.5, y: 0.5 }), true);
  assert.equal(isWholeFrame({ ratio: 0.8, turns: 0, straighten: 0, x: 0.5, y: 0.5 }), false);
});

test('a subject box moves into a plain crop\'s coordinates; a turned or straightened frame drops it', () => {
  const box = { x: 0.5, y: 0.4, w: 0.1, h: 0.2 };
  assert.deepEqual(boxInFrame(box, null, 1000, 800), box);
  // A square crop of 800 × 800 centred: x from 100 to 900.
  const square = boxInFrame(box, { ratio: 1, turns: 0, straighten: 0, x: 0.5, y: 0.5 }, 1000, 800)!;
  assert.ok(Math.abs(square.x - 0.5) < 1e-9 && Math.abs(square.w - 0.125) < 1e-9 && Math.abs(square.y - 0.4) < 1e-9);
  assert.equal(boxInFrame({ x: 0, y: 0, w: 0.05, h: 0.05 }, { ratio: 1, turns: 0, straighten: 0, x: 0.5, y: 0.5 }, 1000, 800), null);
  assert.equal(boxInFrame(box, { ratio: null, turns: 1, straighten: 0, x: 0.5, y: 0.5 }, 1000, 800), null);
});

test('switched-off parts and the frame are stored and read back', () => {
  const read = sanitisePersisted({ recipe: { exposure: 0, warmth: 0, colour: 0 }, off: ['noise', 'bad', 'lift'], framing: { ratio: 1, turns: 0, straighten: 2, x: 0.4, y: 0.5 } });
  assert.deepEqual(read?.off, ['lift', 'noise']);
  assert.deepEqual(read?.framing, { ratio: 1, turns: 0, straighten: 2, x: 0.4, y: 0.5 });
});

test('Your choice: keeps, own stars and camera stars count; a camera reject never does and never decides', () => {
  assert.equal(isYourChoice({ decision: null, rating: 0, exif: {} }), false);
  assert.equal(isYourChoice({ decision: 'keep', rating: 0, exif: {} }), true);
  assert.equal(isYourChoice({ decision: null, rating: 0, exif: { cameraRating: 3 } }), true);
  assert.equal(isYourChoice({ decision: null, rating: 0, exif: { cameraRating: 0 } }), false);
  assert.equal(isYourChoice({ decision: null, rating: 0, exif: { cameraFlag: 'rejected' } }), false);
  assert.equal(isYourChoice({ decision: 'reject', rating: 0, exif: { cameraRating: 5 } }), false, 'the person\'s word wins');
  assert.equal(choiceRating({ rating: 2, exif: { cameraRating: 5 } }), 2);
  assert.equal(choiceRating({ rating: 0, exif: { cameraRating: 4 } }), 4);
  assert.equal(choiceRating({ rating: 0, exif: {} }), 0);
});

test('camera marks: unknown stays absent; -1 is a reject mark, never a rating', () => {
  assert.deepEqual(cameraMarks({}), {});
  assert.deepEqual(cameraMarks({ rating: 0 }), { cameraRating: 0 });
  assert.deepEqual(cameraMarks({ rating: 4 }), { cameraRating: 4 });
  assert.deepEqual(cameraMarks({ rating: 7 }), {});
  assert.deepEqual(cameraMarks({ rejectedByMetadata: true }), { cameraFlag: 'rejected' });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_EDIT, type PhotoEdit } from './photoEdits';
import { createSubjectMask, type Mask, type SubjectGrid } from './maskTypes';
import {
  AUTO_MASK_IDS, AUTO_PARTS, AUTO_PART_REASON_KEYS, AUTO_PART_WORDS_EN, cleanOffParts, partsOnCount, recipeWithParts, recipeWithoutParts,
  setPartOff, splitAutoParts,
} from './autoParts';

const grid: SubjectGrid = { w: 8, h: 8, data: Buffer.from(new Uint8Array(64).fill(128)).toString('base64') };
const back: Mask = { ...createSubjectMask('auto-denoise-background', grid, 'k', 'high'), invert: true, edit: { denoiseLuminance: 0.8 } };
const front: Mask = { ...createSubjectMask('auto-denoise', grid, 'k', 'high'), edit: { denoiseLuminance: 0.2 } };
const subject: Mask = { ...createSubjectMask('auto-subject', grid, 'k', 'high'), edit: { exposure: 0.3 } };
const separation: Mask = { ...createSubjectMask('auto-separation', grid, 'k', 'high'), invert: true, edit: { exposure: -0.3 } };

const auto: PhotoEdit = {
  ...DEFAULT_EDIT, exposure: 1.2, shadows: 0.6, highlights: -0.4, rolloff: 0.5, warmth: -0.2, tint: 0.1,
  blacks: -0.1, whites: 0.1, contrast: 0.2, vibrance: 0.15, denoiseOwn: 0.6, denoise: 0.55, masks: [back, front, subject, separation],
};

test('every part has a reason key and a British English draft', () => {
  for (const id of AUTO_PARTS) assert.ok(AUTO_PART_WORDS_EN[AUTO_PART_REASON_KEYS[id]], id);
  for (const words of Object.values(AUTO_PART_WORDS_EN)) assert.doesNotMatch(words, /\beyes?\b/i);
});

test('splits a full recipe into the nine parts, in order', () => {
  const split = splitAutoParts(auto);
  assert.deepEqual(split.parts.map((p) => p.id), [...AUTO_PARTS]);
  assert.deepEqual(split.parts[0].fields, { exposure: 1.2, shadows: 0.6 });
  assert.deepEqual(split.parts.find((p) => p.id === 'background')!.masks.map((m) => m.id), ['auto-denoise-background', 'auto-denoise']);
  assert.deepEqual(split.kept, {});
});

test('a neutral recipe has no lines', () => {
  assert.deepEqual(splitAutoParts(DEFAULT_EDIT).parts, []);
  assert.equal(partsOnCount(DEFAULT_EDIT, []), 0);
});

test('a field that is not a part is kept, never hidden', () => {
  const split = splitAutoParts({ ...DEFAULT_EDIT, clarity: 0.3 });
  assert.deepEqual(split.kept, { clarity: 0.3 });
  const shown = recipeWithParts({ ...DEFAULT_EDIT, clarity: 0.3 }, 1, AUTO_PARTS);
  assert.equal(shown.clarity, 0.3);
});

test('half a denoise pair is never switched apart', () => {
  const split = splitAutoParts({ ...DEFAULT_EDIT, masks: [front] });
  assert.equal(split.parts.find((p) => p.id === 'background'), undefined);
  assert.deepEqual(split.keptMasks.map((m) => m.id), ['auto-denoise']);
  assert.deepEqual(recipeWithoutParts({ ...DEFAULT_EDIT, masks: [front] }, ['background']).masks?.map((m) => m.id), ['auto-denoise']);
});

test('recipeWithParts: full strength, nothing off, equals Auto', () => {
  assert.deepEqual(recipeWithParts(auto, 1, []), recipeWithoutParts(auto, []));
  assert.equal(recipeWithParts(auto, 1, []).exposure, 1.2);
});

test('recipeWithParts: strength 0 is the photo as shot plus hand changes', () => {
  assert.deepEqual(recipeWithParts(auto, 0, [], { contrast: 0.5 }), { ...DEFAULT_EDIT, contrast: 0.5 });
});

test('recipeWithParts: a switched-off part stays off at every strength', () => {
  for (const strength of [0.25, 0.5, 0.8, 1]) {
    const recipe = recipeWithParts(auto, strength, ['lift', 'background']);
    assert.equal(recipe.exposure, 0, `exposure at ${strength}`);
    assert.equal(recipe.shadows, undefined);
    assert.deepEqual(recipe.masks?.map((m) => m.id), ['auto-subject', 'auto-separation']);
    assert.ok((recipe.highlights ?? 0) < 0, 'other parts remain');
  }
});

test('recipeWithParts: strength scales only Auto; hand changes stay exactly', () => {
  const recipe = recipeWithParts(auto, 0.5, ['cast'], { exposure: 0.4, warmth: 0.3 });
  assert.equal(recipe.exposure, 0.4, 'the hand change wins over Auto');
  assert.equal(recipe.warmth, 0.3, 'a hand change on a switched-off part survives');
  assert.equal(recipe.tint ?? 0, 0, 'the switched-off part is neutral');
  assert.equal(recipe.highlights, -0.2, 'Auto at half strength');
  assert.equal(recipe.masks?.find((m) => m.id === 'auto-subject')?.edit.exposure, 0.15);
});

test('a hand change that removes a key removes it', () => {
  const recipe = recipeWithParts(auto, 1, [], { vibrance: undefined });
  assert.equal('vibrance' in recipe, false);
});

test('switch list is clean and ordered', () => {
  assert.deepEqual(cleanOffParts(['subject', 'nonsense', 'lift', 'lift']), ['lift', 'subject']);
  assert.deepEqual(setPartOff(['lift'], 'cast', false), ['lift', 'cast']);
  assert.deepEqual(setPartOff(['lift', 'cast'], 'lift', true), ['cast']);
  assert.equal(partsOnCount(auto, ['lift', 'noise']), 7);
});

test('"Subject stands out" is its own part: switched off alone, its mask goes and the rest stay', () => {
  const split = splitAutoParts(auto);
  assert.deepEqual(split.parts.find((p) => p.id === 'separation')!.masks.map((m) => m.id), ['auto-separation']);
  const recipe = recipeWithParts(auto, 1, ['separation']);
  assert.deepEqual(recipe.masks?.map((m) => m.id), ['auto-denoise-background', 'auto-denoise', 'auto-subject']);
  assert.equal(recipe.exposure, 1.2, 'the lift is untouched');
  assert.equal(recipeWithParts(auto, 0.5, []).masks?.find((m) => m.id === 'auto-separation')?.edit.exposure, -0.15, 'it scales with Strength');
  assert.deepEqual([...AUTO_MASK_IDS].sort(), ['auto-denoise', 'auto-denoise-background', 'auto-separation', 'auto-subject']);
});

test('Auto is never mutated', () => {
  const copy = JSON.parse(JSON.stringify(auto));
  recipeWithParts(auto, 0.3, ['background', 'subject', 'finish'], { exposure: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(auto)), copy);
});

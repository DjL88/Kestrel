import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recipeWithParts } from '../../core/autoParts';
import type { PhotoEdit } from '../../core/photoEdits';
import { DEFAULT_EDIT } from '../../core/photoEdits';
import { autoDraft, autoLines, handChanges, offParts, usedParts } from './autoLines';

const auto = { ...DEFAULT_EDIT, exposure: 0.6, shadows: 0.2, highlights: -0.4, warmth: 0.1, denoiseOwn: 0.7 } as PhotoEdit;

test('Auto lines: one line per part Auto used, in the fixed order, with Auto’s own number', () => {
  const lines = autoLines(auto, undefined);
  assert.deepEqual(lines.map((l) => l.part), ['lift', 'highlights', 'cast', 'noise']);
  assert.deepEqual(lines[0].value, { kind: 'signed', amount: 0.6 });
  assert.deepEqual(lines[1].value, { kind: 'signed', amount: -0.4 });
  assert.deepEqual(lines[3].value, { kind: 'percent', amount: 35 }, 'own denoise 0.7 of 2 is 35%');
  assert.ok(lines.every((l) => l.on), 'on unless the engine says off');
  assert.equal(lines[0].titleKey, 'autoTitleLift');
  assert.equal(lines[0].reasonKey, 'autoPartLift');
  assert.deepEqual(autoLines(null, undefined), []);
});

test('Auto lines: the engine’s switched-off parts read back as off', () => {
  const state = [{ part: 'lift' as const, on: false }, { part: 'cast' as const, on: true }];
  const lines = autoLines(auto, state);
  assert.equal(lines.find((l) => l.part === 'lift')!.on, false);
  assert.deepEqual(offParts(state), ['lift']);
  assert.deepEqual(usedParts(lines), ['lift', 'highlights', 'cast', 'noise']);
});

test('Auto draft: the same recipe the engine renders, hand changes kept on top, switched-off parts left out', () => {
  const hand = { contrast: 0.3 } as Partial<PhotoEdit>;
  const draft = autoDraft(auto, 1, ['lift'], hand);
  assert.equal(draft.exposure ?? 0, 0, 'lift switched off');
  assert.equal(draft.highlights, -0.4);
  assert.equal(draft.contrast, 0.3, 'hand change kept');
  const half = autoDraft(auto, 0.5, [], {});
  assert.ok(Math.abs((half.exposure ?? 0) - 0.3) < 1e-9, 'Strength scales Auto');
});

test('Hand changes: what differs from Auto alone at this strength; a value put back to Auto’s is not a change', () => {
  const current = { ...recipeWithParts(auto, 1, []), contrast: 0.25 } as PhotoEdit;
  assert.deepEqual(handChanges(current, auto, 1, []), { contrast: 0.25 });
  assert.deepEqual(handChanges(recipeWithParts(auto, 1, []), auto, 1, []), {});
  assert.deepEqual(handChanges(null, auto, 1, []), {});
});

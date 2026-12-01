import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_PART_GROUP, cleanParts, DEFAULT_EDIT_PARTS, EDIT_PARTS, FIELD_PART, mergeManual, mergeOff, partOfField } from './editParts';

test('the look is copied by default; the frame, local areas and spot fixes only when ticked', () => {
  assert.deepEqual([...DEFAULT_EDIT_PARTS], ['light', 'colour', 'detail']);
  assert.ok(!DEFAULT_EDIT_PARTS.includes('crop'));
  assert.ok(!DEFAULT_EDIT_PARTS.includes('masks'));
  assert.ok(!DEFAULT_EDIT_PARTS.includes('heal'));
});

test('every recipe field and every Auto switch belongs to one known part', () => {
  for (const [field, part] of Object.entries(FIELD_PART)) assert.ok(EDIT_PARTS.includes(part), `${field} → ${part}`);
  for (const [auto, part] of Object.entries(AUTO_PART_GROUP)) assert.ok(EDIT_PARTS.includes(part), `${auto} → ${part}`);
  assert.equal(partOfField('exposure'), 'light');
  assert.equal(partOfField('warmth'), 'colour');
  assert.equal(partOfField('sharpen'), 'detail');
  assert.equal(partOfField('masks'), 'masks');
  assert.equal(partOfField('heal'), 'heal');
  assert.equal(partOfField('somethingNew'), 'light');
  assert.deepEqual(cleanParts(['crop', 'nonsense', 'light']), ['light', 'crop']);
  assert.deepEqual(cleanParts(null), []);
});

test("copying chosen parts keeps the photo's own changes in the rest", () => {
  const target = { exposure: 0.2, warmth: -0.3, sharpen: 0.5, masks: [] };
  const source = { exposure: 1, contrast: 0.4, warmth: 0.6, clarity: 0.2 };
  assert.deepEqual(mergeManual(target, source, ['light']), { warmth: -0.3, sharpen: 0.5, masks: [], exposure: 1, contrast: 0.4 });
  assert.deepEqual(mergeManual(target, source, ['colour', 'detail']), { exposure: 0.2, masks: [], warmth: 0.6, clarity: 0.2 });
  // The source has no change in a chosen part: the target's goes too (it takes the source's look there).
  assert.deepEqual(mergeManual({ sharpen: 0.5 }, {}, ['detail']), {});
  assert.deepEqual(mergeManual(undefined, undefined, ['light']), {});
});

test("Auto's switches follow their part", () => {
  assert.deepEqual(mergeOff(['cast', 'noise'], ['lift'], ['light']).sort(), ['cast', 'lift', 'noise']);
  assert.deepEqual(mergeOff(['cast', 'noise'], [], ['colour']), ['noise']);
  assert.deepEqual(mergeOff(undefined, ['subject'], ['masks']), ['subject']);
  assert.deepEqual(mergeOff(['subject'], ['subject'], ['light']), ['subject']);
});

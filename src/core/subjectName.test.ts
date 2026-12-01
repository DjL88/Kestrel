import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanSubjectName, modelSubjectName, personSubjectName, resolveSubjectName, sameSubjectName, subjectNameBatch, suggestSubjectNames,
  sureSubjectName, SUBJECT_NAME_MAX,
} from './subjectName';
import { SPECIES_SURE_SHARE } from './subjectKinds';

const puffin = (share: number) => ({ common: 'Atlantic Puffin', scientific: 'Fratercula arctica', share });

test('the name is only ever the name: certainty is kept apart, never "may be" or "probably" in it', () => {
  const unsure = modelSubjectName(puffin(0.6), 'bird');
  assert.deepEqual(unsure, { name: 'Atlantic Puffin', sure: false, source: 'model', scientific: 'Fratercula arctica' });
  assert.doesNotMatch(unsure!.name, /may be|probably|maybe/i);
  assert.equal(modelSubjectName(puffin(SPECIES_SURE_SHARE), 'bird')!.sure, true);
  // Unknown stays unknown: nothing named, an aircraft (no species), a broken share.
  assert.equal(modelSubjectName('unknown', 'bird'), null);
  assert.equal(modelSubjectName(null), null);
  assert.equal(modelSubjectName(puffin(0.99), 'aircraft'), null);
  assert.equal(modelSubjectName(puffin(Number.NaN), 'bird'), null);
});

test("a person's name is sure and theirs, and a model's suggestion never overwrites it", () => {
  assert.deepEqual(personSubjectName('  Spitfire   Mk IX '), { name: 'Spitfire Mk IX', sure: true, source: 'person' });
  assert.equal(personSubjectName('   '), null);
  const model = modelSubjectName(puffin(0.97), 'bird');
  assert.deepEqual(resolveSubjectName('Puffin', model), { name: 'Puffin', sure: true, source: 'person' });
  // A later, surer model run: the person's name still wins.
  assert.deepEqual(resolveSubjectName('Puffin', modelSubjectName(puffin(0.999), 'bird')), { name: 'Puffin', sure: true, source: 'person' });
  // No name of their own: the suggestion, with its certainty.
  assert.deepEqual(resolveSubjectName(null, model), model);
  assert.equal(resolveSubjectName('', null), null);
});

test('names are tidied and cut, never refused', () => {
  assert.equal(cleanSubjectName(' a\n b\t c '), 'a b c');
  assert.equal(cleanSubjectName('x'.repeat(500))!.length, SUBJECT_NAME_MAX);
  assert.equal(cleanSubjectName(undefined), null);
  assert.equal(cleanSubjectName(42 as unknown as string), null);
});

test('only a sure name may name a group; equal names compare equal', () => {
  assert.equal(sureSubjectName(modelSubjectName(puffin(0.6), 'bird')), null);
  assert.equal(sureSubjectName(personSubjectName('Puffin')), 'Puffin');
  assert.equal(sureSubjectName(null), null);
  assert.ok(sameSubjectName(personSubjectName('A'), personSubjectName('A')));
  assert.ok(!sameSubjectName(personSubjectName('A'), modelSubjectName({ common: 'A', scientific: '', share: 0.99 })));
  assert.ok(sameSubjectName(null, undefined));
});

test('one batch of names, and the batch that undoes it exactly', () => {
  const mine: Record<string, string | null> = { p1: null, p2: 'Hurricane', p3: 'Spitfire' };
  const { apply, undo } = subjectNameBatch(['p1', 'p2', 'p3', 'p1'], ' Spitfire ', (id) => mine[id]);
  // p3 already has the name: left out, so the receipt counts real changes only. p1 once.
  assert.deepEqual(apply, [{ id: 'p1', name: 'Spitfire' }, { id: 'p2', name: 'Spitfire' }]);
  assert.deepEqual(undo, [{ id: 'p1', name: null }, { id: 'p2', name: 'Hurricane' }]);
  // Clearing takes off only names that are there.
  assert.deepEqual(subjectNameBatch(['p1', 'p2'], '', (id) => mine[id]).apply, [{ id: 'p2', name: null }]);
});

test('names are suggested as you type: starts first, then shorter, every typed word present, accents ignored', () => {
  const names = ['Atlantic Puffin', 'Tufted Puffin', 'Puffin', 'Supermarine Spitfire', 'Spitfire', 'Common Eider', 'Eurasian Wren', 'Pufin'];
  assert.deepEqual(suggestSubjectNames('puff', names), ['Puffin', 'Tufted Puffin', 'Atlantic Puffin']);
  assert.deepEqual(suggestSubjectNames('spit', names), ['Spitfire', 'Supermarine Spitfire']);
  assert.deepEqual(suggestSubjectNames('tufted puf', names), ['Tufted Puffin']);
  assert.deepEqual(suggestSubjectNames('éider', names), ['Common Eider']);
  assert.deepEqual(suggestSubjectNames('p', names), [], 'one letter offers nothing');
  assert.equal(suggestSubjectNames('i', names.concat(names)).length, 0);
  assert.equal(suggestSubjectNames('in', Array.from({ length: 50 }, (_, i) => `Bin ${i}`)).length, 8);
});

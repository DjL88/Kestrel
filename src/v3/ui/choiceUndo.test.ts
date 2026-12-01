import assert from 'node:assert/strict';
import test from 'node:test';
import type { V3Decision } from '../contract';
import { ChoiceUndo } from './choiceUndo';

// A small engine double: photos with a decision, a pick and stars; setting aside drops the pick, as the engine does.
function fakeEngine(ids: string[]) {
  const photos = ids.map((id) => ({ id, decision: null as V3Decision, picked: false, rating: 0 }));
  const find = (id: string) => photos.find((p) => p.id === id)!;
  const calls: string[] = [];
  return {
    calls,
    snapshot: () => ({ photos }) as never,
    setDecision: (id: string, d: V3Decision) => { calls.push(`decision ${id} ${d}`); const p = find(id); p.decision = d; if (d === 'reject') p.picked = false; },
    setPicked: (id: string, v: boolean) => { calls.push(`picked ${id} ${v}`); find(id).picked = v; },
    setRating: (id: string, r: number) => { calls.push(`rating ${id} ${r}`); find(id).rating = r; },
    get: find,
  };
}

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

test('Choose undo: each action is one step; Undo puts back exactly what was there, Redo does it again', async () => {
  const raw = fakeEngine(['a', 'b', 'c']);
  const undo = new ChoiceUndo(raw);
  const engine = undo.wrap(raw);
  engine.setPicked('a', true); await tick();
  engine.setDecision('a', 'reject'); await tick(); // a set-aside photo is no longer a pick
  assert.equal(raw.get('a').picked, false);
  // One key on a selection of two photos: one step.
  engine.setDecision('b', 'keep'); engine.setDecision('c', 'keep'); engine.setRating('b', 4); await tick();

  assert.equal(undo.undo(), 2, 'the selection step puts back two photos');
  assert.deepEqual([raw.get('b').decision, raw.get('c').decision, raw.get('b').rating], [null, null, 0]);
  assert.equal(undo.undo(), 1);
  assert.equal(raw.get('a').decision, null);
  assert.equal(raw.get('a').picked, true, 'the pick comes back with the decision');
  assert.equal(undo.redo(), 1);
  assert.deepEqual([raw.get('a').decision, raw.get('a').picked], ['reject', false]);
  assert.equal(undo.redo(), 2);
  assert.deepEqual([raw.get('b').decision, raw.get('b').rating], ['keep', 4]);
  assert.equal(undo.redo(), 0, 'nothing more to redo');
});

test('Choose undo: a new choice after an Undo clears Redo; Undo only touches what differs', async () => {
  const raw = fakeEngine(['a']);
  const undo = new ChoiceUndo(raw);
  const engine = undo.wrap(raw);
  engine.setRating('a', 3); await tick();
  assert.equal(undo.undo(), 1);
  engine.setDecision('a', 'keep'); await tick();
  assert.equal(undo.redo(), 0, 'a new choice ends the redo chain');
  raw.calls.length = 0;
  undo.undo();
  assert.deepEqual(raw.calls, ['decision a null'], 'only the decision changed, so only it is put back');
  assert.equal(undo.undo(), 0, 'nothing more to undo');
});

test('Choose undo: everything else on the engine passes straight through', () => {
  const raw = { ...fakeEngine(['a']), other: () => 'through' };
  const engine = new ChoiceUndo(raw).wrap(raw);
  assert.equal(engine.other(), 'through');
});

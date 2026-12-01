import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Engine, V3Photo, V3TaskRequest } from '../contract';
import { applyEditsToPhotos, batchUndone, canUndoBatch, resetBulk, setSubjectForPhotos, undoBatch } from './bulk';

/** A small stand-in engine: names and recipes per photo, one Undo stack per photo, tasks recorded as receipts. */
function fakeEngine(ids: string[]) {
  const names = new Map<string, string | null>(ids.map((id) => [id, null]));
  const recipes = new Map<string, number[]>(ids.map((id) => [id, [0]]));
  const tasks: { id: string; request: V3TaskRequest; notes?: string[] }[] = [];
  const photo = (id: string): V3Photo => ({
    id, name: `${id}.jpg`, size: 1, kind: 'jpeg', stage: 'measured', exif: {}, thumbUrl: null, measures: null, groupId: id, groupRank: 0,
    groupSize: 1, scene: 0, tier: null, decision: null, rating: 0, picked: true, problem: null,
    edit: { status: 'ready', progress: 1, auto: null, recipe: { exposure: recipes.get(id)!.at(-1)!, warmth: 0, colour: 0 }, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: false, pixels: null, message: null },
    subjectName: names.get(id) ? { name: names.get(id)!, sure: true, source: 'person' } : { name: 'Hurricane', sure: false, source: 'model' },
  });
  const engine = {
    snapshot: () => ({ photos: ids.map(photo) }) as unknown as ReturnType<V3Engine['snapshot']>,
    setSubjectNames: (changes: readonly { id: string; name: string | null }[]) => {
      let n = 0;
      for (const { id, name } of changes) if (names.has(id) && names.get(id) !== name) { names.set(id, name); n += 1; }
      return n;
    },
    copyEditTo: (from: string, to: readonly string[], parts?: readonly string[]) => {
      if (!parts?.includes('light')) return 0;
      const value = recipes.get(from)!.at(-1)!;
      let n = 0;
      for (const id of to) { recipes.get(id)!.push(value); n += 1; }
      return n;
    },
    undo: (id: string) => { const stack = recipes.get(id)!; if (stack.length > 1) stack.pop(); },
    startTask: (request: V3TaskRequest) => {
      const id = `j${tasks.length + 1}`;
      const entry: (typeof tasks)[number] = { id, request };
      tasks.push(entry);
      void request.run(() => undefined, new AbortController().signal).then((result) => { entry.notes = result.notes; });
      return id;
    },
  };
  return { engine, names, recipes, tasks };
}

test('Set subject…: one name on every selected photo, marked as theirs, one receipt and one Undo for the batch', async () => {
  resetBulk();
  const { engine, names, tasks } = fakeEngine(['a', 'b', 'c']);
  names.set('c', 'Spitfire');
  const result = setSubjectForPhotos(engine, ['a', 'b', 'c', 'gone'], 'Spitfire');
  assert.equal(result.count, 2, 'c already had the name; a photo no longer here is skipped');
  assert.deepEqual([...names.values()], ['Spitfire', 'Spitfire', 'Spitfire']);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].request.kind, 'batch');
  assert.equal(tasks[0].request.name, 'Subject: Spitfire');
  assert.ok(canUndoBatch(result.jobId!));
  assert.equal(undoBatch(result.jobId!), 2);
  assert.deepEqual([...names.values()], [null, null, 'Spitfire'], 'each photo is back to the name it had');
  assert.ok(batchUndone(result.jobId!));
  assert.equal(undoBatch(result.jobId!), 0, 'a batch is undone once');
  // Nothing to change: no receipt.
  assert.deepEqual(setSubjectForPhotos(engine, ['c'], 'Spitfire'), { count: 0, jobId: null });
  assert.equal(tasks.length, 1);
});

test('Set subject… Undo keeps a name the person typed after the batch', () => {
  resetBulk();
  const { engine, names } = fakeEngine(['plane-1', 'plane-2']);
  const result = setSubjectForPhotos(engine, ['plane-1', 'plane-2'], 'Spitfire');
  assert.equal(result.count, 2);
  // The person overtypes plane-1 in the field after the batch.
  names.set('plane-1', 'Hurricane');
  assert.equal(undoBatch(result.jobId!), 1, 'only plane-2 is still as the batch left it');
  assert.equal(names.get('plane-1'), 'Hurricane', 'the later correction is kept');
  assert.equal(names.get('plane-2'), null);
});

test('Apply edits to selected…: the chosen parts, one receipt, and Undo keeps a later change of the person', async () => {
  resetBulk();
  const { engine, recipes, tasks } = fakeEngine(['src', 'x', 'y']);
  recipes.get('src')!.push(0.7);
  const result = applyEditsToPhotos(engine, 'src', ['src', 'x', 'y'], ['light', 'colour']);
  assert.equal(result.count, 2, 'the source is not copied onto itself');
  assert.equal(recipes.get('x')!.at(-1), 0.7);
  await Promise.resolve();
  assert.deepEqual(tasks[0].notes, ['2 photos changed', 'Parts: Light, Colour']);
  // The person changes y again after the batch: Undo leaves y alone and steps x back.
  recipes.get('y')!.push(0.9);
  assert.equal(undoBatch(result.jobId!), 1);
  assert.equal(recipes.get('x')!.at(-1), 0);
  assert.equal(recipes.get('y')!.at(-1), 0.9);
  // No parts, or nothing that takes them: nothing happens and there is no receipt.
  assert.deepEqual(applyEditsToPhotos(engine, 'src', ['x'], []), { count: 0, jobId: null });
  assert.deepEqual(applyEditsToPhotos(engine, 'src', ['x'], ['detail']), { count: 0, jobId: null });
  assert.equal(tasks.length, 1);
});

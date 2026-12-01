import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Engine, V3Made, V3MergeSource, V3Photo, V3TaskRequest } from '../contract';
import type { CombineOutcome, CombineRequest } from '../../providers/combineOffThread';
import { batchUndone, canUndoBatch, resetBulk, undoBatch, undoneWordsOf } from './bulk';
import { combineSelection, refusalWords, selectionProblem, sourceWords, startCombine } from './combine';
import { T } from './text';

const photo = (id: string, extra: Partial<V3Photo> = {}): V3Photo => ({
  id, name: `${id}.jpg`, size: 10, kind: 'jpeg', stage: 'measured', exif: {}, thumbUrl: null, measures: null, groupId: id, groupRank: 0,
  groupSize: 1, scene: 0, tier: null, decision: null, rating: 0, picked: false, problem: null,
  edit: { status: 'none', progress: 0, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: false, pixels: null, message: null },
  ...extra,
} as V3Photo);

/** A stand-in engine: photos in shoot order, full-size sources by id, made photos added and taken out, tasks run at once. */
function fakeEngine(list: V3Photo[], sourceFails: Record<string, string> = {}) {
  const photos = [...list];
  const made: { id: string; file: File; made: V3Made }[] = [];
  const results: { failed: { id: string; name: string; message: string }[]; notes?: string[] }[] = [];
  const asked: string[] = [];
  let reading = false;
  let finished: Promise<void> = Promise.resolve();
  const engine = {
    snapshot: () => ({ photos: [...photos] }) as unknown as ReturnType<V3Engine['snapshot']>,
    mergeSource: async (id: string): Promise<V3MergeSource> => {
      asked.push(id);
      if (sourceFails[id]) throw new Error(sourceFails[id]);
      return { kind: 'picture', blob: new Blob([id]) };
    },
    addMade: (file: File, info: V3Made) => {
      const id = `m${made.length + 1}`;
      made.push({ id, file, made: info });
      photos.push(photo(id, { name: file.name, made: info }));
      return id;
    },
    removeMade: (id: string) => {
      if (reading) return false;
      const at = photos.findIndex((p) => p.id === id && p.made);
      if (at < 0) return false;
      photos.splice(at, 1);
      return true;
    },
    startTask: (request: V3TaskRequest) => {
      const id = `j${results.length + 1}`;
      finished = Promise.resolve().then(() => request.run(() => undefined, new AbortController().signal)).then((result) => { results.push(result); });
      return id;
    },
  };
  return { engine, photos, made, results, asked, done: () => finished, setReading: (on: boolean) => { reading = on; } };
}

const okOutcome = (how: 'panorama' | 'focus-stack'): CombineOutcome => ({
  ok: true, png: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), width: 900, height: 280, sourceBits: 8,
  recipe: { sourcePicture: 'original', generatedPixels: false } as unknown as Extract<CombineOutcome, { ok: true }>['recipe'],
  ...(how === 'panorama' ? { keptPercent: 89 } : {}), warnings: [{ code: 'exposure-differs' }],
});

test('the selection comes in shoot order, and is checked before anything runs', () => {
  const all = [photo('a'), photo('b'), photo('c'), photo('d', { kind: 'heic' }), photo('e', { stage: 'arriving' })];
  assert.deepEqual(combineSelection(all, ['c', 'a']).map((p) => p.id), ['a', 'c']);
  assert.match(selectionProblem('panorama', [all[0]])!, /at least 2 photos/);
  assert.equal(selectionProblem('panorama', [all[0], all[1]]), null);
  assert.match(selectionProblem('panorama', Array.from({ length: 13 }, (_, i) => photo(`x${i}`)))!, /up to 12 photos/);
  assert.equal(selectionProblem('focus-stack', Array.from({ length: 13 }, (_, i) => photo(`x${i}`))), null);
  assert.match(selectionProblem('focus-stack', [all[0], all[3]])!, /d\.jpg cannot be read at full size/);
  assert.match(selectionProblem('focus-stack', [all[0], all[4]])!, /e\.jpg cannot be read/);
});

test('a panorama: the sources are read at full size, the new photo is added after them, the receipt says so, one Undo takes it out', async () => {
  resetBulk();
  const sources = [photo('coast_1'), photo('coast_2'), photo('coast_3')];
  const fake = fakeEngine([...sources, photo('other')]);
  let asked: CombineRequest | null = null;
  const told: string[] = [];
  const { jobId, name } = startCombine(fake.engine, 'panorama', sources, {
    run: async (request) => { asked = request; return { outcome: okOutcome('panorama'), onMainThread: false }; },
    onEnd: (_, text) => told.push(text), now: () => 5,
  });
  assert.equal(name, 'coast_1-pano3.png');
  await fake.done();
  assert.deepEqual(fake.asked, ['coast_1', 'coast_2', 'coast_3']);
  assert.equal(asked!.how, 'panorama');
  assert.equal(asked!.frames.length, 3);
  assert.deepEqual(asked!.sources.map((s) => s.name), ['coast_1.jpg', 'coast_2.jpg', 'coast_3.jpg']);
  assert.equal(fake.made.length, 1);
  assert.equal(fake.made[0].file.name, 'coast_1-pano3.png');
  assert.equal(fake.made[0].file.type, 'image/png');
  assert.deepEqual(fake.made[0].made.fromIds, ['coast_1', 'coast_2', 'coast_3']);
  const result = fake.results[0];
  assert.deepEqual(result.failed, []);
  assert.match(result.notes![0], /^Added coast_1-pano3\.png, stitched from 3 photos\. Your original photos are untouched\.$/);
  assert.ok(result.notes!.some((n) => /89%.*Nothing was filled in/.test(n)));
  assert.ok(result.notes!.includes(T.combineExposureDiffers));
  assert.ok(result.notes!.includes(T.combineKeepNote));
  assert.ok(!result.notes!.includes(T.combineMainThread));
  assert.deepEqual(told, [result.notes![0]]);

  // Undo: a moment later while the new photo is still being read, then it goes; the sources stay.
  assert.equal(canUndoBatch(jobId), true);
  fake.setReading(true);
  assert.equal(undoBatch(jobId), null);
  assert.equal(canUndoBatch(jobId), true);
  fake.setReading(false);
  assert.equal(undoBatch(jobId), 1);
  assert.equal(batchUndone(jobId), true);
  assert.equal(undoneWordsOf(jobId), T.combineUndone);
  assert.deepEqual(fake.photos.map((p) => p.id), ['coast_1', 'coast_2', 'coast_3', 'other']);
});

test('a refusal says why, about which photo, and adds nothing', async () => {
  resetBulk();
  const sources = [photo('a'), photo('b'), photo('c')];
  const fake = fakeEngine(sources);
  const told: string[] = [];
  const { jobId } = startCombine(fake.engine, 'panorama', sources, {
    run: async () => ({ outcome: { ok: false, refusal: { reason: 'unrelated', frameNumber: 3 } }, onMainThread: false }),
    onEnd: (_, text) => told.push(text),
  });
  await fake.done();
  assert.equal(fake.made.length, 0);
  const result = fake.results[0];
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].id, 'c');
  assert.match(result.failed[0].message, /^Photo 3 does not overlap the photo before it/);
  assert.match(told[0], /Nothing was added\. Your original photos are untouched\.$/);
  assert.equal(canUndoBatch(jobId), false, 'nothing to undo');
});

test('a RAW that cannot be developed at full size here is refused, never swapped for its preview', async () => {
  const sources = [photo('a'), photo('b', { kind: 'raw', name: 'b.NEF' })];
  const fake = fakeEngine(sources, { b: 'msgExportNeedsRawDecoder' });
  let ran = false;
  startCombine(fake.engine, 'focus-stack', sources, { run: async () => { ran = true; return { outcome: okOutcome('focus-stack'), onMainThread: false }; } });
  await fake.done();
  assert.equal(ran, false);
  assert.equal(fake.made.length, 0);
  assert.equal(fake.results[0].failed[0].id, 'b');
  assert.match(fake.results[0].failed[0].message, /b\.NEF is a RAW photo that cannot be developed at full size here/);
});

test('words: every refusal reason has its own sentence; source problems keep the RAW reason', () => {
  const ps = [photo('a'), photo('b')];
  for (const reason of ['too-few', 'too-many', 'size-mismatch', 'too-flat', 'unrelated', 'ambiguous', 'vertical', 'too-large', 'no-coverage', 'unreadable'] as const) {
    const text = refusalWords('panorama', { reason, frameNumber: 2 }, ps);
    assert.ok(text.length > 10 && !/\{/.test(text), `${reason}: ${text}`);
  }
  assert.match(refusalWords('focus-stack', { reason: 'unrelated', frameNumber: 2 }, ps), /same scene/);
  assert.match(refusalWords('panorama', { reason: 'unreadable', frameNumber: 2 }, ps), /b\.jpg/);
  assert.match(sourceWords('msgExportNeedsRawDecoder', 'x.NEF'), /x\.NEF is a RAW photo/);
  assert.match(sourceWords('msgMergeCannotRead', 'x.jpg'), /x\.jpg cannot be read at full size here/);
});

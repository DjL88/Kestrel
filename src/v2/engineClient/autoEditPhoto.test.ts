import assert from 'node:assert/strict';
import test from 'node:test';
import type { ScheduledContext } from '../../core/engineScheduler';
import type { PhotoFrame } from '../../core/types';
import { autoEditPhoto, type AutoEditPhotoDeps } from './autoEditPhoto';
import type { AutoRun } from './runAuto';

const frame = { id: 'p1', stableKey: 'key-1', filename: 'P_1.jpg', decision: 'unreviewed', exif: {} } as unknown as PhotoFrame;
const proposal = { exposure: 0.4 };
const improved = { improved: true, headline: 'Brighter', detail: [], plan: { proposal, verdict: { kind: 'improve' } }, candidates: [{ edit: proposal, summary: 'Lifted the exposure', after: {} }] } as unknown as AutoRun;
const looksGood = { improved: false, headline: 'Looks good', detail: [], plan: { proposal, verdict: { kind: 'looks-good' } }, candidates: [] } as unknown as AutoRun;

/** The scheduler's context for one photo: commits run at once, as they do for the current photo. */
const ctx = { stage() {}, checkCancelled() {}, commitIfCurrent(commit: () => void) { commit(); return true; }, signal: new AbortController().signal } as unknown as ScheduledContext;

function deps(run: AutoRun, onScreenAt: (step: number) => boolean) {
  let step = 0;
  const said: string[] = [];
  const written: string[] = [];
  const d: AutoEditPhotoDeps = {
    live: () => frame,
    untouched: (candidate): candidate is PhotoFrame => candidate !== undefined,
    onScreen: () => onScreenAt(step++),
    analyse: async () => run,
    write: (photo) => { written.push(photo.id); return true; },
    sayUnchanged: (_id, text) => { said.push(text); },
  };
  return { d, said, written };
}

test('a photo on screen before it is checked waits for later; nothing is analysed or said', async () => {
  let analysed = false;
  const { d, said, written } = deps(improved, () => true);
  d.analyse = async () => { analysed = true; return improved; };
  assert.equal(await autoEditPhoto(ctx, d), 'deferred');
  assert.equal(analysed, false);
  assert.deepEqual([said, written], [[], []]);
});

test('a photo opened while it was checked is not written and waits; never reported as edited', async () => {
  for (const openedAt of [1, 2]) {
    const { d, written } = deps(improved, (step) => step >= openedAt);
    assert.equal(await autoEditPhoto(ctx, d), 'deferred', `opened at check ${openedAt}`);
    assert.deepEqual(written, []);
  }
});

test('off screen throughout, the edit is written and reported; a photo that looks good is left, even if opened', async () => {
  const off = deps(improved, () => false);
  assert.equal(await autoEditPhoto(ctx, off.d), 'edited');
  assert.deepEqual(off.written, ['p1']);
  // Judged and left alone: that is the answer, so the queue does not analyse it again because it was opened meanwhile.
  const good = deps(looksGood, (step) => step >= 1);
  assert.equal(await autoEditPhoto(ctx, good.d), 'left');
  assert.equal(good.said.length, 1);
});

test('without the on-screen check (the batch after an import) nothing is ever deferred', async () => {
  const { d, written } = deps(improved, () => true);
  delete d.onScreen;
  assert.equal(await autoEditPhoto(ctx, d), 'edited');
  assert.deepEqual(written, ['p1']);
});

test('a write the project refuses at the last moment (changed meanwhile) is left, never reported as edited', async () => {
  const { d } = deps(improved, () => false);
  d.write = () => false;
  assert.equal(await autoEditPhoto(ctx, d), 'left');
});

test('Quick add: a photo still being checked is proven first, then the proven photo is analysed and written', async () => {
  const { d, written } = deps(improved, () => false);
  const proven = { ...frame, originalSha256: 'a'.repeat(64) } as PhotoFrame;
  const order: string[] = [];
  d.prove = async (photo) => { order.push(`prove ${photo.id}`); return proven; };
  d.analyse = async (photo) => { order.push(photo === proven ? 'analyse proven' : 'analyse stale'); return improved; };
  d.write = (photo) => { written.push(photo === proven ? 'proven' : 'stale'); return true; };
  assert.equal(await autoEditPhoto(ctx, d), 'edited');
  assert.deepEqual(order, ['prove p1', 'analyse proven']);
  assert.deepEqual(written, ['proven']);
});

test('Quick add: an original that changed or cannot be read is left, says why, and is never analysed', async () => {
  const { d, said, written } = deps(improved, () => false);
  let analysed = false;
  d.prove = async () => 'P_1.jpg is not the file that was added.';
  d.analyse = async () => { analysed = true; return improved; };
  assert.equal(await autoEditPhoto(ctx, d), 'left');
  assert.equal(analysed, false);
  assert.deepEqual([said, written], [['P_1.jpg is not the file that was added.'], []]);
});

test('Quick add: a photo opened while its original was checked waits, and is not analysed', async () => {
  const { d } = deps(improved, (step) => step >= 1);
  let analysed = false;
  d.prove = async (photo) => photo;
  d.analyse = async () => { analysed = true; return improved; };
  assert.equal(await autoEditPhoto(ctx, d), 'deferred');
  assert.equal(analysed, false);
});


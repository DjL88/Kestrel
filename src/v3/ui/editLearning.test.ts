import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitiseEditRecord, type EditRecord } from '../../core/editLearning';
import { EMPTY_STYLE, recordOutcome, styleCameraKey } from '../../core/editStyle';
import { DEFAULT_EDIT } from '../../core/photoEdits';
import { loadEditStyle, saveEditStyle } from '../../v2/engineClient/editStyleStore';
import type { V3Engine, V3Photo } from '../contract';
import { loadHistory, clearHistory, exportHistoryJson, historyEntry, historyKey, historySize, putRecord, resetHistoryForTests, sanitiseSwitches, setLearningSwitches } from './editHistory';
import { noteEditSeen, photoHistoryKey, resetEditLearningForTests, resetTuning, startEditLearning, tuningFor, flushEditLearning } from './editLearning';
import { BATCH_MAX, queueShare, queuedCount, resetShareQueueForTests, sendQueued, setSharing, sharingSwitchedOn, toWire, type ShareTransport } from './editLearningShare';

const fixture = JSON.parse(readFileSync(new URL('../../../tests/fixtures/edit-learning/synthetic-history.json', import.meta.url), 'utf8')) as { records: unknown[] };
const records = fixture.records.map(sanitiseEditRecord).filter((r): r is EditRecord => r !== null);

const fresh = () => { resetHistoryForTests(); resetShareQueueForTests(); resetEditLearningForTests(); };

test('switches: learning on and sharing off by default; anything odd is the default', () => {
  assert.deepEqual(sanitiseSwitches(null), { learnFromEdits: true, shareEdits: false });
  assert.deepEqual(sanitiseSwitches({ learnFromEdits: 'yes', shareEdits: 1 }), { learnFromEdits: true, shareEdits: false });
  assert.deepEqual(sanitiseSwitches({ learnFromEdits: false, shareEdits: true }), { learnFromEdits: false, shareEdits: true });
});

test('device keys are short hashes: the file name never reaches the store or the export', async () => {
  fresh();
  const key = photoHistoryKey({ name: 'DSC_0042.NEF', size: 123, exif: { takenAt: 1 }, copyNumber: undefined });
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.equal(key, historyKey('DSC_0042.NEF|123|1|1'));
  putRecord(key, records[0]);
  const text = exportHistoryJson('26.12.0');
  assert.ok(!text.includes(key) && !text.includes('DSC_0042'));
  assert.equal(JSON.parse(text).records.length, 1);
  await clearHistory();
  assert.equal(historySize(), 0);
});

function fakeTransport(answers: Record<string, number> = {}) {
  const calls: { path: string; body: unknown }[] = [];
  const transport: ShareTransport = {
    session: async () => 'token',
    post: async (path, _token, body) => { calls.push({ path, body }); return { status: answers[path] ?? 200, body: {} }; },
  };
  return { transport, calls };
}

test('sharing: off by default sends nothing; turning it on asks consent and queues the history; batches of 50; off deletes and empties the queue', async () => {
  fresh();
  setLearningSwitches({ shareEdits: false });
  const keys = records.map((r, i) => { const key = historyKey(`photo-${i}`); putRecord(key, r); return key; });
  queueShare(keys[0]);
  assert.equal(queuedCount(), 0, 'nothing is queued while sharing is off');
  const idle = fakeTransport();
  assert.equal(await sendQueued(idle.transport, true), 'nothing');
  assert.equal(idle.calls.length, 0);

  const { transport, calls } = fakeTransport();
  assert.equal(await setSharing(true, keys, transport), 'ok');
  assert.deepEqual(calls[0], { path: '/v1/me/learning-consent', body: { consent: true } });
  assert.equal(queuedCount(), records.length);
  assert.equal(await sendQueued(transport, false), 'offline');
  assert.equal(await sendQueued(transport, true), 'sent');
  const batches = calls.filter((c) => c.path === '/v1/learning/auto-edit');
  assert.equal(batches.length, Math.ceil(records.length / BATCH_MAX));
  const first = (batches[0].body as { records: Record<string, unknown>[] }).records[0];
  assert.deepEqual(Object.keys(first).sort(), ['action', 'appVersion', 'backdrop', 'camera', 'final', 'iso', 'lens', 'proposal', 'ref', 'scene', 'shutter', 'strength', 'subjectKind', 'tuning']);
  assert.equal(first.ref, historyEntry(keys[0])!.ref);
  assert.equal(queuedCount(), 0);

  queueShare(keys[1]);
  assert.equal(queuedCount(), 1);
  assert.equal(await setSharing(false, keys, transport), 'ok');
  assert.deepEqual(calls.at(-1), { path: '/v1/me/learning-consent', body: { consent: false } });
  assert.equal(queuedCount(), 0);
});

test('sharing: refused or unavailable keeps the queue; signed out changes nothing', async () => {
  fresh();
  const key = historyKey('x');
  putRecord(key, records[0]);
  setLearningSwitches({ shareEdits: true });
  queueShare(key);
  assert.equal(await sendQueued(fakeTransport({ '/v1/learning/auto-edit': 503 }).transport, true), 'refused');
  assert.equal(queuedCount(), 1);
  const signedOut: ShareTransport = { session: async () => null, post: async () => ({ status: 200, body: {} }) };
  assert.equal(await setSharing(false, [key], signedOut), 'signed-out');
  assert.equal(await setSharing(true, [key], fakeTransport({ '/v1/me/learning-consent': 503 }).transport), 'unavailable');
  assert.equal(toWire(historyEntry(key)!).tuning, null);
  setLearningSwitches({ shareEdits: false });
});

// ---------------------------------------------------------------- tuning on a fake engine

function fakeEngine(photo: V3Photo) {
  let current = photo;
  const listeners = new Set<() => void>();
  const patches: Record<string, number>[] = [];
  const engine = {
    snapshot: () => ({ photos: [current] }),
    subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); },
    updateRecipe: (_id: string, patch: Record<string, number>) => {
      patches.push(patch);
      current = { ...current, edit: { ...current.edit, recipe: { ...current.edit.recipe!, ...patch } } };
      for (const l of listeners) l();
    },
  } as unknown as V3Engine;
  return { engine, patches, now: () => current };
}

const nikonPhoto = (name: string): V3Photo => ({
  id: name, name, size: 1, kind: 'raw', stage: 'measured', exif: { make: 'NIKON CORPORATION', model: 'NIKON Z 8', iso: 1600 }, thumbUrl: null,
  measures: null, groupId: name, groupRank: 0, groupSize: 1, scene: 0, tier: 'best', decision: null, rating: 0, picked: true, problem: null,
  found: { labels: ['bird'], kind: 'bird', species: null, subject: null },
  edit: {
    status: 'ready', progress: 1, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: true, pixels: null, message: null,
    auto: { recipe: { exposure: 0.4, warmth: 0.1, colour: 1 } as V3Photo['edit']['recipe'] & object, steps: [], verdict: 'improved', reason: null, subject: null, denoise: { global: 0, background: 0, subject: 0 } },
    recipe: { exposure: 0.4, warmth: 0.1, colour: 1 } as V3Photo['edit']['recipe'],
  } as V3Photo['edit'],
});

/** Waits (up to 5 s, for a busy test machine) until the condition holds. */
async function waitFor(condition: () => boolean) {
  for (let i = 0; i < 500 && !condition(); i += 1) await new Promise((r) => setTimeout(r, 10));
}

/** A localStorage stand-in, so the shared style store (kestrel.edit-style.v1) works under node. */
function memoryStorage() {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); }, clear: () => data.clear(),
  };
}

/** The synthetic person brightens Nikon Z 8 photos: Auto's exposure kept at 1.5×, eight times. */
function seedNikonStyle() {
  let style = EMPTY_STYLE;
  for (let i = 0; i < 8; i += 1) {
    style = recordOutcome(style, { base: DEFAULT_EDIT, applied: { exposure: 0.4, warmth: 0, colour: 0 }, final: { exposure: 0.6, warmth: 0, colour: 0 }, at: i, camera: styleCameraKey('Nikon', 'Z 8') });
  }
  saveEditStyle(style);
}

test('Learn from my edits: a photo opened in Edit is leaned once by the shared style model for its camera, as one step, and Reset takes it off', async () => {
  fresh();
  memoryStorage();
  (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} };
  setLearningSwitches({ learnFromEdits: true, shareEdits: false });
  seedNikonStyle();
  const { engine, patches, now } = fakeEngine(nikonPhoto('new.NEF'));
  const stop = startEditLearning(engine);
  noteEditSeen('new.NEF');
  await waitFor(() => patches.length > 0);
  assert.equal(patches.length, 1, 'tuned once');
  assert.ok(patches[0].exposure > 0.4, 'the person keeps more of Auto\'s brightening on this camera');
  assert.equal(patches[0].warmth, undefined, 'only learnt sliders move');
  const tuning = tuningFor(now());
  assert.ok(tuning && tuning.samples >= 5 && tuning.camera === 'Nikon Z 8');
  const kept = historyEntry(photoHistoryKey(now()))!.record;
  assert.ok(kept.tuning?.exposure, 'the record says what tuning was laid on top');
  assert.equal(kept.action, 'accepted');

  noteEditSeen('new.NEF');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(patches.length, 1, 'never tuned twice');

  resetTuning(engine, now());
  assert.equal(patches.length, 2);
  assert.equal(now().edit.recipe!.exposure, 0.4, 'Reset puts Auto back exactly');
  assert.equal(tuningFor(now()), null);
  flushEditLearning(true);
  assert.equal(historyEntry(photoHistoryKey(now()))!.record.tuning, undefined);
  // Moving on taught the one shared model, under this camera and subject kind.
  const taught = loadEditStyle().samples.filter((x) => x.at > 100);
  assert.ok(taught.length > 0 && taught.every((x) => x.camera === 'nikon|z 8' && x.kind === 'bird'));
  stop();
});

test('Learn from my edits off: nothing is tuned, the record is still kept', async () => {
  fresh();
  memoryStorage();
  setLearningSwitches({ learnFromEdits: false });
  seedNikonStyle();
  const { engine, patches, now } = fakeEngine(nikonPhoto('other.NEF'));
  const stop = startEditLearning(engine);
  noteEditSeen('other.NEF');
  await loadHistory();
  await new Promise((r) => setTimeout(r, 50));
  engine.updateRecipe('other.NEF', { exposure: 0.9 } as never);
  flushEditLearning(true);
  assert.equal(patches.length, 1, 'only the person\'s own change');
  const kept = historyEntry(photoHistoryKey(now()))!.record;
  assert.equal(kept.action, 'edited');
  assert.equal(kept.final.exposure, 0.9);
  assert.equal(kept.proposal.exposure, 0.4);
  assert.deepEqual(kept.camera, { make: 'Nikon', model: 'Z 8' });
  stop();
  setLearningSwitches({ learnFromEdits: true });
});

test('offline, whether sharing is switched on is not even asked (no request), and counts as not offered', async () => {
  let asked = 0;
  const fetcher = (async () => { asked += 1; return new Response('{"available":true}'); }) as typeof fetch;
  assert.equal(await sharingSwitchedOn(fetcher, false), false);
  assert.equal(asked, 0);
});

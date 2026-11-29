import { test } from 'node:test';
import assert from 'node:assert/strict';
// Swipe's own code, unchanged: the pack must read there exactly as the phone reads it.
import { parseCards, dataUrlBytes, TASK_CONTROLS } from '../../../tools/swipe/lib/cards.js';
import { LabelStore, MemoryBackend } from '../../../tools/swipe/lib/store.js';
import { buildExport } from '../../../tools/swipe/lib/exchange.js';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import type { V3Photo } from '../contract';
import {
  buildCardsManifest, EDIT_VERDICTS, JUDGE_SOURCE, judgeablePicks, readVerdicts, shares, shortHash, stepKind, tallyVerdicts, type JudgeEntry,
} from './judgePack';

// A 1 x 1 JPEG-shaped data URL: Swipe's parser only checks the shape, the phone decodes the pixels.
const PIXEL = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}`;
const recipe = (exposure: number): PhotoEdit => ({ ...DEFAULT_EDIT, exposure, denoiseOwn: 0.5 });
const entry = (id: string, exposure: number, steps: JudgeEntry['steps']): JudgeEntry => ({ itemId: id, beforeDataUrl: PIXEL, afterDataUrl: PIXEL, recipe: recipe(exposure), steps });

test('pack: an edit card per pick that round-trips through Swipe\'s own parser, pictures inside the one file', () => {
  const manifest = buildCardsManifest([
    entry('v3-a', 0.4, [{ key: 'didLift', value: 0.4 }, { key: 'didDenoise', value: 0.5 }]),
    entry('v3-b', -0.2, [{ key: 'didDarken', value: -0.2 }, { key: 'didWarmth', value: 3 }]),
  ]);
  const parsed = parseCards(JSON.stringify(manifest));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.problems, []);
  assert.equal(parsed.items.length, 2);
  for (const [i, it] of parsed.items.entries()) {
    const sent = manifest.items[i];
    assert.equal(it.task, 'edit');
    assert.equal(it.key, `edit:${sent.item_id}:${sent.candidate_id}`);
    assert.equal(it.image, sent.image);
    // Swipe keeps the steps, recipe and source exactly as V3 sent them (saved with each answer, never shown)
    assert.deepEqual(it.candidate, sent.candidate);
    assert.equal(it.candidate.source, JUDGE_SOURCE);
    // both pictures travel inside the manifest and decode back to bytes
    const files = (parsed.files ?? {}) as Record<string, string>;
    for (const name of [it.image, it.candidate.before]) {
      assert.equal(typeof files[name], 'string', name);
      assert.deepEqual([...dataUrlBytes(files[name])!.bytes], [0xff, 0xd8, 0xff, 0xd9]);
    }
  }
  // no file names, folders or paths go in the pack
  assert.doesNotMatch(JSON.stringify(manifest.items), /[\\/]|\.NEF|DSC_/i);
});

test('pack: a new recipe for the same photo is a new card; the same one twice is one card', () => {
  const m = buildCardsManifest([entry('v3-a', 0.4, []), entry('v3-a', 0.4, []), entry('v3-a', 0.6, [])]);
  assert.equal(m.items.length, 2);
  assert.notEqual(m.items[0].candidate_id, m.items[1].candidate_id);
  assert.equal(shortHash('abc'), shortHash('abc'));
  assert.notEqual(shortHash('abc'), shortHash('abd'));
});

test('pack: Swipe refuses a before/after card with a path or no before picture, and V3\'s verdicts match Swipe\'s buttons', () => {
  const good = buildCardsManifest([entry('v3-a', 0.4, [])]);
  const bad = structuredClone(good);
  bad.items[0].candidate.before = '../x.jpg';
  assert.equal(parseCards(JSON.stringify(bad)).items.length, 0);
  const noBefore = structuredClone(good) as unknown as { items: { candidate: Record<string, unknown> }[] };
  delete noBefore.items[0].candidate.before;
  assert.equal(parseCards(JSON.stringify(noBefore)).items.length, 0);
  assert.deepEqual((TASK_CONTROLS.edit as { id: string }[]).map((c) => c.id), [...EDIT_VERDICTS]);
});

test('picks: only Auto\'s own finished edit is judged; hand changes and unfinished picks are counted, not packed', () => {
  const auto = { recipe: recipe(0.4), steps: [{ key: 'didLift', value: 0.4 }], verdict: 'improved' as const, reason: null, subject: null, denoise: { global: 0.5, background: 0, subject: 0 } };
  const photo = (id: string, edit: Partial<V3Photo['edit']>): V3Photo => ({
    id, name: `${id}.NEF`, edit: { status: 'ready', progress: 1, auto, recipe: recipe(0.4), strength: 1, beforeUrl: 'blob:b', afterUrl: 'blob:a', maskUrl: null, fromSensor: true, pixels: null, message: null, ...edit },
  }) as V3Photo;
  const r = judgeablePicks([photo('a', {}), photo('b', { strength: 0.5 }), photo('c', { recipe: recipe(0.9) }), photo('d', { status: 'left-as-shot' }), photo('e', { status: 'queued', afterUrl: null })]);
  assert.deepEqual(r.photos.map((p) => p.id), ['a']);
  assert.equal(r.changedByHand, 2);
  assert.equal(r.notEdited, 2);
});

// ---------------------------------------------------------------- back from the phone

/** Answers made the way Swipe's page makes them, through Swipe's own store and export. */
async function swipeExport(answers: { card: number; verdict: string }[], undoLast = false, extra: Record<string, unknown>[] = []) {
  const manifest = buildCardsManifest([
    entry('v3-a', 0.4, [{ key: 'didLift', value: 0.4 }, { key: 'didDenoise', value: 0.5 }]),
    entry('v3-b', 0.1, [{ key: 'didContrast', value: 10 }, { key: 'didWarmth', value: 3 }]),
    entry('v3-c', 0.2, [{ key: 'didSubjectLift', value: 0.2 }, { key: 'didVibrance', value: 8 }]),
  ]);
  const items = parseCards(JSON.stringify(manifest)).items;
  let t = 0;
  const store = await new LabelStore(new MemoryBackend(), { sessionId: 's1', now: () => new Date(Date.UTC(2026, 10, 29, 20, 0, t++)).toISOString() }).load();
  for (const a of answers) {
    const item = items[a.card];
    // the fields app.js `answer()` passes for a pack card
    await store.addVerdict({ mode: 'edit', itemId: item.itemId, hash: 'h', srcHash: 's', task: item.task, cardKey: item.key, round: item.round, holdout: item.holdout,
      model_score: item.modelScore, uncertainty: item.uncertainty, candidate: { candidate_id: item.candidateId, ...item.candidate }, variants: [], verdict: a.verdict, picked: null, tags: [], ms: 900, reshowOf: null });
  }
  if (undoLast) await store.undoLast();
  const raw = [...store.rawRecords(), ...extra];
  return buildExport(raw, { now: new Date(Date.UTC(2026, 10, 29, 21)) }).jsonl;
}

test('results: Swipe\'s export reads back; undone answers drop; tallies per step kind and per verdict', async () => {
  const text = await swipeExport([{ card: 0, verdict: 'good' }, { card: 1, verdict: 'too_strong' }, { card: 2, verdict: 'bad' }, { card: 2, verdict: 'good' }], true);
  const r = readVerdicts(text);
  assert.ok(r.ok);
  // the last answer (card 2 good) was undone, so card 2's earlier "bad" stands
  assert.deepEqual(r.verdicts.map((v) => [v.itemId, v.verdict]), [['v3-a', 'good'], ['v3-b', 'too_strong'], ['v3-c', 'bad']]);
  const t = tallyVerdicts(r.verdicts);
  assert.deepEqual(t.all, { good: 1, bad: 1, too_strong: 1, too_weak: 0, skip: 0 });
  assert.equal(t.byKind.lift.good, 1); assert.equal(t.byKind.denoise.good, 1);
  assert.equal(t.byKind.contrast.too_strong, 1); assert.equal(t.byKind.cast.too_strong, 1);
  assert.equal(t.byKind.subject.bad, 1); assert.equal(t.byKind.other.bad, 1);
  assert.deepEqual(shares(t.all), { answered: 3, good: 33, bad: 33, too_strong: 33, too_weak: 0 });
  assert.equal(shares(t.byKind.lift)!.good, 100);
  assert.equal(shares({ good: 0, bad: 0, too_strong: 0, too_weak: 0, skip: 4 }), null);
});

test('results: the same card answered twice keeps the latest answer', async () => {
  const r = readVerdicts(await swipeExport([{ card: 0, verdict: 'bad' }, { card: 0, verdict: 'good' }]));
  assert.ok(r.ok);
  assert.deepEqual(r.verdicts.map((v) => v.verdict), ['good']);
});

test('results: other Swipe cards are counted and left out, never read as V3 edits', async () => {
  const cull = { type: 'verdict', id: 'r_x', ts: '2026-11-29T20:10:00.000Z', mode: 'cull', task: 'cull', item_id: 'p1', candidate: { kind: 'photo' }, verdict: 'keep' };
  const otherEdit = { type: 'verdict', id: 'r_y', ts: '2026-11-29T20:11:00.000Z', mode: 'pick', verdict: 'pick', picked: 'warm' };
  const r = readVerdicts(await swipeExport([{ card: 0, verdict: 'good' }], false, [cull, otherEdit]));
  assert.ok(r.ok);
  assert.equal(r.verdicts.length, 1);
  assert.equal(r.otherCards, 2);
});

test('results: the import is strict; anything Swipe would not have written refuses the whole file', async () => {
  const good = await swipeExport([{ card: 0, verdict: 'good' }]);
  const lines = good.trim().split('\n');
  const refuse = (text: string, problem: string) => { const r = readVerdicts(text); assert.equal(r.ok, false, text.slice(0, 80)); assert.equal(!r.ok && r.problem, problem); };
  refuse('', 'notSwipeExport');
  refuse('hello', 'notSwipeExport');
  refuse(lines.slice(1).join('\n'), 'notSwipeExport'); // no header
  refuse([JSON.stringify({ type: 'header', format: 'inflight-swipe/2' }), ...lines.slice(1)].join('\n'), 'notSwipeExport');
  refuse(JSON.stringify(buildCardsManifest([entry('v3-a', 0.4, [])])), 'notSwipeExport'); // the pack itself, not the answers
  refuse([...lines, '{not json'].join('\n'), 'badLine');
  refuse([...lines, JSON.stringify({ type: 'note', id: 'n1' })].join('\n'), 'badLine');
  refuse([...lines, JSON.stringify({ type: 'verdict' })].join('\n'), 'badLine');
  const record = JSON.parse(lines[1]);
  const broken = (patch: (r: Record<string, any>) => void) => { const r = structuredClone(record); patch(r); return [lines[0], JSON.stringify(r)].join('\n'); };
  refuse(broken((r) => { r.verdict = 'great'; }), 'badEditRecord');
  refuse(broken((r) => { r.candidate.kind = 'box'; }), 'badEditRecord');
  refuse(broken((r) => { r.candidate.steps = [{ key: 7 }]; }), 'badEditRecord');
  refuse(broken((r) => { r.candidate.steps = [{ key: 'didLift', value: 'big' }]; }), 'badEditRecord');
  refuse(broken((r) => { delete r.item_id; }), 'badEditRecord');
  refuse(broken((r) => { delete r.candidate.candidate_id; }), 'badEditRecord');
  // and the good file still reads
  assert.equal(readVerdicts(good).ok, true);
});

test('step kinds: every step Auto takes maps to a kind, unknown keys to "other"', () => {
  assert.equal(stepKind('didLift'), 'lift'); assert.equal(stepKind('didHighlights'), 'lift');
  assert.equal(stepKind('didContrast'), 'contrast'); assert.equal(stepKind('didWarmth'), 'cast');
  assert.equal(stepKind('didSubjectLift'), 'subject'); assert.equal(stepKind('didBackgroundDenoise'), 'denoise');
  assert.equal(stepKind('didVibrance'), 'other'); assert.equal(stepKind('somethingNew'), 'other');
});

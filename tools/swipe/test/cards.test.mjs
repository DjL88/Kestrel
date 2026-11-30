import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCards, cleanCandidate, dataUrlBytes, maskEdge, dilate, maskValuesFromRgba, boxPixels, toUnified, swipeVerdicts, TASK_CONTROLS, CARDS_FORMAT } from '../lib/cards.js';
import { LabelStore, MemoryBackend } from '../lib/store.js';

const manifest = (items, extra = {}) => JSON.stringify({ format: CARDS_FORMAT, round: 2, items, ...extra });
const crop = { item_id: 'p1', image: 'p1.jpg', task: 'crop', candidate_id: 'c1', candidate: { kind: 'box', box: [0.1, 0.1, 0.5, 0.5], source: 'model-a' } };
const maskPoly = { item_id: 'p1', image: 'p1.jpg', task: 'mask', candidate_id: 'm1', candidate: { kind: 'polygon', polygons: [[[0.1, 0.1], [0.9, 0.1], [0.5, 0.9]]] } };
const maskPng = { item_id: 'p2', image: 'p2.jpg', task: 'mask', candidate_id: 'm2', candidate: { kind: 'alpha', file: 'p2.m2.png' } };

test('a good manifest is read; crop boxes are normalised x, y, w, h and must stay inside the picture', () => {
  const r = parseCards(manifest([crop, maskPoly, maskPng]));
  assert.equal(r.ok, true); assert.equal(r.items.length, 3); assert.equal(r.round, 2); assert.deepEqual(r.problems, []);
  assert.equal(r.items[0].key, 'crop:p1:c1'); assert.equal(r.items[0].round, 2);
  for (const box of [[0.6, 0.1, 0.5, 0.5], [0, 0, 0, 0.5], [-0.1, 0, 0.5, 0.5], [0, 0, 1, 'a'], [0, 0, 1]]) assert.equal(cleanCandidate('crop', { kind: 'box', box }), null, JSON.stringify(box));
  assert.deepEqual(cleanCandidate('crop', { kind: 'box', box: [0, 0, 1, 1] }).box, [0, 0, 1, 1]);
});

test('bad items are skipped with a plain sentence, not fatal; wrong files are refused', () => {
  const r = parseCards(manifest([crop, { ...crop, candidate_id: 'c2', candidate: { kind: 'box', box: [2, 0, 1, 1] } }, { ...crop }, { item_id: 'x', image: 'x.jpg', task: 'edit', candidate: {} }]));
  assert.equal(r.items.length, 1); assert.equal(r.problems.length, 3);
  assert.equal(parseCards('{nope').ok, false);
  assert.equal(parseCards(JSON.stringify({ format: 'something/else', items: [] })).ok, false);
  // polygons need three points inside the picture; mask file names may not contain a path
  assert.equal(cleanCandidate('mask', { kind: 'polygon', polygons: [[[0, 0], [1, 1]]] }), null);
  assert.equal(cleanCandidate('mask', { kind: 'polygon', polygons: [[[0, 0], [1, 1], [2, 0]]] }), null);
  assert.equal(cleanCandidate('mask', { kind: 'alpha', file: '../secret.png' }), null);
});

test('the candidate source is kept for later analysis; model fields are optional', () => {
  const r = parseCards(manifest([crop, { ...maskPoly, model_score: 0.4, uncertainty: 0.9, round: 5 }]));
  assert.equal(r.items[0].candidate.source, 'model-a'); assert.equal(r.items[0].modelScore, null);
  assert.equal(r.items[1].modelScore, 0.4); assert.equal(r.items[1].round, 5);
});

test('mask edge finds the border pixels only, and the dark half of the double stroke is wider', () => {
  const w = 7; const h = 7; const v = new Uint8Array(w * h);
  for (let y = 2; y < 5; y++) for (let x = 2; x < 5; x++) v[y * w + x] = 255;
  const edge = maskEdge(v, w, h);
  assert.equal(edge.reduce((a, b) => a + b, 0), 8); // a 3x3 block: every pixel but the centre
  assert.equal(edge[3 * w + 3], 0);
  const wide = dilate(edge, w, h, 1);
  assert.ok(wide.reduce((a, b) => a + b, 0) > 8);
  // a mask touching the picture edge still has its outline there
  const full = maskEdge(new Uint8Array(9).fill(255), 3, 3);
  assert.equal(full.reduce((a, b) => a + b, 0), 8);
});

test('mask values come from alpha when there is transparency, otherwise from the grey level', () => {
  assert.deepEqual([...maskValuesFromRgba(Uint8Array.from([9, 0, 0, 255, 200, 0, 0, 255]), 2)], [9, 200]);
  assert.deepEqual([...maskValuesFromRgba(Uint8Array.from([255, 255, 255, 0, 0, 0, 0, 255]), 2)], [0, 255]);
});

test('crop boxes become whole pixels inside the picture', () => {
  assert.deepEqual(boxPixels([0.25, 0.5, 0.5, 0.5], 100, 40), { x: 25, y: 20, w: 50, h: 20 });
  assert.deepEqual(boxPixels([0.9, 0.9, 0.1, 0.1], 10, 10), { x: 9, y: 9, w: 1, h: 1 });
});

test('swipes: right, left, up, down are the first four controls, each with a word', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(swipeVerdicts('crop')).map(([d, c]) => [d, c.id])), { right: 'good', left: 'bad', up: 'too_tight', down: 'too_loose' });
  assert.deepEqual(Object.fromEntries(Object.entries(swipeVerdicts('mask')).map(([d, c]) => [d, c.id])), { right: 'good', left: 'wrong_thing', up: 'close', down: 'missed' });
  for (const t of ['crop', 'mask']) for (const c of TASK_CONTROLS[t]) assert.ok(c.label && c.key);
});

test('every record carries the one schema; old records read as the same schema', async () => {
  const store = await new LabelStore(new MemoryBackend(), { sessionId: 's1', appVersion: '9.9' }).load();
  store.reviewer = 'Sam';
  const cand = { candidate_id: 'c1', kind: 'box', box: [0, 0, 1, 1] };
  const rec = await store.addVerdict({ mode: 'crop', task: 'crop', itemId: 'p1', hash: 'h1', srcHash: 's1', cardKey: 'crop:p1:c1', candidate: cand, round: 3, variants: [], verdict: 'too_tight', ms: 800 });
  assert.deepEqual(
    { task: rec.task, item_id: rec.item_id, photo_hash: rec.photo_hash, candidate: rec.candidate, verdict: rec.verdict, reviewer: rec.reviewer, round: rec.round, session: rec.session, app_version: rec.app_version, ms: rec.ms, tags: rec.tags },
    { task: 'crop', item_id: 'p1', photo_hash: 'h1', candidate: cand, verdict: 'too_tight', reviewer: 'Sam', round: 3, session: 's1', app_version: '9.9', ms: 800, tags: [] });
  const colour = await store.addVerdict({ mode: 'judge', itemId: 'i_1', hash: 'h2', srcHash: 's2', variants: [{ pos: 0, key: 'orig', params: {} }], verdict: 'good', picked: null, ms: 5 });
  assert.equal(colour.task, 'colour'); assert.equal(colour.round, 0);
  const old = toUnified({ mode: 'pick', itemId: 'i_9', hash: 'hh', variants: [{ key: 'a' }], verdict: 'pick', picked: 'a', sessionId: 'old', appVersion: '1.0.0', ms: 4 });
  assert.equal(old.task, 'edit'); assert.equal(old.item_id, 'i_9'); assert.equal(old.photo_hash, 'hh'); assert.equal(old.session, 'old'); assert.equal(old.candidate.picked, 'a');
  assert.deepEqual([...store.doneSources('crop')], ['crop:p1:c1']);
});

test('the synthetic demo pack is valid, with every card drawable and every picture present', async () => {
  const { mkdtemp, readFile, readdir } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { makeDemoPack } = await import('../demo/make-demo-pack.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'swipe-demo-'));
  const r = await makeDemoPack(dir, 6);
  assert.equal(r.cards, 18);
  const parsed = parseCards(await readFile(join(dir, 'cards.json'), 'utf8'));
  assert.deepEqual(parsed.problems, []); assert.equal(parsed.items.length, 18);
  const names = new Set(await readdir(dir));
  for (const it of parsed.items) { assert.ok(names.has(it.image)); if (it.candidate.kind === 'alpha') assert.ok(names.has(it.candidate.file)); }
  const png0 = await readFile(join(dir, 'demo01.png'));
  assert.equal(png0.subarray(1, 4).toString(), 'PNG');
});

test('ingest reports how each hidden candidate source fared', async () => {
  const { sourceTable } = await import('../ingest-labels.mjs');
  const rec = (task, source, verdict, extra = {}) => ({ task, mode: task, verdict, candidate: { source }, ...extra });
  const t = sourceTable([rec('mask', 'a', 'good'), rec('mask', 'a', 'missed'), rec('mask', 'b', 'good'), rec('mask', 'b', 'good', { reshowOf: 'x' }), { task: 'colour', verdict: 'good', candidate: null }]);
  assert.deepEqual(t, { mask: { a: { shown: 2, verdicts: { good: 1, missed: 1 } }, b: { shown: 1, verdicts: { good: 1 } } } });
});

test('edit cards: before and after of one photo, steps and recipe kept; pictures may travel inside the manifest', () => {
  const px = 'data:image/jpeg;base64,/9j/2Q==';
  const edit = { item_id: 'v3-a', image: 'a.after.jpg', task: 'edit', candidate_id: 'e1',
    candidate: { kind: 'before_after', before: 'a.before.jpg', steps: [{ key: 'didLift', value: 0.4 }, { key: 'didDenoise' }], recipe: { exposure: 0.4 }, source: 'inflight-v3-auto' } };
  const r = parseCards(manifest([edit], { files: { 'a.after.jpg': px, 'a.before.jpg': px, '../x.jpg': px, 'b.jpg': 'https://example.com/b.jpg' } }));
  assert.equal(r.items.length, 1); assert.equal(r.items[0].key, 'edit:v3-a:e1');
  assert.deepEqual(r.items[0].candidate, edit.candidate);
  assert.deepEqual(Object.keys(r.files), ['a.after.jpg', 'a.before.jpg']);
  assert.equal(r.problems.length, 2); // the path and the web address are refused, never fetched
  assert.deepEqual([...dataUrlBytes(px).bytes], [0xff, 0xd8, 0xff, 0xd9]);
  assert.equal(dataUrlBytes('data:text/html;base64,PGI+'), null);
  for (const bad of [{ kind: 'before_after' }, { kind: 'before_after', before: 'x/y.jpg' }, { kind: 'before_after', before: 'b.jpg', steps: [{ key: 1 }] },
    { kind: 'before_after', before: 'b.jpg', recipe: [1] }, { kind: 'box', before: 'b.jpg' }]) assert.equal(cleanCandidate('edit', bad), null, JSON.stringify(bad));
  assert.deepEqual(Object.fromEntries(Object.entries(swipeVerdicts('edit')).map(([d, c]) => [d, c.id])), { right: 'good', left: 'bad', up: 'too_strong', down: 'too_weak' });
  // packs without `files` read exactly as before
  assert.deepEqual(parseCards(manifest([crop])).files, {});
});

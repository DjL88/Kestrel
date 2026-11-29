import test from 'node:test';
import assert from 'node:assert/strict';
import { LabelStore, MemoryBackend } from '../lib/store.js';
import { mergeRecords, consistency } from '../lib/records.js';
import { planOrder } from '../lib/queue.js';
import { planCard, reshufflePlan } from '../lib/plan.js';
import { mulberry32 } from '../lib/rng.js';
import { sha256Hex } from '../lib/hash.js';

const fields = (n, extra = {}) => ({ mode: 'judge', itemId: `i_${n}`, hash: `h${n}`, srcHash: `s${n}`, width: 100, height: 50, thumbWidth: 256, thumbHeight: 128, captured: null, variants: [], verdict: 'good', picked: null, ms: 900, ...extra });
let clock = 0;
const tick = () => new Date(Date.UTC(2026, 10, 29, 9, 0, clock++)).toISOString();

test('SHA-256 is correct and stable', async () => {
  assert.equal(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const px = new Uint8Array(256 * 3 * 4).map((_, i) => (i * 31) % 251);
  assert.equal(await sha256Hex(px), await sha256Hex(px.slice()));
});

test('answers are saved first, survive a restart, and undo is a new record (the log is append-only)', async () => {
  const backend = new MemoryBackend();
  const a = await new LabelStore(backend, { sessionId: 's1', now: tick }).load();
  await a.addVerdict(fields(1)); await a.addVerdict(fields(2, { verdict: 'bad' })); await a.addVerdict(fields(3));
  assert.equal(a.effective().length, 3);
  const undone = await a.undoLast();
  assert.equal(undone.itemId, 'i_3');
  assert.equal(a.effective().length, 2);
  assert.equal(backend.rows.length, 4, 'nothing was deleted; the undo was appended');
  const b = await new LabelStore(backend, { sessionId: 's2', now: tick }).load(); // the page was closed and reopened
  assert.deepEqual(b.effective().map((r) => r.itemId), ['i_1', 'i_2']);
  assert.deepEqual([...b.doneSources('judge')].sort(), ['s1', 's2']);
  assert.equal(b.doneSources('pick').size, 0);
  assert.equal(await b.undoLast(), null, 'a new session cannot undo an earlier session');
});

test('undo steps back one answer at a time', async () => {
  const s = await new LabelStore(new MemoryBackend(), { sessionId: 'x', now: tick }).load();
  for (let i = 0; i < 4; i++) await s.addVerdict(fields(i));
  await s.undoLast(); await s.undoLast();
  assert.deepEqual(s.effective().map((r) => r.itemId), ['i_0', 'i_1']);
});

test('addVerdictNow counts at once and a failed save takes the answer back out', async () => {
  const backend = new MemoryBackend();
  const s = await new LabelStore(backend, { sessionId: 'x', now: tick }).load();
  const ok = s.addVerdictNow(fields(1));
  assert.equal(s.effective().length, 1);
  await ok.saved;
  backend.append = async () => { throw new Error('disk full'); };
  const bad = s.addVerdictNow(fields(2));
  await assert.rejects(bad.saved);
  assert.equal(s.effective().length, 1);
});

test('records hold no file names or GPS', async () => {
  const s = await new LabelStore(new MemoryBackend(), { sessionId: 'x', now: tick }).load();
  const r = await s.addVerdict(fields(1));
  assert.ok(!/name|path|gps|lat|lon/i.test(Object.keys(r).join(',')));
});

test('about 5 percent of cards come back later, always after the first time', () => {
  for (const n of [20, 100, 400]) {
    const order = planOrder(n, { rand: mulberry32(n) });
    const re = order.filter((e) => e.reshow);
    assert.equal(re.length, Math.max(1, Math.round(n * 0.05)));
    assert.equal(order.length, n + re.length);
    assert.equal(new Set(re.map((e) => e.index)).size, re.length, 'no photo is re-shown twice');
    for (const e of re) assert.ok(order.findIndex((x) => x.reshow && x.index === e.index) > order.findIndex((x) => !x.reshow && x.index === e.index));
    assert.deepEqual(order.filter((e) => !e.reshow).map((e) => e.index), Array.from({ length: n }, (_, i) => i), 'first showings keep their order');
  }
  assert.equal(planOrder(6, { rand: mulberry32(1) }).length, 6, 'tiny batches have no repeats');
  assert.deepEqual(planOrder(50, { rand: mulberry32(9) }), planOrder(50, { rand: mulberry32(9) }));
});

test('a re-shown card has the same versions in a new order', () => {
  const plan = planCard('pick', mulberry32(3));
  const again = reshufflePlan(plan, mulberry32(4));
  assert.deepEqual(again.variants.map((v) => v.key).sort(), plan.variants.map((v) => v.key).sort());
  assert.equal(planCard('judge', mulberry32(5)).variants.length, 1);
  assert.equal(planCard('ab', mulberry32(5)).variants.length, 2);
  assert.equal(new Set(planCard('ab', mulberry32(6)).variants.map((v) => v.key)).size, 2);
});

test('consistency compares repeats, ignores skips and undone answers', () => {
  const mk = (id, extra) => ({ type: 'verdict', id, ts: id, mode: 'judge', verdict: 'good', picked: null, tags: [], reshowOf: null, ...extra });
  const recs = [
    mk('a', {}), mk('a2', { reshowOf: 'a' }),
    mk('b', { verdict: 'bad' }), mk('b2', { verdict: 'too_dark', reshowOf: 'b' }),
    mk('c', { verdict: 'skip' }), mk('c2', { reshowOf: 'c' }),
    mk('d', { mode: 'pick', verdict: 'pick', picked: 'k1' }), mk('d2', { mode: 'pick', verdict: 'pick', picked: 'k1', reshowOf: 'd' }),
    mk('e'), mk('e2', { reshowOf: 'e' }),
  ];
  const eff = mergeRecords(recs, [{ type: 'undo', id: 'u', undoes: 'e2' }]);
  const c = consistency(eff);
  assert.equal(c.pairs, 4);
  assert.equal(c.comparable, 3);
  assert.equal(c.agree, 2);
  assert.ok(Math.abs(c.rate - 2 / 3) < 1e-9);
  assert.equal(c.judgeSameSideRate, 1, 'bad and too dark are both on the not-good side');
});

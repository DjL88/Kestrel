import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { orderCards, CONFIDENT_BELOW } from '../lib/order.js';
import { planOrder } from '../lib/queue.js';
import { mulberry32 } from '../lib/rng.js';
import { cohenKappa, reviewerReport, labelSets, heldOutAgreement, progressLines } from '../lib/stats.js';
import { parseCards, CARDS_FORMAT } from '../lib/cards.js';
import { ingest, formatReport } from '../ingest-labels.mjs';

const items = (n, f = () => ({})) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, uncertainty: i / n, holdout: false, ...f(i) }));

test('most uncertain cards come first, about 20 percent are random picks, and every card appears exactly once', () => {
  const list = items(200);
  const o = orderCards(list, { rand: mulberry32(7) });
  assert.equal(o.length, 200); assert.equal(new Set(o).size, 200);
  const first50 = o.slice(0, 50);
  const high = first50.filter((i) => i >= 120).length; // the uncertain end
  assert.ok(high >= 30, `most of the first 50 are high-uncertainty (${high})`);
  assert.ok(first50.some((i) => i < 60), 'but random exploration reaches low-uncertainty cards early');
  const again = orderCards(list, { rand: mulberry32(7) });
  assert.deepEqual(o, again, 'seeded, so reproducible');
});

test('exploration share is near 20 percent', () => {
  const list = items(1000); let ex = 0; let total = 0;
  for (let s = 1; s <= 5; s++) {
    const o = orderCards(list, { rand: mulberry32(s) });
    // a card is "greedy" if it is among the top-k uncertain where k is its position + a little; count the rest as exploration
    o.slice(0, 200).forEach((idx, pos) => { total++; if (idx < 1000 - pos - 25 - 0.2 * 200) ex++; });
  }
  const share = ex / total;
  assert.ok(share > 0.1 && share < 0.3, `exploration share ${share}`);
});

test('with no model numbers the manifest keeps its own order', () => {
  const list = items(10, () => ({ uncertainty: null }));
  assert.deepEqual(orderCards(list, { rand: mulberry32(2) }), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('hold-out cards are spread through the session and kept out of the ranking', () => {
  const list = items(100, (i) => ({ holdout: i % 10 === 0 }));
  const o = orderCards(list, { rand: mulberry32(3) });
  assert.equal(o.length, 100);
  const pos = o.map((idx, p) => (list[idx].holdout ? p : -1)).filter((p) => p >= 0);
  assert.equal(pos.length, 10);
  assert.ok(pos[0] < 25 && pos[pos.length - 1] > 70, `spread: ${pos}`);
});

test('skip-agreed leaves confident cards out, except by exploration; hold-outs are never skipped', () => {
  const list = items(100, (i) => ({ uncertainty: i < 50 ? 0.05 : 0.9, holdout: i === 3 }));
  const o = orderCards(list, { rand: mulberry32(5), skipAgreed: true });
  assert.ok(o.includes(3), 'a held-out card stays, even if the model is confident');
  assert.ok(o.length < 100 && o.length >= 50);
  assert.ok(list.filter((c) => c.uncertainty <= CONFIDENT_BELOW).length > 0);
  // the planned order still re-shows about 5 percent, and handles indexes beyond the shortened length
  const plan = planOrder(o.length, { rand: mulberry32(1), base: o });
  assert.equal(plan.filter((e) => !e.reshow).length, o.length);
  assert.ok(plan.some((e) => e.reshow));
  assert.ok(plan.every((e) => o.includes(e.index)));
});

test('manifest model fields and cull cards are read', () => {
  const r = parseCards(JSON.stringify({ format: CARDS_FORMAT, round: 4, items: [
    { item_id: 'a', image: 'a.jpg', task: 'cull', model_score: 0.8, uncertainty: 0.3, holdout: true },
    { item_id: 'b', image: 'b.jpg', task: 'cull', candidate: { kind: 'photo', source: 'cull-v1' }, round: 5 },
  ] }));
  assert.equal(r.items.length, 2); assert.equal(r.items[0].holdout, true); assert.equal(r.items[0].round, 4); assert.equal(r.items[1].round, 5);
  assert.equal(r.items[1].candidate.source, 'cull-v1'); assert.equal(r.items[0].candidate.kind, 'photo');
});

test('Cohen kappa: perfect, chance-level and undefined cases', () => {
  assert.equal(cohenKappa([['a', 'a'], ['b', 'b'], ['a', 'a'], ['b', 'b']]).kappa, 1);
  const chance = cohenKappa([['a', 'a'], ['a', 'b'], ['b', 'a'], ['b', 'b']]);
  assert.equal(chance.agreement, 0.5); assert.equal(chance.kappa, 0);
  assert.equal(cohenKappa([['a', 'a'], ['a', 'a']]).kappa, null);
  assert.equal(cohenKappa([]).kappa, null);
  // known worked example: 20 agree-yes, 15 agree-no, 5 yes/no, 10 no/yes of 50 gives kappa 0.4
  const pairs = [...Array(20).fill(['y', 'y']), ...Array(15).fill(['n', 'n']), ...Array(5).fill(['y', 'n']), ...Array(10).fill(['n', 'y'])];
  assert.ok(Math.abs(cohenKappa(pairs).kappa - 0.4) < 1e-9);
});

let n = 0;
const rec = (reviewer, card, verdict, extra = {}) => ({ type: 'verdict', id: `r${n++}`, ts: `2026-11-29T10:00:${String(n % 60).padStart(2, '0')}Z`, mode: 'cull', task: 'cull', item_id: card, itemId: card, cardKey: `cull:${card}:c`, photo_hash: `h${card}`, verdict, tags: [], reviewer, round: 1, sessionId: 's', ...extra });

test('per-reviewer counts, agreement, disagreements; skips and silent re-shows do not count', () => {
  const eff = [
    rec('Sam', 'a', 'keep'), rec('Alex', 'a', 'keep'), rec('Sam', 'b', 'reject'), rec('Alex', 'b', 'keep'),
    rec('Sam', 'c', 'keep'), rec('Alex', 'c', 'skip'), rec('Sam', 'c', 'keep', { reshowOf: 'x' }), rec('Sam', 'd', 'maybe'), rec('Alex', 'd', 'maybe'),
  ];
  const r = reviewerReport(eff);
  assert.equal(r.reviewers.Sam.answers, 4); assert.equal(r.reviewers.Alex.skips, 1);
  assert.equal(r.pairwise.length, 1); assert.equal(r.pairwise[0].n, 3); assert.ok(Math.abs(r.pairwise[0].agreement - 2 / 3) < 1e-9);
  assert.equal(r.disagreements.length, 1); assert.equal(r.disagreements[0].item_id, 'b');
});

test('label sets: consensus needs a clear majority, owner-only is one person, the hold-out set is kept apart, a changed mind counts once', () => {
  const eff = [
    rec('Sam', 'a', 'keep'), rec('Alex', 'a', 'keep'), rec('Kim', 'a', 'reject'),            // consensus keep (2 of 3)
    rec('Sam', 'b', 'keep'), rec('Alex', 'b', 'reject'),                                      // tie: unresolved
    rec('Sam', 'c', 'keep'),                                                                    // one reviewer only
    rec('Sam', 'h', 'keep', { holdout: true }), rec('Alex', 'h', 'keep', { holdout: true }), // held out
    rec('Sam', 'e', 'reject'), rec('Sam', 'e', 'keep'),                                       // changed mind
  ];
  const s = labelSets(eff, { owner: 'Sam' });
  assert.deepEqual(s.consensus.map((c) => [c.item_id, c.verdict, c.agreeing]), [['a', 'keep', 2]]);
  assert.deepEqual(s.unresolved, ['cull:b:c']);
  assert.deepEqual(s.owner.map((c) => c.item_id).sort(), ['a', 'b', 'c', 'e']);
  assert.equal(s.owner.find((c) => c.item_id === 'e').verdict, 'keep');
  assert.equal(s.byReviewer.Alex.length, 2); assert.equal(s.holdout.length, 2);
  assert.ok(![...s.consensus, ...s.owner, ...Object.values(s.byReviewer).flat()].some((c) => c.item_id === 'h'), 'hold-out never reaches a training set');
});

test('the plain progress line: model agreement on held-out cards, by round, with an honest note when there are few', () => {
  const mk = (round, scoreYes, verdict, i) => rec('Sam', `h${round}${i}`, verdict, { holdout: true, model_score: scoreYes, round });
  const eff = [];
  for (let i = 0; i < 100; i++) eff.push(mk(2, 0.9, i < 81 ? 'keep' : 'reject', i));       // round 2: model says keep; owner agrees on 81
  for (let i = 0; i < 40; i++) eff.push(mk(1, 0.9, i < 30 ? 'keep' : 'reject', i));        // round 1: 75%
  eff.push(rec('Sam', 'x', 'maybe', { holdout: true, model_score: 0.9 }), rec('Sam', 'y', 'keep', { holdout: false, model_score: 0.1 }));
  const h = heldOutAgreement(eff);
  assert.equal(h.cull[2].n, 100); assert.equal(h.cull[2].agree, 81);
  assert.deepEqual(progressLines(eff), ['The cull model now agrees with you on 81% of 100 held-out photos (the round before: 75% of 40).']);
  assert.match(progressLines(eff.slice(100), { minHeldOut: 100 })[0], /too few to rely on yet/);
});

test('ingest writes the label sets and prints reviewers, kappa and the progress line', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'swipe-learn-'));
  const header = { type: 'header', format: 'inflight-swipe/1', appVersion: '1.2.0', exportedAt: '2026-11-29T10:00:00Z', records: 0 };
  const mk = (reviewer) => [header, ...['a', 'b', 'c', 'd'].map((c, i) => rec(reviewer, c, reviewer === 'Alex' && i === 1 ? 'reject' : 'keep')), rec(reviewer, 'h', 'keep', { holdout: true, model_score: 0.9 })];
  await writeFile(join(dir, 'sam.jsonl'), mk('Sam').map((r) => JSON.stringify(r)).join('\n') + '\n');
  await writeFile(join(dir, 'alex.jsonl'), mk('Alex').map((r) => JSON.stringify(r)).join('\n') + '\n');
  const { rep } = await ingest(dir, { owner: 'Sam' });
  const text = formatReport(rep);
  assert.match(text, /Reviewers:/); assert.match(text, /Alex and Sam: 5 shared cards/); assert.match(text, /Cohen's kappa/); assert.match(text, /too few shared cards to trust/);
  assert.match(text, /Progress on held-out cards/); assert.match(text, /The cull model now agrees with you on 100% of 2 held-out photos/);
  const files = await readdir(join(dir, 'ingested', 'labels'));
  assert.deepEqual(files.sort(), ['by-reviewer', 'consensus.jsonl', 'holdout.jsonl', 'owner-only.jsonl']);
  assert.equal((await readFile(join(dir, 'ingested', 'disagreements.jsonl'), 'utf8')).trim().split('\n').length, 1);
  assert.equal((await readdir(join(dir, 'ingested', 'labels', 'by-reviewer'))).length, 2);
});

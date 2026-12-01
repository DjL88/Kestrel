import assert from 'node:assert/strict';
import test from 'node:test';
import { BEST_SCORE, bestScoreCut, choosePicks, suggestedPickCount, tierFor, type PickItem } from './shootPicks';

const ALL = { spreadBursts: true, spreadScenes: true };

test('best is the top of a burst among the shoot\'s highest scores: about 22 % of the shoot, never splitting equal scores', () => {
  // A camera-sharpened shoot of 400 frames in 100 bursts: the burst tops nearly all score 85-99.
  const tops = Array.from({ length: 100 }, (_, i) => 99 - (i % 15));
  const cut = bestScoreCut(tops, 400);
  const atOrAbove = tops.filter((s) => s >= cut).length;
  assert.ok(atOrAbove >= 88 && atOrAbove <= 94, `${atOrAbove} burst tops reach the cut ${cut} (about 88 = 22 % of 400)`);
  assert.equal(bestScoreCut(tops), bestScoreCut(tops, 100), 'the shoot size defaults to the number of tops');
  assert.ok(bestScoreCut(tops) > cut, 'fewer photos: a higher cut');
  assert.equal(tierFor(cut, 0, cut), 'best');
  assert.equal(tierFor(cut - 0.5, 0, cut), 'good', 'a burst\'s top frame below the cut is good, never review for that');
  assert.equal(tierFor(99, 1, cut), 'good', 'not the top of its burst');
  // Never below the fixed bar, and a small shoot may still have a few.
  assert.equal(bestScoreCut([60, 55, 50]), BEST_SCORE);
  assert.equal(bestScoreCut([90, 88, 86, 70]), 86, 'at least three in a small shoot');
  assert.equal(bestScoreCut([]), BEST_SCORE);
  assert.equal(tierFor(80, 0), 'best', 'without a cut: the fixed bar, as before');
});

/** A shoot written as scenes of bursts: [[burst sizes...], ...]; score from (scene, burst, frame). */
function shoot(scenes: number[][], score: (s: number, b: number, f: number) => number): PickItem[] {
  const out: PickItem[] = [];
  let at = 0;
  scenes.forEach((bursts, s) => bursts.forEach((size, b) => {
    const frames: PickItem[] = [];
    for (let f = 0; f < size; f += 1) {
      frames.push({ id: `s${s}b${b}f${f}`, order: out.length + f, score: score(s, b, f), decision: null, rating: 0, groupId: `s${s}b${b}f0`, groupRank: 0, scene: s, takenAt: at });
      at += 200;
    }
    frames.slice().sort((x, y) => y.score - x.score).forEach((frame, rank) => { frame.groupRank = rank; });
    out.push(...frames);
    at += 20_000;
  }));
  return out;
}
const groupOf = (items: readonly PickItem[], id: string) => items.find((item) => item.id === id)!.groupId;
const sceneOf = (items: readonly PickItem[], id: string) => items.find((item) => item.id === id)!.scene;

// ---------------------------------------------------------------- tiers and counts

test('tiers: best only for the top of its group, good for strong frames, review otherwise (never reject)', () => {
  assert.equal(tierFor(90, 0), 'best');
  assert.equal(tierFor(72, 0), 'best');
  assert.equal(tierFor(90, 1), 'good');
  assert.equal(tierFor(71.9, 0), 'good');
  assert.equal(tierFor(50, 3), 'good');
  assert.equal(tierFor(49, 0), 'review');
  assert.equal(tierFor(0, 0), 'review');
  assert.equal(tierFor(NaN, 0), 'review');
});

test('suggested pick count: everything in a small shoot, else about a tenth between 20 and 50', () => {
  assert.equal(suggestedPickCount(0), 0);
  assert.equal(suggestedPickCount(12), 12);
  assert.equal(suggestedPickCount(20), 20);
  assert.equal(suggestedPickCount(25), 20);
  assert.equal(suggestedPickCount(100), 20);
  assert.equal(suggestedPickCount(300), 30);
  assert.equal(suggestedPickCount(449), 45);
  assert.equal(suggestedPickCount(1000), 50);
  assert.equal(suggestedPickCount(12_000), 50);
  assert.equal(suggestedPickCount(NaN), 0);
  assert.equal(suggestedPickCount(-4), 0);
  for (let n = 0; n < 2000; n += 7) assert.ok(suggestedPickCount(n) <= n);
});

// ---------------------------------------------------------------- picking

test('rejected photos are never picked, even when they score best and nothing else is left', () => {
  const items = shoot([[1, 1, 1, 1]], (_s, b) => 100 - b);
  items[0].decision = 'reject';
  items[2].decision = 'reject';
  const result = choosePicks(items, { count: 10, ...ALL });
  assert.deepEqual(result.ids, ['s0b1f0', 's0b3f0']);
  assert.equal(result.summary.picked, 2);
  assert.equal(result.summary.of, 4);
  for (const spread of [true, false]) {
    const ids = choosePicks(items, { count: 3, spreadBursts: spread, spreadScenes: spread }).ids;
    assert.ok(!ids.includes('s0b0f0') && !ids.includes('s0b2f0'));
  }
});

test('kept and starred photos come first, by rating then score, before any better-scoring unchosen photo', () => {
  const items = shoot([[1, 1, 1, 1, 1, 1]], (_s, b) => 90 - b * 10); // b0 best ... b5 worst
  items[5].rating = 3;            // worst score, three stars
  items[4].decision = 'keep';      // kept, no stars
  items[3].rating = 5;            // five stars
  items[2].rating = 3;            // three stars, better score than items[5]
  const result = choosePicks(items, { count: 5, ...ALL });
  assert.deepEqual(result.ids, ['s0b3f0', 's0b2f0', 's0b5f0', 's0b4f0', 's0b0f0']);
  assert.equal(result.summary.personFirst, 4);
  // Asking for fewer than the person chose: still only their choices, highest rating first.
  assert.deepEqual(choosePicks(items, { count: 2, ...ALL }).ids, ['s0b3f0', 's0b2f0']);
});

test('the person\'s keeps win even inside one burst and even without spreading', () => {
  const items = shoot([[6], [1, 1]], (s, _b, f) => (s === 0 ? 95 - f : 60));
  items[5].decision = 'keep'; // the worst frame of the big burst
  const ids = choosePicks(items, { count: 2, spreadBursts: false, spreadScenes: false }).ids;
  assert.deepEqual(ids, ['s0b0f5', 's0b0f0']);
});

test('spreading bursts: one frame per burst before a second from any burst', () => {
  const items = shoot([[8, 1, 1, 1]], (_s, b, f) => (b === 0 ? 99 - f : 70 - b));
  const spread = choosePicks(items, { count: 4, spreadBursts: true, spreadScenes: false });
  assert.deepEqual(spread.ids, ['s0b0f0', 's0b1f0', 's0b2f0', 's0b3f0']);
  assert.equal(spread.summary.bursts, 4);
  const plain = choosePicks(items, { count: 4, spreadBursts: false, spreadScenes: false });
  assert.deepEqual(plain.ids, ['s0b0f0', 's0b0f1', 's0b0f2', 's0b0f3']);
  assert.equal(plain.summary.bursts, 1);
  // More places than bursts: the second round takes each burst's next best.
  const six = choosePicks(items, { count: 6, spreadBursts: true, spreadScenes: false }).ids;
  assert.equal(six.filter((id) => groupOf(items, id) === 's0b0f0').length, 3);
  assert.deepEqual(six.slice(0, 3), ['s0b0f0', 's0b0f1', 's0b0f2'], 'returned best first');
});

test('spreading scenes: every scene gets a place, the rest in proportion to size', () => {
  // Scene 0: ten single moments scoring 90+; scene 1: four moments scoring 60s; scene 2: two moments scoring 50s.
  const items = shoot([Array(10).fill(1), Array(4).fill(1), Array(2).fill(1)], (s, b) => [90, 60, 50][s] + 5 - b * 0.1);
  const spread = choosePicks(items, { count: 8, ...ALL });
  const perScene = [0, 1, 2].map((s) => spread.ids.filter((id) => sceneOf(items, id) === s).length);
  assert.ok(perScene.every((n) => n >= 1), perScene.join());
  assert.ok(perScene[0] > perScene[1] && perScene[1] >= perScene[2], perScene.join());
  assert.equal(spread.summary.scenes, 3);
  const plain = choosePicks(items, { count: 8, spreadBursts: true, spreadScenes: false });
  assert.ok(plain.ids.every((id) => sceneOf(items, id) === 0));
  assert.equal(plain.summary.scenes, 1);
});

test('a realistic shoot: long bursts of one bird do not take every place', () => {
  // Scene 0: three long bursts of a heron; scene 1: a few singles of a kingfisher; scene 2: one burst of a plane.
  const items = shoot([[30, 25, 20], [1, 1, 1, 1], [12]], (s, b, f) => (s === 0 ? 92 - b - f * 0.2 : s === 1 ? 74 - b : 68 - f * 0.5));
  const result = choosePicks(items, { count: 20, ...ALL });
  assert.equal(result.ids.length, 20);
  assert.equal(result.summary.scenes, 3);
  assert.ok(result.summary.bursts >= 8, `bursts ${result.summary.bursts}`);
  for (const scene of [1, 2]) assert.ok(result.ids.some((id) => sceneOf(items, id) === scene));
  // Each burst's best frame is in.
  for (const best of ['s0b0f0', 's0b1f0', 's0b2f0', 's2b0f0']) assert.ok(result.ids.includes(best), best);
  assert.equal(new Set(result.ids).size, 20);
});

test('count edge cases: zero, more than there are, fractions and nonsense', () => {
  const items = shoot([[3, 2]], (_s, b, f) => 80 - b * 10 - f);
  assert.deepEqual(choosePicks(items, { count: 0, ...ALL }).ids, []);
  assert.equal(choosePicks(items, { count: 100, ...ALL }).ids.length, 5);
  assert.equal(choosePicks(items, { count: 2.9, ...ALL }).ids.length, 2);
  assert.equal(choosePicks(items, { count: NaN, ...ALL }).ids.length, 0);
  const empty = choosePicks([], { count: 10, ...ALL });
  assert.deepEqual(empty, { ids: [], summary: { picked: 0, of: 0, scenes: 0, bursts: 0, personFirst: 0 } });
});

test('deterministic and order-independent: the same shoot in any input order gives the same picks', () => {
  const items = shoot([[5, 3, 1], [4, 4], [2, 1, 1]], (s, b, f) => ((s * 31 + b * 17 + f * 7) % 40) + 40);
  items[3].rating = 2;
  items[9].decision = 'keep';
  items[1].decision = 'reject';
  const a = choosePicks(items, { count: 9, ...ALL });
  const b = choosePicks(items.slice().reverse(), { count: 9, ...ALL });
  assert.deepEqual(a, b);
  assert.ok(!a.ids.includes(items[1].id));
  assert.deepEqual(a.ids.slice(0, 2), [items[3].id, items[9].id]);
});

test('a repeated id is counted once', () => {
  const items = shoot([[1, 1]], (_s, b) => 80 - b);
  const result = choosePicks([...items, { ...items[0] }], { count: 5, ...ALL });
  assert.deepEqual(result.ids, ['s0b0f0', 's0b1f0']);
  assert.equal(result.summary.of, 2);
});

test('a frame with no subject while the subject is elsewhere in its scene is never Best: "To look at", never a rejection', () => {
  assert.equal(tierFor(99, 0, BEST_SCORE), 'best');
  assert.equal(tierFor(99, 0, BEST_SCORE, true), 'review');
  assert.equal(tierFor(60, 1, BEST_SCORE, true), 'review');
  assert.equal(tierFor(99, 0, BEST_SCORE, false), 'best', 'unchanged without the mark');
});

// Review of #2164: the Pick followed the score alone, so the bare branch (95) was its burst's Pick over the bird (90, 85).
test('an empty frame (the subject elsewhere in its scene) is never a burst Pick while a frame with the subject is there', () => {
  const frame = (id: string, order: number, score: number, groupId: string, groupRank: number, subjectElsewhere?: boolean): PickItem =>
    ({ id, order, score, decision: null, rating: 0, groupId, groupRank, scene: 0, ...(subjectElsewhere ? { subjectElsewhere } : {}) });
  const items = [
    frame('k1', 0, 90, 'k1', 1), frame('k2', 1, 95, 'k1', 2, true), frame('k3', 2, 85, 'k1', 0),
    frame('o1', 3, 80, 'o1', 0), frame('o2', 4, 70, 'o1', 1),
  ];
  const spread = choosePicks(items, { count: 2, ...ALL });
  assert.deepEqual(spread.ids, ['k1', 'o1'], 'one per burst: the bird, not the higher-scoring bare branch');
  const all = choosePicks(items, { count: 5, ...ALL });
  assert.equal(all.ids.length, 5, 'never dropped: still picked when there is room');
  assert.ok(all.ids.indexOf('k2') > all.ids.indexOf('k3'), 'after every frame with the subject in its burst');
  const noSpread = choosePicks(items, { count: 1, spreadBursts: false, spreadScenes: false });
  assert.deepEqual(noSpread.ids, ['k1']);
  // The person's own choice still comes first: keeping the empty frame makes it a Pick.
  const kept = choosePicks(items.map((i) => (i.id === 'k2' ? { ...i, decision: 'keep' as const } : i)), { count: 1, ...ALL });
  assert.deepEqual(kept.ids, ['k2']);
  // Without the mark: exactly as before (the score decides).
  assert.deepEqual(choosePicks(items.map(({ subjectElsewhere: _s, ...i }) => i), { count: 2, ...ALL }).ids, ['k2', 'o1']);
});
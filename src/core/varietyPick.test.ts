import assert from 'node:assert/strict';
import test from 'node:test';
import { pickWithVariety, scenesOf, shareOut, SCENE_PAUSE_MS, type VarietyCandidate } from './varietyPick';
import { planFinish, type FinishCandidate } from './finishPlan';

interface Shot extends VarietyCandidate { score: number; stars?: number }
const SECOND = 1000, MINUTE = 60 * SECOND;
/** A shoot written as scenes of bursts: [[burst sizes...], ...]. Frames a second apart in a burst, ten seconds between bursts, ten minutes between scenes. */
function shoot(scenes: number[][], score: (scene: number, burst: number, frame: number) => number): Shot[] {
  const out: Shot[] = [];
  let at = 0;
  scenes.forEach((bursts, s) => {
    bursts.forEach((size, b) => {
      for (let f = 0; f < size; f += 1) {
        out.push({ id: `s${s}b${b}f${f}`, sequenceIndex: out.length, burstGroupId: size > 1 ? `s${s}b${b}` : null, exif: { capturedAtMs: at }, score: score(s, b, f) });
        at += SECOND;
      }
      at += 10 * SECOND;
    });
    at += 10 * MINUTE;
  });
  return out;
}
const best = (shots: readonly Shot[]) => shots.slice().sort((a, b) => b.score - a.score || a.sequenceIndex - b.sequenceIndex);
const noTier = () => 0;

test('scenes are split at pauses that are long for the shoot, and a photo with no time stays with the one before it', () => {
  const shots = shoot([[5, 5], [5], [1, 1, 1]], () => 1);
  const scene = scenesOf(shots);
  assert.deepEqual([...new Set(shots.map((shot) => scene.get(shot.id)))], [0, 1, 2]);
  assert.equal(scene.get('s0b1f4'), 0);
  assert.equal(scene.get('s1b0f0'), 1);
  // Ten seconds between bursts is no scene break; a minute is the least that ever is.
  assert.ok(10 * SECOND < SCENE_PAUSE_MS);
  // A slow, steady shoot (a frame every five minutes) is one scene: the pause must be long FOR THIS SHOOT.
  const slow = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, sequenceIndex: i, exif: { capturedAtMs: i * 5 * MINUTE } }));
  assert.deepEqual([...new Set(slow.map((shot) => scenesOf(slow).get(shot.id)))], [0]);
  // No capture times at all: one scene, never an invented one.
  const untimed = Array.from({ length: 6 }, (_, i) => ({ id: `u${i}`, sequenceIndex: i }));
  assert.deepEqual([...new Set(untimed.map((shot) => scenesOf(untimed).get(shot.id)))], [0]);
  // A photo with no time takes the scene of the photo before it in sequence.
  const mixed = [...shots];
  mixed.splice(11, 0, { id: 'gap', sequenceIndex: 10.5, score: 1 });
  assert.equal(scenesOf(mixed).get('gap'), 1);
});

test('one burst does not fill the pick: every moment gives a frame before any moment gives a second', () => {
  // One scene. A burst of 30 sharp frames (the best scores in the shoot) and ten single photos that score lower.
  const shots = shoot([[30, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]], (_, burst, frame) => (burst === 0 ? 0.95 - frame * 0.001 : 0.6 - burst * 0.01));
  const ranked = best(shots);
  const scene = scenesOf(shots);
  const plain = ranked.slice(0, 10);
  assert.ok(plain.every((shot) => shot.burstGroupId === 's0b0'), 'plain best-10 is ten frames of the one burst');
  const picked = pickWithVariety(ranked, 10, noTier, (shot) => scene.get(shot.id)!);
  assert.equal(picked.length, 10);
  assert.equal(picked.filter((shot) => shot.burstGroupId === 's0b0').length, 1, 'the burst gives its best frame, once');
  assert.equal(picked[0].id, 's0b0f0', 'and it is the best frame, first');
  // Ask for more than there are moments, and the burst then gives second frames.
  const more = pickWithVariety(ranked, 14, noTier, (shot) => scene.get(shot.id)!);
  assert.equal(more.length, 14);
  assert.equal(more.filter((shot) => shot.burstGroupId === 's0b0').length, 4);
  assert.deepEqual(more.filter((shot) => shot.burstGroupId === 's0b0').map((shot) => shot.id), ['s0b0f0', 's0b0f1', 's0b0f2', 's0b0f3']);
});

test('every scene gets a place, and the rest go in proportion to what each scene holds', () => {
  // A long session of 40 moments that all score highest, a middling one of 12, and a short one of 3 that scores lowest.
  const shots = shoot([Array(40).fill(1), Array(12).fill(1), Array(3).fill(1)], (s, b) => [0.9, 0.7, 0.5][s] - b * 0.001);
  const ranked = best(shots);
  const scene = scenesOf(shots);
  assert.ok(ranked.slice(0, 20).every((shot) => scene.get(shot.id) === 0), 'plain best-20 never leaves the first scene');
  const picked = pickWithVariety(ranked, 20, noTier, (shot) => scene.get(shot.id)!);
  const perScene = [0, 1, 2].map((s) => picked.filter((shot) => scene.get(shot.id) === s).length);
  assert.equal(picked.length, 20);
  assert.deepEqual(perScene, shareOut([40, 12, 3], 20));
  assert.ok(perScene[2] >= 1 && perScene[1] >= 3 && perScene[0] > perScene[1], `spread ${perScene}`);
  // Inside each scene the best are the ones taken.
  for (const s of [0, 1, 2]) {
    const own = ranked.filter((shot) => scene.get(shot.id) === s);
    assert.deepEqual(picked.filter((shot) => scene.get(shot.id) === s).map((shot) => shot.id), own.slice(0, perScene[s]).map((shot) => shot.id));
  }
  // Fewer places than scenes: the scenes with the best photos get them.
  assert.deepEqual(pickWithVariety(ranked, 2, noTier, (shot) => scene.get(shot.id)!).map((shot) => scene.get(shot.id)), [0, 1]);
});

test('the person\'s own standing is never traded for variety', () => {
  // Five frames of one burst are starred; everything else scores well but has no stars.
  const shots = shoot([[5, 1, 1, 1], [1, 1, 1]], () => 0.8).map((shot) => (shot.burstGroupId === 's0b0' ? { ...shot, stars: 5 } : shot));
  const ranked = shots.slice().sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0) || b.score - a.score || a.sequenceIndex - b.sequenceIndex);
  const scene = scenesOf(shots);
  const picked = pickWithVariety(ranked, 6, (shot) => shot.stars ?? 0, (shot) => scene.get(shot.id)!);
  assert.equal(picked.filter((shot) => shot.stars === 5).length, 5, 'all five starred frames, though they are one burst');
  assert.equal(picked.length, 6);
});

test('the pick is returned best first, is never longer than asked, and asking for everything changes nothing', () => {
  const shots = shoot([[4, 1, 1], [3, 1]], (s, b, f) => 0.9 - s * 0.1 - b * 0.02 - f * 0.001);
  const ranked = best(shots);
  const scene = scenesOf(shots);
  const sceneOf = (shot: Shot) => scene.get(shot.id)!;
  for (const count of [0, 1, 3, 5, 9, 10, 50]) {
    const picked = pickWithVariety(ranked, count, noTier, sceneOf);
    assert.equal(picked.length, Math.min(count, ranked.length));
    assert.deepEqual(picked.map((shot) => ranked.indexOf(shot)), picked.map((shot) => ranked.indexOf(shot)).slice().sort((a, b) => a - b), 'best first');
    assert.equal(new Set(picked.map((shot) => shot.id)).size, picked.length, 'no photo twice');
  }
  assert.deepEqual(pickWithVariety(ranked, ranked.length, noTier, sceneOf), ranked);
  assert.deepEqual(pickWithVariety(ranked, Number.NaN, noTier, sceneOf), []);
  assert.deepEqual(pickWithVariety(ranked, 4, noTier, sceneOf), pickWithVariety(ranked, 4, noTier, sceneOf), 'the same request gives the same pick');
});

test('places are shared one each first, then in proportion, never more than a group holds', () => {
  assert.deepEqual(shareOut([150, 40, 3], 50), [37, 11, 2]);
  assert.deepEqual(shareOut([10, 10, 10], 2), [1, 1, 0]);
  assert.deepEqual(shareOut([1, 1, 100], 10), [1, 1, 8]);
  assert.deepEqual(shareOut([2, 2], 10), [2, 2]);
  assert.deepEqual(shareOut([5, 0, 5], 4), [2, 0, 2]);
  assert.deepEqual(shareOut([], 4), []);
  for (const [sizes, places] of [[[7, 3, 9, 1], 12], [[40, 12, 3], 20], [[1, 1, 1, 1], 3], [[1000, 1], 50]] as const) {
    const share = shareOut(sizes, places);
    assert.equal(share.reduce((sum, value) => sum + value, 0), Math.min(places, sizes.reduce((sum: number, value) => sum + value, 0)));
    share.forEach((value, i) => assert.ok(value <= sizes[i]));
  }
});

test('Finish best uses it: "best 6" of a shoot is spread over its scenes and bursts, and "all" is still everything in order', () => {
  // Scored by Auto pick (cullScore), no stars: a burst of 20 that scores highest, then two more scenes. Nine moments in all.
  const frames: FinishCandidate[] = shoot([[20, 1, 1], [6, 1, 1, 1], [1, 1]], (s, b, f) => 0.9 - s * 0.15 - b * 0.01 - f * 0.0001)
    .map(({ score, ...shot }) => ({ ...shot, cullScore: score }));
  // The top six by score alone are six frames of the one burst.
  assert.ok(frames.slice().sort((a, b) => b.cullScore! - a.cullScore!).slice(0, 6).every((frame) => frame.burstGroupId === 's0b0'));
  const plan = planFinish(frames, { kind: 'count', count: 6 });
  assert.equal(plan.items.length, 6);
  assert.equal(plan.summary.asked, 6);
  const scene = scenesOf(frames);
  assert.deepEqual([...new Set(plan.items.map((frame) => scene.get(frame.id)))].sort(), [0, 1, 2], 'all three scenes are there');
  const bursts = plan.items.map((frame) => frame.burstGroupId).filter(Boolean);
  assert.equal(new Set(bursts).size, bursts.length, 'no burst gives two frames while other moments are left out');
  assert.equal(plan.items[0].id, 's0b0f0', 'the best photo of the shoot is still first');
  // Ask for one more than there are moments, and only then does a burst give a second frame: the best burst's.
  const ten = planFinish(frames, { kind: 'count', count: 10 }).items;
  assert.equal(ten.length, 10);
  assert.deepEqual(ten.filter((frame) => frame.burstGroupId === 's0b0').map((frame) => frame.id), ['s0b0f0', 's0b0f1']);
  assert.equal(ten.filter((frame) => frame.burstGroupId === 's1b0').length, 1);
  // A star still outranks everything: a starred frame from the last scene comes first.
  const starred = frames.map((frame) => (frame.id === 's2b1f0' ? { ...frame, rating: 5 } : frame));
  assert.equal(planFinish(starred, { kind: 'count', count: 3 }).items[0].id, 's2b1f0');
  // "All" is not a pick: every photo, in rank order.
  assert.equal(planFinish(frames, { kind: 'all' }).items.length, frames.length);
});

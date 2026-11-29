import assert from 'node:assert/strict';
import test from 'node:test';
import { groupShoot, type GroupInput } from './cullGrouping';
import { dhashDistance } from './cullSignals';

/** A hash `bits` bits away from `base` (flipping the lowest bits). */
function near(base: string, bits: number): string {
  let value = BigInt(`0x${base}`);
  for (let i = 0; i < bits; i += 1) value ^= 1n << BigInt(i);
  return value.toString(16).padStart(16, '0');
}
const A = '0123456789abcdef';
const B = 'fedcba9876543210';
const C = 'f0f0f0f00f0f0f0f';
const GREEN: [number, number, number] = [0.55, -0.06, 0.05];
const BLUE: [number, number, number] = [0.6, -0.02, -0.12];

let order = 0;
function shot(id: string, takenAt: number | undefined, dhash: string, score = 50, meanLab: [number, number, number] = GREEN): GroupInput {
  return { id, order: order++, takenAt, dhash, meanLab, score };
}

test('test hashes are as far apart as the cases need', () => {
  assert.ok(dhashDistance(A, B) > 18 && dhashDistance(A, C) > 18 && dhashDistance(B, C) > 18);
  assert.equal(dhashDistance(A, near(A, 5)), 5);
});

test('a burst is frames close in time with a similar picture; it is ranked by score', () => {
  const items = [
    shot('a1', 0, A, 60), shot('a2', 200, near(A, 4), 80), shot('a3', 400, near(A, 9), 70),
    shot('b1', 5000, B, 40),
  ];
  const g = groupShoot(items);
  assert.equal(g.get('a1')!.groupId, 'a1');
  assert.equal(g.get('a2')!.groupId, 'a1');
  assert.equal(g.get('a3')!.groupId, 'a1');
  assert.equal(g.get('a1')!.groupSize, 3);
  assert.deepEqual(['a2', 'a3', 'a1'].map((id) => g.get(id)!.groupRank), [0, 1, 2]);
  assert.deepEqual(g.get('b1'), { groupId: 'b1', groupRank: 0, groupSize: 1, scene: 0 });
});

test('a burst splits when the picture changes, even within the time gap', () => {
  const g = groupShoot([shot('x1', 0, A), shot('x2', 300, near(A, 3)), shot('y1', 600, B), shot('y2', 900, near(B, 2))]);
  assert.equal(g.get('x2')!.groupId, 'x1');
  assert.equal(g.get('y1')!.groupId, 'y1');
  assert.equal(g.get('y2')!.groupId, 'y1');
});

test('a gap over 1.5 s ends a burst unless the next frame is a near-duplicate', () => {
  const g = groupShoot([shot('p1', 0, A), shot('p2', 3000, near(A, 12)), shot('q1', 10_000, B), shot('q2', 16_000, near(B, 5)), shot('q3', 40_000, near(B, 1))]);
  assert.equal(g.get('p2')!.groupId, 'p2', 'similar but not a near-duplicate, after a pause: its own group');
  assert.equal(g.get('q2')!.groupId, 'q1', 'a near-duplicate six seconds later joins');
  assert.equal(g.get('q3')!.groupId, 'q3', 'too long after: its own group');
});

test('a near-duplicate rejoins its group across an interruption', () => {
  const g = groupShoot([shot('m1', 0, A), shot('m2', 300, near(A, 2)), shot('n1', 2500, C), shot('m3', 6000, near(A, 3))]);
  assert.equal(g.get('m3')!.groupId, 'm1');
  assert.equal(g.get('m1')!.groupSize, 3);
  assert.equal(g.get('n1')!.groupSize, 1);
});

test('one odd frame inside a burst does not split it (compared with the last few frames)', () => {
  const g = groupShoot([shot('r1', 0, A), shot('r2', 150, near(A, 2)), shot('odd', 300, B), shot('r3', 450, near(A, 4))]);
  assert.equal(g.get('odd')!.groupId, 'odd');
  assert.equal(g.get('r3')!.groupId, 'r1', 'the burst goes on after the odd frame (near-duplicate of r2)');
});

test('without times, bursts are consecutive by order and still split on a different picture', () => {
  const g = groupShoot([shot('u1', undefined, A), shot('u2', undefined, near(A, 10)), shot('u3', undefined, B), shot('u4', undefined, near(B, 8))]);
  assert.equal(g.get('u2')!.groupId, 'u1');
  assert.equal(g.get('u3')!.groupId, 'u3');
  assert.equal(g.get('u4')!.groupId, 'u3');
  assert.equal(g.get('u1')!.scene, 0);
});

test('photos are walked in capture time, not file order, when every photo has a time', () => {
  order = 0;
  const g = groupShoot([shot('late', 900, near(A, 2), 55), shot('early', 0, A, 50), shot('other', 400, near(A, 1), 90)]);
  assert.equal(g.get('late')!.groupId, 'late', 'group id is the first member by order');
  assert.equal(g.get('early')!.groupId, 'late');
  assert.equal(g.get('other')!.groupRank, 0);
});

test('scenes: a pause of a minute or more, or a clear change of colour, starts a new scene', () => {
  const g = groupShoot([
    shot('s0a', 0, A), shot('s0b', 20_000, B),
    shot('s1a', 90_000, C),                                  // a 70 s pause
    shot('s2a', 100_000, A, 50, BLUE),                       // same time-run, very different colour
    shot('s2b', 110_000, B, 50, [0.61, -0.02, -0.11]),       // close in colour to the one before
  ]);
  assert.deepEqual(['s0a', 's0b', 's1a', 's2a', 's2b'].map((id) => g.get(id)!.scene), [0, 0, 1, 2, 2]);
});

test('every photo is placed once; repeated ids, odd scores and empty input are fine', () => {
  assert.equal(groupShoot([]).size, 0);
  const g = groupShoot([shot('d', 0, A, NaN), shot('d', 100, A, 90), shot('e', 200, near(A, 1), 10)]);
  assert.equal(g.size, 2);
  assert.equal(g.get('e')!.groupRank, 0, 'a NaN score ranks last');
  assert.equal(g.get('d')!.groupRank, 1);
  const bad = groupShoot([shot('h1', 0, 'not-a-hash'), shot('h2', 100, 'not-a-hash')]);
  assert.equal(bad.get('h2')!.groupId, 'h2', 'unreadable hashes never group');
});

test('groups of a long shoot are deterministic', () => {
  order = 0;
  const items: GroupInput[] = [];
  // Runs of ten frames 0.7 s apart, 15 s between runs, alternating between two subjects.
  for (let i = 0; i < 300; i += 1) items.push(shot(`f${i}`, i * 700 + Math.floor(i / 10) * 15_000, i % 20 < 10 ? near(A, i % 5) : near(B, i % 4), (i * 37) % 100));
  const a = groupShoot(items), b = groupShoot(items.slice().reverse());
  for (const item of items) assert.deepEqual(a.get(item.id), b.get(item.id));
  const groups = new Set([...a.values()].map((p) => p.groupId));
  assert.equal(groups.size, 30);
});

// ---------------------------------------------------------------- V1's rules: camera bodies and the person's choice

const body = (item: GroupInput, camera: string | undefined): GroupInput => (camera ? { ...item, camera } : item);

test('two camera bodies shooting the same scene with interleaved shutters make one burst each', () => {
  order = 0;
  const items: GroupInput[] = [];
  for (let i = 0; i < 4; i += 1) {
    items.push(body(shot(`z8-${i}`, i * 100, near(A, i), 50 + i), 'NIKON Z 8'));
    items.push(body(shot(`z5-${i}`, 50 + i * 100, near(A, 8 + i), 60 - i), 'NIKON Z 5II'));
  }
  const g = groupShoot(items);
  for (let i = 0; i < 4; i += 1) {
    assert.equal(g.get(`z8-${i}`)!.groupId, 'z8-0', `z8-${i}`);
    assert.equal(g.get(`z5-${i}`)!.groupId, 'z5-0', `z5-${i}`);
  }
  assert.equal(g.get('z8-3')!.groupRank, 0, 'each body has its own best frame');
  assert.equal(g.get('z5-0')!.groupRank, 0);
});

test('two bodies on different subjects, interleaved, still give each body its whole burst', () => {
  order = 0;
  const items: GroupInput[] = [];
  for (let i = 0; i < 5; i += 1) {
    items.push(body(shot(`a${i}`, i * 120, near(A, i % 3)), 'Z 8'));
    items.push(body(shot(`b${i}`, 60 + i * 120, near(B, i % 3)), 'Z 5II'));
  }
  const g = groupShoot(items);
  assert.equal(new Set(['a0', 'a1', 'a2', 'a3', 'a4'].map((id) => g.get(id)!.groupId)).size, 1);
  assert.equal(new Set(['b0', 'b1', 'b2', 'b3', 'b4'].map((id) => g.get(id)!.groupId)).size, 1);
  assert.notEqual(g.get('a0')!.groupId, g.get('b0')!.groupId);
});

test('a missing camera tag is unknown, not a different body: it never splits a burst', () => {
  order = 0;
  const items = [0, 1, 2, 3, 4, 5].map((i) => body(shot(`m${i}`, i * 100, near(A, i)), i % 2 ? undefined : 'NIKON Z 8'));
  const g = groupShoot(items);
  assert.equal(new Set(items.map((item) => g.get(item.id)!.groupId)).size, 1);
});

test('a near-duplicate from another body does not join the first body\'s group', () => {
  order = 0;
  const g = groupShoot([body(shot('x1', 0, A), 'Z 8'), body(shot('x2', 3000, near(A, 2)), 'Z 5II'), body(shot('x3', 6000, near(A, 1)), 'Z 8')]);
  assert.equal(g.get('x3')!.groupId, 'x1', 'same body rejoins');
  assert.equal(g.get('x2')!.groupId, 'x2', 'other body stays apart');
});

test('the person\'s own choice holds first place in its burst; a rejected frame drops to last', () => {
  order = 0;
  const items = [shot('k1', 0, A, 90), shot('k2', 100, near(A, 1), 70), shot('k3', 200, near(A, 2), 80)];
  const untouched = groupShoot(items);
  assert.deepEqual(['k1', 'k3', 'k2'].map((id) => untouched.get(id)!.groupRank), [0, 1, 2]);
  const kept = groupShoot([items[0], { ...items[1], decision: 'keep' }, items[2]]);
  assert.equal(kept.get('k2')!.groupRank, 0, 'kept by the person: no other frame is suggested above it');
  const starred = groupShoot([{ ...items[0], decision: 'keep' }, { ...items[1], rating: 3 }, items[2]]);
  assert.equal(starred.get('k2')!.groupRank, 0, 'stars outrank a plain keep');
  const rejected = groupShoot([{ ...items[0], decision: 'reject' }, items[1], items[2]]);
  assert.equal(rejected.get('k3')!.groupRank, 0, 'the next best takes over');
  assert.equal(rejected.get('k1')!.groupRank, 2, 'rejected is last');
  assert.equal(rejected.get('k1')!.groupId, 'k1', 'groups and ids do not move with decisions');
});

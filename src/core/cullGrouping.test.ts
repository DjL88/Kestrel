import assert from 'node:assert/strict';
import test from 'node:test';
import { burstExtras, groupShoot, SUB_BURST_SPAN_MS, type GroupInput } from './cullGrouping';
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
  assert.deepEqual(g.get('b1'), { groupId: 'b1', groupRank: 0, groupSize: 1, scene: 0, sequenceId: 'b1', measuredRank: 0 });
});

test('a timed sequence splits on a clear change of colour, not on the difference hash alone', () => {
  const g = groupShoot([shot('x1', 0, A), shot('x2', 300, near(A, 3)), shot('y1', 600, B, 50, BLUE), shot('y2', 900, near(B, 2), 50, BLUE)]);
  assert.equal(g.get('x2')!.groupId, 'x1');
  assert.equal(g.get('y1')!.groupId, 'y1', 'a different colour within the time gap: a new sequence');
  assert.equal(g.get('y2')!.groupId, 'y1');
  // Same colour, a different plain hash (over plain sky the hash flips at random): one moment.
  const sky = groupShoot([shot('s1', 0, A), shot('s2', 500, B), shot('s3', 1000, C), shot('s4', 1500, near(A, 30))]);
  assert.equal(new Set(['s1', 's2', 's3', 's4'].map((id) => sky.get(id)!.groupId)).size, 1);
});

// ---------------------------------------------------------------- sub-bursts: each moment of a long run is its own burst

test('a long run of continuous shooting is cut into moments of about 2-3 s, each with its own top frame, one sequence', () => {
  order = 0;
  // 21 s of a bird flying past, a frame every 0.25 s, the same picture and colour throughout (as a run against sky).
  const items = Array.from({ length: 84 }, (_, i) => shot(`k${i}`, i * 250, near(A, i % 3), 80 + (i % 7)));
  const g = groupShoot(items);
  const groups = new Map<string, GroupInput[]>();
  for (const item of items) groups.set(g.get(item.id)!.groupId, [...(groups.get(g.get(item.id)!.groupId) ?? []), item]);
  assert.ok(groups.size >= 7 && groups.size <= 11, `${groups.size} moments in 21 s`);
  for (const members of groups.values()) {
    const span = Math.max(...members.map((m) => m.takenAt!)) - Math.min(...members.map((m) => m.takenAt!));
    assert.ok(span <= SUB_BURST_SPAN_MS, `a moment spans ${span} ms`);
    assert.equal(members.filter((m) => g.get(m.id)!.groupRank === 0).length, 1, 'one top frame per moment');
  }
  assert.equal(new Set(items.map((item) => g.get(item.id)!.sequenceId)).size, 1, 'all one run of shooting');
  assert.equal(g.get('k83')!.sequenceId, 'k0');
  // Moments keep their order: a later frame never rejoins an earlier moment of its own run as a "near-duplicate".
  const firsts = [...groups.values()].map((members) => Math.min(...members.map((m) => m.order)));
  const lasts = [...groups.values()].map((members) => Math.max(...members.map((m) => m.order)));
  for (let k = 1; k < firsts.length; k += 1) assert.ok(firsts[k] > lasts[k - 1], 'moments do not interleave');
});

test('EXIF times in whole seconds: a moment covers at most three stamped seconds; frames of one second keep file order', () => {
  order = 0;
  const stamps = [0, 0, 0, 0, 1000, 1000, 1000, 2000, 2000, 3000, 3000, 4000];
  const g = groupShoot(stamps.map((t, i) => shot(`w${i}`, t, near(A, i % 2))));
  assert.deepEqual(stamps.map((_, i) => g.get(`w${i}`)!.groupId), ['w0', 'w0', 'w0', 'w0', 'w0', 'w0', 'w0', 'w0', 'w0', 'w9', 'w9', 'w9']);
});

test('the camera panning onto a new background starts a new moment, before the colour change is a new scene', () => {
  order = 0;
  // Sky to trees to green hill: each frame a little darker and greener than the one before (never a jump of 0.12).
  const lab = (i: number): [number, number, number] => [0.6 - 0.018 * i, -0.004 * i, 0.003 * i];
  const g = groupShoot(Array.from({ length: 12 }, (_, i) => shot(`v${i}`, i * 100, near(A, i % 2), 80, lab(i))));
  const ids = Array.from({ length: 12 }, (_, i) => g.get(`v${i}`)!.groupId);
  assert.ok(new Set(ids).size >= 3, `drifting colour: ${new Set(ids).size} moments`);
  assert.equal(ids[0], ids[1], 'a small change is the same moment');
  assert.equal(new Set(ids.map((_, i) => g.get(`v${i}`)!.sequenceId)).size, 1, 'still one run');
});

test('the textured part of the picture decides a new moment; plain sky, whose hash bits flip at random, never does', () => {
  order = 0;
  const FULL = 'ffffffffffffffff', NONE = '0000000000000000';
  const masked = (item: GroupInput, mask: string): GroupInput => ({ ...item, dhashMask: mask });
  // Textured frames: the picture changes completely half way through (the bird flies out, the trees come in).
  const textured = groupShoot([masked(shot('t1', 0, A), FULL), masked(shot('t2', 200, near(A, 3)), FULL), masked(shot('t3', 400, B), FULL), masked(shot('t4', 600, near(B, 2)), FULL)]);
  assert.equal(textured.get('t2')!.groupId, 't1');
  assert.equal(textured.get('t3')!.groupId, 't3', 'a different textured picture: a new moment');
  assert.equal(textured.get('t4')!.groupId, 't3');
  assert.equal(textured.get('t4')!.sequenceId, 't1');
  // Plain sky: every hash bit is untextured, so however much the plain hash flips, it is one moment.
  const sky = groupShoot([masked(shot('p1', 0, A), NONE), masked(shot('p2', 200, B), NONE), masked(shot('p3', 400, C), NONE)]);
  assert.equal(new Set(['p1', 'p2', 'p3'].map((id) => sky.get(id)!.groupId)).size, 1);
});

test('the subject moving across the frame starts a new moment', () => {
  order = 0;
  const at = (item: GroupInput, x: number, y: number): GroupInput => ({ ...item, subjectAt: [x, y] });
  const g = groupShoot([at(shot('j1', 0, A), 0.2, 0.5), at(shot('j2', 200, A), 0.25, 0.5), at(shot('j3', 400, A), 0.7, 0.45), at(shot('j4', 600, A), 0.72, 0.5)]);
  assert.equal(g.get('j2')!.groupId, 'j1');
  assert.equal(g.get('j3')!.groupId, 'j3');
  assert.equal(g.get('j4')!.groupId, 'j3');
});

test('burstExtras reads the optional measures and leaves out anything malformed', () => {
  const read = burstExtras({ subjectDetail: 12.5, dhashMask: '00ff00ff00ff00ff', focusWindow: { x: 0.2, y: 0.4, w: 0.2, h: 0.2 } });
  assert.equal(read.detail, 12.5);
  assert.equal(read.dhashMask, '00ff00ff00ff00ff');
  assert.ok(Math.abs(read.subjectAt![0] - 0.3) < 1e-9 && Math.abs(read.subjectAt![1] - 0.5) < 1e-9);
  assert.deepEqual(burstExtras({ subjectDetail: Number.NaN, dhashMask: 'xyz', focusWindow: { x: 0.1 } }), {});
  assert.deepEqual(burstExtras({}), {});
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
  assert.equal(g.get('odd')!.groupId, 'r1', 'timed: a wing across the frame is still the same sequence');
  assert.equal(g.get('r3')!.groupId, 'r1');
  order = 0;
  const u = groupShoot([shot('r1', undefined, A), shot('r2', undefined, near(A, 2)), shot('odd', undefined, B), shot('r3', undefined, near(A, 4))]);
  assert.equal(u.get('odd')!.groupId, 'odd', 'without times the hash decides');
  assert.equal(u.get('r3')!.groupId, 'r1', 'and the burst goes on after the odd frame (near-duplicate of r2)');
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
  const bad = groupShoot([shot('h1', undefined, 'not-a-hash'), shot('h2', undefined, 'not-a-hash')]);
  assert.equal(bad.get('h2')!.groupId, 'h2', 'without times, unreadable hashes never group');
});

test('one photo with no time no longer sends the whole shoot back to file order', () => {
  order = 0;
  // File order differs from capture order (two cards merged); one file's time could not be read.
  const g = groupShoot([shot('t3', 2_000_000, B), shot('t1', 0, A), shot('t1b', undefined, near(A, 1)), shot('t2', 500, near(A, 2)), shot('t4', 2_000_400, near(B, 1))]);
  assert.equal(g.get('t2')!.groupId, 't1', 'walked in capture time: t1 and t2 are one burst');
  assert.equal(g.get('t4')!.groupId, 't3');
  assert.equal(g.get('t1b')!.groupId, 't1', 'the untimed file walks with the photo before it');
});

test('detail on the subject ranks a burst, frames within 5 % of the best are tied and keep score order, and the tie is reported', () => {
  order = 0;
  const withDetail = (item: GroupInput, detail: number): GroupInput => ({ ...item, detail });
  const g = groupShoot([
    withDetail(shot('d1', 0, A, 99), 20), withDetail(shot('d2', 300, near(A, 1), 90), 31),
    withDetail(shot('d3', 600, near(A, 2), 95), 29.8), withDetail(shot('d4', 900, near(A, 3), 98), 25),
  ]);
  assert.deepEqual(['d3', 'd2', 'd4', 'd1'].map((id) => g.get(id)!.groupRank), [0, 1, 2, 3], 'd2 and d3 tie on detail (within 5 %); d3 scores higher');
  assert.equal(g.get('d1')!.tiedTop, 2, 'two frames are equally sharp at the top');
  // A tenth of a point of score is noise too: tied frames within one whole point keep file order.
  const close = groupShoot([withDetail(shot('c1', 0, A, 94.4), 25.6), withDetail(shot('c2', 300, near(A, 1), 94.5), 25.8), withDetail(shot('c3', 600, near(A, 2), 94.5), 25.5)]);
  assert.equal(close.get('c1')!.groupRank, 0, 'equal detail and score: the first frame, not the noise');
  const plain = groupShoot([shot('e1', 0, A, 60), shot('e2', 100, near(A, 1), 80)]);
  assert.equal(plain.get('e2')!.groupRank, 0, 'without detail: by score, as before');
  assert.equal(plain.get('e2')!.tiedTop, undefined);
});

test('groups of a long shoot are deterministic', () => {
  order = 0;
  const items: GroupInput[] = [];
  // Runs of ten frames 0.7 s apart, 15 s between runs, alternating between two subjects.
  for (let i = 0; i < 300; i += 1) items.push(shot(`f${i}`, i * 700 + Math.floor(i / 10) * 15_000, i % 20 < 10 ? near(A, i % 5) : near(B, i % 4), (i * 37) % 100));
  const a = groupShoot(items), b = groupShoot(items.slice().reverse());
  for (const item of items) assert.deepEqual(a.get(item.id), b.get(item.id));
  // Thirty runs of 6.3 s; each is cut into moments of at most about 2 s (four of 3, 3, 3 and 1 frames).
  assert.equal(new Set([...a.values()].map((p) => p.sequenceId)).size, 30);
  assert.equal(new Set([...a.values()].map((p) => p.groupId)).size, 120);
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
  // The measured order never follows the person: k1 stays the measured best however they choose (the tier's Best).
  for (const places of [untouched, kept, starred, rejected]) {
    assert.deepEqual(['k1', 'k3', 'k2'].map((id) => places.get(id)!.measuredRank), [0, 1, 2]);
  }
});

// Owner, 1 Dec 2026 (kingfishers): the Best of a burst was the bare branch after the bird had flown. A still, sharp
// branch measures more fine detail than the bird, so detail alone chose it. The subject models' answer comes first.
test('a sharp empty frame never outranks a softer frame with the subject in it; it is marked, not rejected', () => {
  const withSeen = (item: GroupInput, detail: number, subjectSeen: GroupInput['subjectSeen']): GroupInput => ({ ...item, detail, subjectSeen });
  const items = [
    withSeen(shot('k1', 0, A, 90), 30, 'yes'),
    withSeen(shot('k2', 300, near(A, 2), 95), 40, 'no'), // the empty branch: the sharpest and the highest score
    withSeen(shot('k3', 600, near(A, 3), 85), 33, 'yes'),
  ];
  const g = groupShoot(items);
  assert.equal(g.get('k1')!.groupId, g.get('k2')!.groupId, 'one burst');
  assert.equal(g.get('k3')!.measuredRank, 0, 'the sharper of the two frames with the bird is the measured best');
  assert.equal(g.get('k1')!.measuredRank, 1);
  assert.equal(g.get('k2')!.measuredRank, 2, 'the empty frame comes last, however sharp');
  assert.equal(g.get('k2')!.subjectElsewhere, true, 'marked: the subject is in another frame');
  assert.equal(g.get('k1')!.subjectElsewhere, undefined);
  assert.equal(g.get('k2')!.tiedTop, undefined, 'the empty frame\'s detail does not set the bar for the others');

  // The person's own choice still holds its burst's first place (it is never overruled), but the measured Best is not it.
  const kept = groupShoot(items.map((item) => (item.id === 'k2' ? { ...item, decision: 'keep' as const } : item)));
  assert.equal(kept.get('k2')!.groupRank, 0);
  assert.equal(kept.get('k2')!.measuredRank, 2);
});

test('an empty single frame in a scene with the subject elsewhere is marked; a scene with no subject anywhere is not', () => {
  const items = [
    { ...shot('s1', 0, A, 90), subjectSeen: 'yes' as const },
    { ...shot('s2', 10_000, B, 96), subjectSeen: 'no' as const }, // the bird left; a frame alone, same scene (same colour, short pause)
  ];
  const g = groupShoot(items);
  assert.equal(g.get('s1')!.scene, g.get('s2')!.scene);
  assert.equal(g.get('s2')!.subjectElsewhere, true);
  assert.equal(g.get('s2')!.measuredRank, 0, 'alone in its burst: still its own top, the tier caps it');

  // A landscape: the boxes model finds nothing in any frame. Classical order, nothing marked.
  const land = groupShoot([
    { ...shot('l1', 0, A, 80), detail: 30, subjectSeen: 'no' as const },
    { ...shot('l2', 300, near(A, 2), 90), detail: 40, subjectSeen: 'no' as const },
  ]);
  assert.equal(land.get('l2')!.measuredRank, 0, 'all empty: the sharpest frame, as before');
  assert.equal(land.get('l1')!.subjectElsewhere, undefined);
  assert.equal(land.get('l2')!.subjectElsewhere, undefined);
});

test('unknown (models off, not finished) counts as present: the order is exactly as without the field', () => {
  const base = [
    { ...shot('u1', 0, A, 90), detail: 30 },
    { ...shot('u2', 300, near(A, 2), 95), detail: 40 },
    { ...shot('u3', 600, near(A, 3), 85), detail: 33 },
  ];
  const without = groupShoot(base);
  const unknown = groupShoot(base.map((item) => ({ ...item, subjectSeen: 'unknown' as const })));
  for (const id of ['u1', 'u2', 'u3']) assert.deepEqual(unknown.get(id), without.get(id));
  // One frame known to have the bird, the rest unknown: unknown is not pushed down.
  const mixed = groupShoot(base.map((item) => (item.id === 'u1' ? { ...item, subjectSeen: 'yes' as const } : item)));
  assert.equal(mixed.get('u2')!.measuredRank, 0);
  assert.equal(mixed.get('u2')!.subjectElsewhere, undefined);
});

// Owner, 4 Dec 2026: 100 kingfisher frames gave bare branches as Best, named "plant", picked for variety. Among similar
// frames where a bird was found, a frame named only as a still kind is a missed shot. A plant scene of its own is kept.
test('a branch named "plant" among kingfisher frames is a missed shot; a plant scene of its own is untouched', () => {
  const items: GroupInput[] = [
    { ...shot('b1', 0, A, 88), detail: 30, subjectSeen: 'yes', subjectKind: 'bird' },
    { ...shot('b2', 300, near(A, 2), 96), detail: 45, subjectSeen: 'yes', subjectKind: 'plant' },
    { ...shot('b3', 10_000, B, 97), subjectSeen: 'yes', subjectKind: 'plant' },
  ];
  const g = groupShoot(items);
  assert.equal(g.get('b2')!.measuredRank, 1, 'the branch comes after the bird, however sharp');
  assert.equal(g.get('b2')!.subjectElsewhere, true);
  assert.equal(g.get('b3')!.subjectElsewhere, true, 'a lone branch frame in the bird scene is marked too');
  assert.equal(g.get('b1')!.subjectElsewhere, undefined);

  const garden = groupShoot([
    { ...shot('p1', 0, A, 80), subjectSeen: 'yes', subjectKind: 'plant' },
    { ...shot('p2', 300, near(A, 2), 90), subjectSeen: 'yes', subjectKind: 'flower' },
  ]);
  assert.equal(garden.get('p1')!.subjectElsewhere, undefined, 'no moving subject in the scene: plants are the subject');
  assert.equal(garden.get('p2')!.subjectElsewhere, undefined);
});

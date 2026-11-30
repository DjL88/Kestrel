import assert from 'node:assert/strict';
import test from 'node:test';
import { summariseShoot, LIGHT_WINDOW_MS, PART_GAP_MS, type SummaryPhoto } from './shootSummary';

const T0 = Date.UTC(2026, 5, 1, 5, 0, 0);
const MIN = 60_000;
const P = (n: number, over: Partial<SummaryPhoto> = {}): SummaryPhoto => ({
  id: `p${n}`, order: n, score: 60, group: { groupId: `g${n}`, groupRank: 0, groupSize: 1, scene: 0 }, ...over,
});

test('empty shoot', () => {
  const s = summariseShoot([]);
  assert.equal(s.total, 0);
  assert.equal(s.parts, null);
  assert.equal(s.bestLightUnknown, 'summaryLightNoTimes');
  assert.equal(s.subjects, undefined);
  assert.deepEqual(s.lines, [{ key: 'summaryTotal', values: { count: 0 } }]);
});

test('counts: best, held for you, kept, rejected; never a rejection made for the person', () => {
  const s = summariseShoot([
    P(1, { score: 90 }),                       // best
    P(2, { score: 90, group: { groupId: 'g1', groupRank: 1, groupSize: 2, scene: 0 } }), // good (second in burst)
    P(3, { score: 20 }),                       // review → held
    P(4, { score: 20, decision: 'keep' }),     // review but kept → not held
    P(5, { score: 95, decision: 'reject' }),   // the person's own rejection
    P(6, { tier: 'review', rating: 2 }),        // starred → not held
    P(7, { score: undefined }),                // no score → held for review
  ]);
  assert.equal(s.total, 7);
  assert.equal(s.best, 1);
  assert.equal(s.heldForYou, 2);
  assert.equal(s.kept, 1);
  assert.equal(s.rejectedByYou, 1);
});

test('parts of the day with time ranges; missing capture times are counted, not placed', () => {
  const photos = [
    P(1, { takenAt: T0 }), P(2, { takenAt: T0 + 5 * MIN }),
    P(3, { takenAt: T0 + 5 * MIN + PART_GAP_MS }), P(4, { takenAt: T0 + 8 * MIN + PART_GAP_MS }),
    P(5),
  ];
  const s = summariseShoot(photos);
  assert.deepEqual(s.parts, [
    { startMs: T0, endMs: T0 + 5 * MIN, photos: 2 },
    { startMs: T0 + 5 * MIN + PART_GAP_MS, endMs: T0 + 8 * MIN + PART_GAP_MS, photos: 2 },
  ]);
  assert.equal(s.untimed, 1);
  const none = summariseShoot([P(1), P(2)]);
  assert.equal(none.parts, null);
  assert.equal(none.untimed, 2);
  assert.ok(!none.lines.some((l) => l.key === 'summaryParts'));
});

test('best light: a clearly better-exposed window, with warmth only from measured temperatures', () => {
  const photos: SummaryPhoto[] = [];
  for (let i = 0; i < 6; i += 1) photos.push(P(i, { takenAt: T0 + i * 2 * MIN, measures: { exposure: 0.5, clippedHighlights: 0.02 } }));
  for (let i = 0; i < 5; i += 1) {
    photos.push(P(10 + i, { takenAt: T0 + 2 * LIGHT_WINDOW_MS + i * 2 * MIN, measures: { exposure: 0.92, clippedHighlights: 0 }, colourTempK: 3800 }));
  }
  const s = summariseShoot(photos);
  assert.equal(s.bestLightUnknown, null);
  assert.deepEqual(s.bestLight, { startMs: T0 + 2 * LIGHT_WINDOW_MS, endMs: T0 + 2 * LIGHT_WINDOW_MS + 8 * MIN, photos: 5, warmth: 'warm' });
  assert.ok(s.lines.some((l) => l.key === 'summaryBestLightWarmth' && l.values.warmth === 'warm'));

  // Without colour temperatures, warmth stays unknown.
  const noTemps = summariseShoot(photos.map((p) => ({ ...p, colourTempK: undefined })));
  assert.equal(noTemps.bestLight?.warmth, null);
  assert.ok(noTemps.lines.some((l) => l.key === 'summaryBestLight'));
});

test('best light stays unknown when even, unmeasured or untimed', () => {
  const even = Array.from({ length: 12 }, (_, i) => P(i, { takenAt: T0 + i * 10 * MIN, measures: { exposure: 0.8, clippedHighlights: 0 } }));
  assert.equal(summariseShoot(even).bestLightUnknown, 'summaryLightEven');
  const few = even.slice(0, 4);
  assert.equal(summariseShoot(few).bestLightUnknown, 'summaryLightTooFewMeasured');
  const untimed = even.map((p) => ({ ...p, takenAt: undefined }));
  assert.equal(summariseShoot(untimed).bestLightUnknown, 'summaryLightNoTimes');
  assert.ok(!summariseShoot(untimed).lines.some((l) => l.key.startsWith('summaryBestLight')));
});

test('subject words only when classically measured; camera and lens most used first', () => {
  const s = summariseShoot([
    P(1, { camera: 'Nikon Z 9', lens: '600mm', classicalSubjectWords: ['lowKey'] }),
    P(2, { camera: 'Nikon Z 9', lens: '100-400mm', classicalSubjectWords: ['lowKey', 'blackAndWhite'] }),
    P(3, { camera: 'Nikon Z 8', lens: '600mm' }),
  ]);
  assert.deepEqual(s.subjects, [{ word: 'lowKey', count: 2 }, { word: 'blackAndWhite', count: 1 }]);
  assert.deepEqual(s.cameras, [{ label: 'Nikon Z 9', count: 2 }, { label: 'Nikon Z 8', count: 1 }]);
  assert.equal(s.lenses[0].label, '600mm');
  assert.ok(s.lines.some((l) => l.key === 'summaryCameras' && l.values.count === 2));
  const none = summariseShoot([P(1)]);
  assert.equal('subjects' in none, false);
  assert.deepEqual(none.cameras, []);
  assert.ok(!none.lines.some((l) => l.key.startsWith('summaryCamera')));
});

test('groups come from groupShoot when the caller has not placed photos', () => {
  const m = (dhash: string) => ({ exposure: 0.8, clippedHighlights: 0, dhash, meanLab: [0.6, 0, 0] as [number, number, number] });
  const s = summariseShoot([
    { id: 'a', order: 0, score: 80, takenAt: T0, measures: m('0000000000000000') },
    { id: 'b', order: 1, score: 85, takenAt: T0 + 300, measures: m('0000000000000001') },
    { id: 'c', order: 2, score: 75, takenAt: T0 + 5 * MIN, measures: m('ffffffffffffffff') },
  ]);
  assert.equal(s.bursts, 1); // a and b are one burst; c is a lone frame, not a burst
  assert.equal(s.scenes, 2);
  assert.equal(s.unplaced, 0);
  assert.equal(s.best, 2); // b leads its burst, c leads its own; a is second
});

test('lone frames are not bursts; only groups of two or more count', () => {
  const s = summariseShoot([
    P(1, { group: { groupId: 'burst', groupRank: 0, groupSize: 3, scene: 0 } }),
    P(2, { group: { groupId: 'burst', groupRank: 1, groupSize: 3, scene: 0 } }),
    P(3, { group: { groupId: 'burst', groupRank: 2, groupSize: 3, scene: 0 } }),
    P(4, { group: { groupId: 'lone', groupRank: 0, groupSize: 1, scene: 1 } }),
    P(5, { group: { groupId: 'lone2', groupRank: 0, groupSize: 1, scene: 1 } }),
  ]);
  assert.equal(s.bursts, 1);
  assert.equal(s.scenes, 2);
  assert.equal(s.unplaced, 0);
});

test('unplaced photos are never bursts, and scenes stay unknown rather than 0', () => {
  const unplaced = (n: number): SummaryPhoto => ({ id: `u${n}`, order: n, score: 60, measures: { exposure: 0.8, clippedHighlights: 0 } });
  const all = summariseShoot([unplaced(1), unplaced(2), unplaced(3), unplaced(4)]);
  assert.equal(all.total, 4);
  assert.equal(all.bursts, 0);
  assert.equal(all.scenes, null);
  assert.equal(all.unplaced, 4);

  // One unplaced photo among placed ones still makes the scene count unknown.
  const some = summariseShoot([
    P(1, { group: { groupId: 'b', groupRank: 0, groupSize: 2, scene: 0 } }),
    P(2, { group: { groupId: 'b', groupRank: 1, groupSize: 2, scene: 0 } }),
    unplaced(3),
  ]);
  assert.equal(some.bursts, 1);
  assert.equal(some.scenes, null);
  assert.equal(some.unplaced, 1);
});

test('scenes are unknown when caller-given and computed placements are mixed', () => {
  const m = (dhash: string) => ({ exposure: 0.8, clippedHighlights: 0, dhash, meanLab: [0.6, 0, 0] as [number, number, number] });
  const s = summariseShoot([
    P(1, { takenAt: T0, group: { groupId: 'g', groupRank: 0, groupSize: 1, scene: 0 } }),
    { id: 'x', order: 2, score: 70, takenAt: T0 + 1000, measures: m('0000000000000000') },
  ]);
  assert.equal(s.unplaced, 0);
  assert.equal(s.scenes, null);
});

test('lines carry keys and values only, never prose', () => {
  const s = summariseShoot([P(1, { takenAt: T0, camera: 'X' })]);
  for (const line of s.lines) assert.match(line.key, /^summary[A-Z]\w*$/);
});

/** Choose glue for the burst compare at 100% and the one-line shoot summary (burstView.ts). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Measures, V3Photo } from '../contract';
import { burstMembers, burstView, shootLine, toBurstFrame } from './burstView';
import { bursts } from '../../i18n/areas/v3/bursts';
import { burstsDrafts } from '../../i18n/areas/v3/burstsDrafts';

const measures = (patch: Partial<V3Measures> = {}): V3Measures => ({
  peakSharpness: 0.6, focusSharpness: null, exposure: 0.8, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.4,
  dhash: '0f0f0f0f0f0f0f0f', meanLab: [0.6, 0, 0], score: 70, reasons: [], ...patch,
});

function photo(id: string, patch: Partial<V3Photo> = {}): V3Photo {
  return {
    id, name: `${id}.NEF`, size: 1, kind: 'raw', stage: 'measured', exif: {}, thumbUrl: null, measures: measures(),
    groupId: 'g', groupRank: 0, groupSize: 4, scene: 0, tier: 'good', decision: null, rating: 0, picked: false,
    edit: { status: 'none', progress: 0, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: true, pixels: null, message: null },
    problem: null, ...patch,
  };
}

test('burst: members in rank order; an unmeasured frame is not compared but still counted', () => {
  const photos = [photo('c', { groupRank: 2 }), photo('a'), photo('x', { groupId: 'other' }), photo('b', { groupRank: 1, stage: 'arriving', measures: null })];
  assert.deepEqual(burstMembers(photos, 'g').map((p) => p.id), ['a', 'b', 'c']);
  assert.equal(toBurstFrame(photos[3], 1), null);
  const view = burstView(photos, 'g');
  assert.deepEqual(view.tiles.map((t) => t.id).sort(), ['a', 'c']);
  assert.equal(view.of, 3);
});

test('burst: the top three, sharper first, each with a centre for the 100% crop and plain reason keys; never more than 3 reasons', () => {
  const photos = [
    photo('soft', { groupRank: 2, measures: measures({ peakSharpness: 0.3, score: 50 }) }),
    photo('sharp', { measures: measures({ peakSharpness: 0.9, score: 85 }) }),
    photo('mid', { groupRank: 1, measures: measures({ peakSharpness: 0.6, score: 70 }) }),
    photo('fourth', { groupRank: 3, measures: measures({ peakSharpness: 0.2, score: 30 }) }),
  ];
  const view = burstView(photos, 'g');
  assert.deepEqual(view.tiles.map((t) => t.id), ['sharp', 'mid', 'soft']);
  assert.equal(view.of, 4);
  assert.equal(view.verdict, 'clear');
  assert.ok(view.tiles[0].reasons.includes('burstReasonSharperOverall'), 'no AF boxes, so "overall", never "on the subject"');
  for (const tile of view.tiles) {
    assert.ok(tile.reasons.length <= 3);
    assert.ok(tile.centre.x >= 0 && tile.centre.x <= 1 && tile.centre.y >= 0 && tile.centre.y <= 1);
  }
  assert.ok(view.notes.includes('burstEyesUnknown'), 'eyes are never claimed');
  assert.ok(view.notes.includes('burstSubjectUnknown'));
  assert.ok(Math.abs(view.tiles[0].centre.x - 0.5) < 1e-4 && Math.abs(view.tiles[0].centre.y - 0.5) < 1e-4, 'no subject known: the middle');
  assert.equal(view.tiles[0].anchor, 'centre');
});

test('burst: on the subject only when every frame has a camera AF box; the crop centres on it', () => {
  const focusBox = { x: 0.6, y: 0.2, w: 0.1, h: 0.1 };
  const photos = [
    photo('a', { exif: { focusBox }, measures: measures({ focusSharpness: 0.9, score: 80 }) }),
    photo('b', { groupRank: 1, exif: { focusBox }, measures: measures({ focusSharpness: 0.5, score: 70 }) }),
  ];
  const view = burstView(photos, 'g');
  assert.ok(view.tiles[0].reasons.includes('burstReasonSharperSubject'));
  assert.equal(view.tiles[0].anchor, 'focusBox');
  assert.ok(Math.abs(view.tiles[0].centre.x - 0.65) < 1e-3 && Math.abs(view.tiles[0].centre.y - 0.25) < 1e-3);
});

test('burst: too close to call says so; nothing is ever set aside by the compare', () => {
  const photos = [photo('a', { measures: measures({ score: 70 }) }), photo('b', { groupRank: 1, measures: measures({ score: 69 }) })];
  const view = burstView(photos, 'g');
  assert.equal(view.verdict, 'tooCloseToCall');
  assert.equal(view.tiles[0].reasons[0], 'burstReasonTooClose');
  assert.ok(photos.every((p) => p.decision === null));
});

test('burst: every reason and note key the core can return has words, in every language', () => {
  const keys = ['burstReasonSharperSubject', 'burstReasonSharperOverall', 'burstReasonNotCut', 'burstReasonLessBlurRisk', 'burstReasonBetterLightSubject',
    'burstReasonBetterLightFrame', 'burstReasonFewerClipped', 'burstReasonLessNoise', 'burstReasonYourChoice', 'burstReasonTooClose',
    'burstEyesUnknown', 'burstSomeNotAligned', 'burstSubjectUnknown'];
  for (const key of keys) {
    assert.equal(typeof (bursts as Record<string, string>)[key], 'string', key);
    for (const [lang, words] of Object.entries(burstsDrafts)) assert.ok((words as Record<string, string>)[key]?.trim(), `${lang}.${key}`);
  }
  // Few words: reasons and labels are short (owner, 30 Nov).
  for (const key of keys.filter((k) => k.startsWith('burstReason'))) assert.ok(bursts[key as keyof typeof bursts].split(' ').length <= 5, key);
  // Never a claim about eyes.
  for (const [key, text] of Object.entries(bursts)) if (key !== 'burstEyesUnknown') assert.doesNotMatch(text, /\beyes?\b/i, key);
});

test('burst drafts keep every {placeholder}', () => {
  for (const [lang, words] of Object.entries(burstsDrafts)) {
    for (const [key, text] of Object.entries(bursts)) {
      const want = (text.match(/\{\w+\}/g) ?? []).sort();
      const got = ((words as Record<string, string>)[key].match(/\{\w+\}/g) ?? []).sort();
      assert.deepEqual(got, want, `${lang}.${key}`);
    }
  }
});

test('summary line: photos · best · held for you · best light; unknown light and nothing held are left out, never 0', () => {
  const base = Date.UTC(2026, 10, 30, 9, 0);
  const at = (minutes: number) => base + minutes * 60_000;
  const timed = [
    ...[0, 2, 4, 6].map((m, i) => photo(`dim${i}`, { groupId: `d${i}`, groupSize: 1, exif: { takenAt: at(m) }, measures: measures({ exposure: 0.3 }) })),
    ...[64, 66, 68, 70].map((m, i) => photo(`good${i}`, { groupId: `l${i}`, groupSize: 1, tier: 'best', exif: { takenAt: at(m) }, measures: measures({ exposure: 0.95 }) })),
    photo('held', { groupId: 'h', groupSize: 1, tier: 'review', exif: { takenAt: at(8) }, measures: measures({ exposure: 0.3 }) }),
    photo('unread', { stage: 'unreadable', measures: null, tier: null }),
  ];
  assert.deepEqual(shootLine(timed), [
    { key: 'ssTotal', count: 9 }, { key: 'ssBest', count: 4 }, { key: 'ssHeld', count: 1 }, { key: 'ssLight', at: at(64) },
  ]);
  // No capture times: best light unknown, left out. Nothing held: left out.
  const untimed = [photo('a', { tier: 'best' }), photo('b', { groupId: 'b' })];
  assert.deepEqual(shootLine(untimed), [{ key: 'ssTotal', count: 2 }, { key: 'ssBest', count: 1 }]);
  // A photo the person kept or starred is never "held".
  assert.deepEqual(shootLine([photo('k', { tier: 'review', decision: 'keep' }), photo('s', { groupId: 's', tier: 'review', rating: 2 })]),
    [{ key: 'ssTotal', count: 2 }, { key: 'ssBest', count: 0 }]);
  // A best photo the person set aside is still counted: its tile says Best (and Set aside), as the chip counts it.
  assert.deepEqual(shootLine([photo('a', { tier: 'best', decision: 'reject' }), photo('b', { groupId: 'b' })]),
    [{ key: 'ssTotal', count: 2 }, { key: 'ssBest', count: 1 }]);
  // Nothing measured yet: no line at all.
  assert.deepEqual(shootLine([photo('a', { stage: 'arriving', measures: null })]), []);
});

test('compare tiles: three across on a computer, one at a time on a phone, never taller than the room under them allows', async () => {
  const { tileSize } = await import('./BurstCompare');
  assert.equal(tileSize(900, 2000, false), 271);
  assert.equal(tileSize(900, 500, false), 230, 'a short window shrinks the tiles so Keep and stars stay in view');
  assert.equal(tileSize(900, 200, false), 140, 'never smaller than 140 px');
  assert.equal(tileSize(390, 2000, true), 334);
  assert.equal(tileSize(0, 0, false), 240);
});

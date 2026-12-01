import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foundFrom, outlineExtent, sameFound, subjectSeenFrom } from './found';
import { refinedSubject } from './formats';
import { discArea, ovalGrid } from './modelStubs';
import type { PipelineResults } from './pipeline';
import type { V3Photo, V3SubjectResult } from '../contract';
import { kindWordKey, SUBJECT_KINDS } from '../../core/subjectKinds';
import { found } from '../../i18n/areas/v3/found';

const none: PipelineResults = { labels: null, subject: null, species: null, mask: null };
const fused = (source: 'detector-at-focus' | 'detector' | 'focus-point', box = { x: 0.2, y: 0.3, w: 0.3, h: 0.2 }) =>
  ({ box, label: 'bird', score: 0.8, source, agreesWithFocus: true, others: [] });

test('nothing found: null (with every model off the snapshot says nothing)', () => {
  assert.equal(foundFrom(null), null);
  assert.equal(foundFrom(none), null);
  assert.equal(foundFrom({ ...none, labels: [], species: 'unknown' }), null);
});

test('labels give a kind; a species only when named and only for a living subject', () => {
  const bird = foundFrom({ ...none, labels: [{ label: 'seabird', score: 0.2 }], species: { common: 'Atlantic Puffin', scientific: 'Fratercula arctica', share: 0.9 } });
  assert.deepEqual(bird?.labels, ['seabird']);
  assert.equal(bird?.kind, 'bird');
  assert.equal(bird?.species?.common, 'Atlantic Puffin');
  const plane = foundFrom({ ...none, labels: [{ label: 'aircraft', score: 0.2 }], species: { common: 'Atlantic Puffin', scientific: 'x', share: 0.9 } });
  assert.equal(plane?.kind, 'aircraft');
  assert.equal(plane?.species, null, 'no species on an aircraft');
  assert.equal(foundFrom({ ...none, labels: [{ label: 'bird', score: 0.2 }], species: 'unknown' })?.species, null);
});

test('the refined box: the outline extent first, then the finder (sure only with the AF point), the AF point alone is low', () => {
  const alpha = ovalGrid({ x: 0.25, y: 0.25, w: 0.5, h: 0.25 }, 40);
  const extent = outlineExtent(alpha)!;
  assert.ok(Math.abs(extent.x - 0.25) < 0.05 && Math.abs(extent.w - 0.5) < 0.05 && Math.abs(extent.h - 0.25) < 0.05, JSON.stringify(extent));
  const outlined = foundFrom({ ...none, subject: fused('detector'), mask: { box: { x: 0, y: 0, w: 1, h: 1 }, source: 'model', alpha } });
  assert.equal(outlined?.subject?.source, 'outline');
  assert.equal(outlined?.subject?.confidence, 'high');
  assert.equal(foundFrom({ ...none, subject: fused('detector-at-focus') })?.subject?.confidence, 'high');
  assert.equal(foundFrom({ ...none, subject: fused('detector') })?.subject?.confidence, 'medium');
  assert.equal(foundFrom({ ...none, subject: fused('focus-point') })?.subject?.confidence, 'low');
  assert.equal(outlineExtent({ width: 2, height: 2, data: [0, 0, 0, 0] }), null);
  assert.equal(outlineExtent({ width: 2, height: 2, data: [0, 0, 0] }), null, 'wrong length');
});

test('sameFound compares by value, so the snapshot only changes when something did', () => {
  const a = foundFrom({ ...none, labels: [{ label: 'bird', score: 0.1 }] });
  const b = foundFrom({ ...none, labels: [{ label: 'bird', score: 0.1 }] });
  assert.ok(sameFound(a, b));
  assert.ok(!sameFound(a, null));
});

test('Share frames round the refined subject: the outline beats the classical subject, a low guess is never used', () => {
  const box = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
  const auto = (method: V3SubjectResult['method'], confidence: V3SubjectResult['confidence']) =>
    ({ subject: { grid: { w: 1, h: 1, data: '' }, box, confidence, method, coverage: 0.04 } }) as unknown as V3Photo['edit']['auto'];
  const photo = (a: V3Photo['edit']['auto'], f?: V3Photo['found']) => ({ edit: { auto: a } as V3Photo['edit'], found: f });
  const outlineBox = { x: 0.4, y: 0.4, w: 0.3, h: 0.3 };
  const viaOutline: V3Photo['found'] = { labels: [], kind: null, species: null, subject: { box: outlineBox, source: 'outline', confidence: 'medium' } };
  assert.deepEqual(refinedSubject(photo(auto('subject-outline', 'high'), viaOutline))?.box, box, "the edit's own outline first");
  assert.deepEqual(refinedSubject(photo(auto('focus-and-separation', 'high'), viaOutline))?.box, outlineBox, 'the outline beats the classical subject');
  assert.deepEqual(refinedSubject(photo(auto('focus-and-separation', 'medium')))?.box, box);
  assert.equal(refinedSubject(photo(auto('sharp-region', 'low'))), null);
  const lowFinder: V3Photo['found'] = { labels: [], kind: null, species: null, subject: { box: outlineBox, source: 'focus-point', confidence: 'low' } };
  assert.equal(refinedSubject(photo(null, lowFinder)), null, 'the AF point alone is not the subject');
  const finder: V3Photo['found'] = { labels: [], kind: null, species: null, subject: { box: outlineBox, source: 'detector', confidence: 'medium' } };
  assert.deepEqual(refinedSubject(photo(null, finder))?.box, outlineBox, 'before any edit: the finder box');
});

test('the specs stand-in for Tap an area adds and takes away discs', () => {
  const one = discArea([{ x: 0.5, y: 0.5, add: true }], 64, 64)!;
  const less = discArea([{ x: 0.5, y: 0.5, add: true }, { x: 0.55, y: 0.5, add: false }], 64, 64)!;
  assert.ok(one.share > 0 && less.share < one.share);
  assert.equal(discArea([{ x: 0.5, y: 0.5, add: false }], 64, 64), null);
});

test('every subject kind has a plural name in the British English words', () => {
  const words = found as Record<string, string>;
  for (const kind of SUBJECT_KINDS) assert.ok(words[kindWordKey(kind)], `${kind} → ${kindWordKey(kind)}`);
});

test('subject seen: only a detector box at the focus box counts; the camera focus box alone is "no"; a model that did not run is unknown', () => {
  const done = { subject: 'done' as const };
  assert.equal(subjectSeenFrom(done, { ...none, subject: fused('detector-at-focus') }), 'yes');
  // A box only away from the focus box (a bench, a boat, a person in the background of a dragonfly or landscape scene),
  // or with no focus box to compare, is not known to be the subject: unknown, so it neither makes the scene count as
  // having its subject nor pushes this frame down (review of #2164).
  assert.equal(subjectSeenFrom(done, { ...none, subject: { ...fused('detector'), agreesWithFocus: false, label: 'bench', score: 0.55 } }), 'unknown');
  assert.equal(subjectSeenFrom(done, { ...none, subject: { ...fused('detector'), agreesWithFocus: null } }), 'unknown');
  assert.equal(subjectSeenFrom(done, { ...none, subject: { ...fused('detector-at-focus'), score: 0.4 } }), 'unknown', 'below the bar');
  // The boxes model ran and found nothing: the fusion falls back to the AF box. That is where the camera aimed (the
  // branch), not a bird, so it is never "subject found".
  assert.equal(subjectSeenFrom(done, { ...none, subject: { ...fused('focus-point'), score: 0 } }), 'no');
  assert.equal(subjectSeenFrom(done, { ...none, subject: { box: null, label: null, score: 0, source: 'none', agreesWithFocus: null, others: [] } }), 'no');
  // Model off, refused, failed (classical), waiting or running: unknown, never a guess.
  for (const state of ['classical', 'waiting', 'running', 'skipped', 'failed'] as const) {
    assert.equal(subjectSeenFrom({ subject: state }, { ...none, subject: fused('focus-point') }), 'unknown', state);
  }
  assert.equal(subjectSeenFrom(null, null), 'unknown');
  assert.equal(subjectSeenFrom(done, none), 'unknown');
});

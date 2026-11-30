import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validCurve, validMixer, isNeutralMixer } from '../../core/curveMixer';
import { validHealSpot } from '../../core/heal';
import type { V3Photo } from '../contract';
import {
  CURVE_GAP, GENTLE_S, STRAIGHT_CURVE, V3_CURVE_POINTS, addCurvePoint, bandChanged, curveAt, curvePoints, isStraight,
  mixerOf, mixerValue, moveHealSpot, newHealSpot, nudgeCurvePoint, nudgeHealSpot, placeCurvePoint, removeCurvePoint,
  resetBand, similarPhotos, sizedHealSpot, withMixerValue, withSource,
} from './toolsLogic';

test('curve: a malformed saved curve reads as a straight line, never guessed', () => {
  assert.deepEqual(curvePoints(undefined), STRAIGHT_CURVE());
  assert.deepEqual(curvePoints([[0.5, 0.5], [0.2, 0.3]]), STRAIGHT_CURVE());
  assert.deepEqual(curvePoints([[0, 0.1], [1, 0.9]]), [[0, 0.1], [1, 0.9]]);
  assert.ok(isStraight(STRAIGHT_CURVE()));
  assert.ok(!isStraight(GENTLE_S()));
  assert.ok(validCurve(GENTLE_S()));
});

test('curve: a point is added on the curve, kept in order, and refused when too close or when 8 are there', () => {
  const added = addCurvePoint(STRAIGHT_CURVE(), 0.5);
  assert.ok(added);
  assert.equal(added.index, 1);
  assert.ok(Math.abs(added.points[1][1] - 0.5) < 0.01);
  assert.equal(addCurvePoint(added.points, 0.5 + CURVE_GAP / 2), null);
  let points = STRAIGHT_CURVE();
  for (let i = 1; points.length < V3_CURVE_POINTS; i += 1) points = addCurvePoint(points, i / 10)!.points;
  assert.equal(points.length, V3_CURVE_POINTS);
  assert.equal(addCurvePoint(points, 0.95), null);
  assert.ok(validCurve(points));
});

test('curve: arrows move a point, never past its neighbours or outside 0..1, and the curve stays valid', () => {
  const start = addCurvePoint(STRAIGHT_CURVE(), 0.5)!.points;
  const up = nudgeCurvePoint(start, 1, 'ArrowUp', false)!;
  assert.ok(Math.abs(up[1][1] - 0.51) < 1e-9);
  const bigRight = nudgeCurvePoint(start, 1, 'ArrowRight', true)!;
  assert.ok(Math.abs(bigRight[1][0] - 0.55) < 1e-9);
  let far = start;
  for (let i = 0; i < 200; i += 1) far = nudgeCurvePoint(far, 1, 'ArrowRight', true)!;
  assert.ok(far[1][0] <= 1 - CURVE_GAP + 1e-9);
  assert.ok(validCurve(far));
  let low = start;
  for (let i = 0; i < 200; i += 1) low = nudgeCurvePoint(low, 1, 'ArrowDown', true)!;
  assert.equal(low[1][1], 0);
  assert.equal(nudgeCurvePoint(start, 1, 'Enter', false), null);
  // The black end can move along the bottom but never past the next point.
  const end = placeCurvePoint(start, 0, 0.9, 0.2);
  assert.ok(end[0][0] <= 0.5 - CURVE_GAP + 1e-9);
  assert.ok(validCurve(end));
});

test('curve: the two ends always stay', () => {
  const start = addCurvePoint(STRAIGHT_CURVE(), 0.5)!.points;
  assert.equal(removeCurvePoint(start, 0), null);
  assert.equal(removeCurvePoint(start, 2), null);
  assert.deepEqual(removeCurvePoint(start, 1), STRAIGHT_CURVE());
  assert.ok(Math.abs(curveAt(STRAIGHT_CURVE(), 0.3) - 0.3) < 0.005);
});

test('mixer: values are shown as -100..100, stored -2..2, and a reset band is neutral again', () => {
  const neutral = mixerOf(undefined);
  assert.ok(isNeutralMixer(neutral));
  const bluer = withMixerValue(neutral, 'saturation', 5, -40);
  assert.ok(validMixer(bluer));
  assert.equal(bluer.saturation[5], -0.8);
  assert.equal(mixerValue(bluer, 'saturation', 5), -40);
  assert.equal(neutral.saturation[5], 0, 'the old mixer is never changed in place');
  assert.ok(bandChanged(bluer, 5));
  assert.ok(!bandChanged(bluer, 4));
  assert.equal(withMixerValue(neutral, 'hue', 0, 500).hue[0], 2);
  assert.ok(isNeutralMixer(resetBand(bluer, 5)));
});

test('heal: a spot copies from the first measured source, Next source wraps, arrows move spot and source together', () => {
  const sources = [{ sx: 0.6, sy: 0.5, score: 1 }, { sx: 0.4, sy: 0.5, score: 2 }];
  const spot = newHealSpot('h1', 0.5, 0.5, sources);
  assert.ok(validHealSpot(spot));
  assert.equal(spot.sx, 0.6);
  assert.equal(withSource(spot, sources, 1).sx, 0.4);
  assert.equal(withSource(spot, sources, 2).sx, 0.6);
  const moved = nudgeHealSpot(spot, 'ArrowRight', true)!;
  assert.ok(Math.abs(moved.x - 0.55) < 1e-9 && Math.abs(moved.sx - 0.65) < 1e-9);
  assert.equal(nudgeHealSpot(spot, 'Tab', false), null);
  const corner = moveHealSpot(spot, 2, -1);
  assert.ok(validHealSpot(corner));
  assert.ok(validHealSpot(sizedHealSpot(spot, 9)));
});

test('heal: with no measured source the spot still copies from a nearby place inside the picture', () => {
  const spot = newHealSpot('h2', 0.99, 0.5, []);
  assert.ok(validHealSpot(spot));
  assert.ok(spot.sx < 0.99);
});

const photo = (id: string, exif: V3Photo['exif'], extra: Partial<V3Photo> = {}): V3Photo => ({
  id, name: `${id}.jpg`, size: 1, kind: 'jpeg', stage: 'measured', exif, thumbUrl: null, measures: null, groupId: id, groupRank: 0,
  groupSize: 1, scene: 0, tier: 'good', decision: null, rating: 0, picked: true, problem: null,
  edit: { status: 'ready', progress: 1, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: false, pixels: null, message: null },
  ...extra,
});

test('copy to similar: same camera within 15 minutes; unknown camera or time is left out and counted, never guessed', () => {
  const t = Date.UTC(2026, 10, 30, 9, 0, 0);
  const source = photo('a', { make: 'Nikon', model: 'Z 8', takenAt: t });
  const photos = [
    source,
    photo('near', { make: 'NIKON', model: 'Z  8', takenAt: t + 5 * 60_000 }),
    photo('edge', { make: 'Nikon', model: 'Z 8', takenAt: t - 15 * 60_000 }),
    photo('late', { make: 'Nikon', model: 'Z 8', takenAt: t + 16 * 60_000 }),
    photo('other', { make: 'Canon', model: 'R5', takenAt: t + 60_000 }),
    photo('notime', { make: 'Nikon', model: 'Z 8' }),
    photo('nocamera', { takenAt: t }),
    photo('notpicked', { make: 'Nikon', model: 'Z 8', takenAt: t }, { picked: false }),
    photo('broken', { make: 'Nikon', model: 'Z 8', takenAt: t }, { stage: 'unreadable' }),
  ];
  const result = similarPhotos(photos, source);
  assert.deepEqual(result.matches.map((p) => p.id), ['near', 'edge']);
  assert.equal(result.unknown, 2);
  assert.ok(result.sourceKnown);
  const blind = similarPhotos(photos, photo('x', {}));
  assert.deepEqual(blind.matches, []);
  assert.equal(blind.sourceKnown, false);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carryOnPhotos, homePlaces, homeSubjects } from './homeInsights';
import type { V3Photo } from '../contract';

const photo = (id: string, over: Partial<V3Photo> = {}): V3Photo => ({
  id, thumbUrl: `blob:${id}`, picked: false, tier: 'good', decision: null, rating: 0, stage: 'measured',
  subjectName: null, place: undefined, ...over,
} as unknown as V3Photo);

test('Carry on: picks, then Best, then kept or starred, then the rest; never set aside, unmeasured or without a thumbnail', () => {
  const photos = [
    photo('plain'), photo('kept', { decision: 'keep' }), photo('best', { tier: 'best' }), photo('pick', { picked: true }),
    photo('aside', { decision: 'reject', picked: false }), photo('arriving', { stage: 'arriving' }), photo('nothumb', { thumbUrl: null }),
    photo('starred', { rating: 3 }),
  ];
  assert.deepEqual(carryOnPhotos(photos).map((p) => p.id), ['pick', 'best', 'kept', 'starred', 'plain']);
  assert.deepEqual(carryOnPhotos(photos, 2).map((p) => p.id), ['pick', 'best']);
  assert.deepEqual(carryOnPhotos([]), []);
});

test('Your subjects: only names a person typed or confirmed, counted case-insensitively, most photos first', () => {
  const person = (name: string) => ({ name, sure: true, source: 'person' as const });
  const photos = [
    photo('a', { subjectName: person('Puffin') }), photo('b', { subjectName: person('puffin') }), photo('c', { subjectName: person('Barn owl') }),
    // A model's guess, even a sure one, waits in Choose to be checked: never listed here.
    photo('d', { subjectName: { name: 'Red fox', sure: true, source: 'model' } }),
    photo('e', { subjectName: person('  ') }),
  ];
  assert.deepEqual(homeSubjects(photos), [
    { name: 'Puffin', count: 2, thumbUrl: 'blob:a' },
    { name: 'Barn owl', count: 1, thumbUrl: 'blob:c' },
  ]);
  assert.equal(homeSubjects(photos, 1).length, 1);
});

test('Places: the nearby town, else the region; a photo with no place is not counted', () => {
  const photos = [
    photo('a', { place: { near: 'Bempton', region: 'East Riding of Yorkshire', country: 'GB' } }),
    photo('b', { place: { near: 'Bempton', country: 'GB' } }),
    photo('c', { place: { region: 'Suffolk', country: 'GB' } }),
    photo('d', { place: {} }), photo('e', { place: null }), photo('f'),
  ];
  assert.deepEqual(homePlaces(photos).map(({ name, count }) => [name, count]), [['Bempton', 2], ['Suffolk', 1]]);
});

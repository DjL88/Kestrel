import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newShareDoc, photoShare, setSharePlace, MAX_PLACE_CHARS } from '../../core/shareDoc';
import { drawnRows, DEFAULT_ROWS_BLOCK } from '../../core/overlayRows';
import type { V3Photo } from '../contract';
import { chooseGrouping, groupName, placeOf } from './chooseGroups';
import { placeLine, placeStatus, sharePlace } from './placeWords';
import { photoFacts } from './sharePlan';
import { groupWords } from './subjectWords';

type Placed = Pick<V3Photo, 'place' | 'exif'>;
const rhayader: Placed = { exif: { gps: { latitude: 52.3013, longitude: -3.5101 } }, place: { near: 'Rhayader', region: 'Wales', country: 'GB' } };

test('a place is always "Near …", and unknown says why', () => {
  assert.equal(placeLine(rhayader), 'Near Rhayader, Wales');
  assert.equal(placeStatus(rhayader), 'Near Rhayader, Wales');
  assert.equal(placeLine({ exif: {} }), null);
  assert.equal(placeStatus({ exif: {} }), 'Not known: the file has no GPS position');
  assert.equal(placeStatus({ exif: rhayader.exif }), 'Working out the place…');
  assert.equal(placeStatus({ exif: rhayader.exif, place: null }), 'Not known: the place names could not be read');
  assert.equal(placeStatus({ exif: rhayader.exif, place: {} }), 'No named place nearby');
});

test('Share\'s {Place}: the person\'s words win; else the GPS place; else nothing is written on the photo', () => {
  assert.equal(sharePlace(rhayader), 'Near Rhayader, Wales');
  assert.equal(sharePlace(rhayader, '  Elan Valley  '), 'Elan Valley');
  assert.equal(sharePlace(rhayader, '   '), 'Near Rhayader, Wales');
  assert.equal(sharePlace({ exif: {} }), undefined);
  assert.equal(sharePlace({ exif: {} }, 'Home'), 'Home');
  const photo = { name: 'a.jpg', exif: {}, rating: 0 };
  assert.equal(photoFacts(photo, 'Near Rhayader, Wales').place, 'Near Rhayader, Wales');
  assert.equal(photoFacts(photo).place, undefined, 'no place, no {Place}');
  const rows = drawnRows({ ...DEFAULT_ROWS_BLOCK, on: true, rows: [{ id: 'r', text: '{Place}', style: 'small', shown: true }] }, photoFacts(photo, sharePlace(rhayader)));
  assert.deepEqual(rows.map((r) => r.text), ['Near Rhayader, Wales']);
});

test('the person\'s place words are kept per photo, and clearing them goes back to the GPS place', () => {
  let doc = newShareDoc();
  doc = setSharePlace(doc, 'p1', 'Elan Valley');
  assert.equal(photoShare(doc, 'p1').place, 'Elan Valley');
  assert.equal(photoShare(doc, 'p2').place, undefined, 'never another photo');
  assert.equal(doc.template.place, undefined, 'never the template');
  assert.equal(setSharePlace(doc, 'p1', '  ').photos.p1.place, undefined);
  assert.equal(setSharePlace(doc, 'p1', null).photos.p1.place, undefined);
  assert.equal(setSharePlace(doc, 'p1', 'x'.repeat(500)).photos.p1.place!.length, MAX_PLACE_CHARS);
});

const photo = (id: string, place: V3Photo['place'], gps = true): V3Photo => ({
  id, name: `${id}.jpg`, size: 1, kind: 'jpeg', stage: 'measured', exif: gps ? { gps: { latitude: 1, longitude: 1 } } : {},
  thumbUrl: null, measures: null, groupId: id, groupRank: 0, groupSize: 1, scene: 0, tier: null, decision: null, rating: 0,
  picked: false, edit: {} as V3Photo['edit'], problem: null, ...(place !== undefined ? { place } : {}),
});

test('Choose groups by place: "Near Rhayader, Wales", and photos with no place known together', () => {
  assert.deepEqual(placeOf(photo('a', { near: 'Rhayader', region: 'Wales' })), { place: 'Rhayader, Wales' });
  assert.deepEqual(placeOf(photo('b', {})), {});
  const grouping = chooseGrouping([
    photo('a', { near: 'Rhayader', region: 'Wales', country: 'GB' }), photo('b', { near: 'Rhayader', region: 'Wales', country: 'GB' }),
    photo('c', {}), photo('d', undefined, false),
  ], 'place', [], new Map());
  const words = groupWords();
  assert.deepEqual(grouping.groups.map((g) => [groupName(g, words), g.photoIds]), [
    ['Near Rhayader, Wales', ['a', 'b']], ['Place not known', ['c', 'd']],
  ]);
});

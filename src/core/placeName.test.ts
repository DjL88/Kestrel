import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import curated from '../assets/places/curated.json' with { type: 'json' };
import { placeGroupKey, placeNameAt, placeWhere, placeXmpFields, readPlaceName, validPosition } from './placeName';
import { readPlaceTable } from './places';
import { autoGrouping, groupLabel, SHOOT_GROUP_WORDS_EN, type ShootPhoto } from './shootGroups';
import { tiffXmpPacket } from './tiffExportMetadata';

const file = readFileSync(new URL('../../public/places/geonames-cities1000.bin', import.meta.url));
const table = readPlaceTable(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
const spots = curated.spots;

test('a GPS position in Rhayader is named near Rhayader, in Wales, United Kingdom (V2\'s GeoNames table, offline)', () => {
  const place = placeNameAt(table, spots, 52.3013, -3.5101);
  assert.equal(place.near, 'Rhayader');
  assert.equal(place.region, 'Wales');
  assert.equal(place.country, 'GB');
  assert.equal(place.spot, undefined);
  assert.equal(placeWhere(place, 'en-GB'), 'Rhayader, Wales');
});

test('wording never says "at": no town within 10 km gives the region and country; nothing within 40 km gives nothing', () => {
  // On the Elan Valley moors: more than 10 km from any town of 1,000, still in Wales.
  const moor = placeNameAt(table, spots, 52.33, -3.78);
  assert.equal(moor.near, undefined);
  assert.equal(moor.region, 'Wales');
  assert.equal(placeWhere(moor, 'en-GB'), 'Wales, United Kingdom');
  assert.equal(placeWhere(moor, 'fr'), 'Wales, Royaume-Uni', 'the country in the person\'s language');
  // The middle of the Atlantic: nothing is named, never the nearest coast.
  assert.deepEqual(placeNameAt(table, spots, 40, -35), {});
  assert.equal(placeWhere({}, 'en-GB'), '');
});

test('a curated photo spot is named first, the smallest circle the position is in', () => {
  const cadWest = spots.find((spot) => spot.id === 'landmark.mach-loop.cad-west')!;
  const place = placeNameAt(table, spots, cadWest.latitude, cadWest.longitude);
  assert.equal(place.spot, 'Cad West', 'not the larger Mach Loop circle');
  assert.match(placeWhere(place), /^Cad West, /);
});

test('no GPS, or the 0,0 a camera writes without a fix, is unknown, never a place', () => {
  assert.equal(validPosition(undefined, undefined), false);
  assert.equal(validPosition(0, 0), false);
  assert.equal(validPosition(91, 0), false);
  assert.equal(validPosition(Number.NaN, 1), false);
  assert.equal(validPosition(52.3, -3.5), true);
  assert.deepEqual(placeNameAt(table, spots, 0, 0), {});
  assert.equal(placeWhere(null), '');
  assert.equal(placeWhere(undefined), '');
  assert.equal(placeGroupKey(undefined), '');
});

test('repeats are left out and the group key is the same in every language', () => {
  assert.equal(placeWhere({ near: 'Powys', region: 'Powys' }), 'Powys');
  assert.equal(placeGroupKey({ near: 'Rhayader', region: 'Wales', country: 'GB' }), 'Rhayader, Wales');
  assert.equal(placeGroupKey({ region: 'Wales', country: 'GB' }), 'Wales', 'no country words in the key');
});

test('Group by Place gathers photos by the town they were taken near; the rest go to "Place not known"', () => {
  const photo = (id: string, order: number, place?: string): ShootPhoto => ({ id, order, ...(place ? { place } : {}) });
  const grouping = autoGrouping([
    photo('a', 0, 'Rhayader, Wales'), photo('b', 1, 'Rhayader, Wales'), photo('c', 2, 'London, England'), photo('d', 3),
  ], 'place');
  assert.deepEqual(grouping.groups.map((g) => g.photoIds), [['a', 'b'], ['c'], ['d']]);
  assert.deepEqual(grouping.groups.map((g) => groupLabel(g, SHOOT_GROUP_WORDS_EN)), ['Near Rhayader, Wales', 'Near London, England', 'Place not known']);
});

test('the XMP place fields are the town, region and country in words; never the GPS position or a hand-drawn spot', () => {
  assert.deepEqual(placeXmpFields({ near: 'Rhayader', region: 'Wales', country: 'GB', spot: 'Cad West' }, 'en-GB'), { city: 'Rhayader', state: 'Wales', country: 'United Kingdom' });
  assert.deepEqual(placeXmpFields({}, 'en-GB'), {});
  assert.deepEqual(placeXmpFields(null), {});
  const packet = new TextDecoder().decode(tiffXmpPacket(placeXmpFields({ near: 'Rhayader', region: 'Wales', country: 'GB' }))!);
  assert.match(packet, /<photoshop:City>Rhayader<\/photoshop:City>/);
  assert.match(packet, /<photoshop:State>Wales<\/photoshop:State>/);
  assert.match(packet, /<photoshop:Country>United Kingdom<\/photoshop:Country>/);
  assert.doesNotMatch(packet, /GPS|52\.3|exif:/i);
});

test('a stored place is read strictly', () => {
  assert.deepEqual(readPlaceName({ near: 'Rhayader', region: 'Wales', country: 'GB' }), { near: 'Rhayader', region: 'Wales', country: 'GB' });
  assert.deepEqual(readPlaceName({}), {});
  assert.equal(readPlaceName({ near: '' }), null);
  assert.equal(readPlaceName({ country: 'gb' }), null);
  assert.equal(readPlaceName({ region: 'x'.repeat(201) }), null);
  assert.equal(readPlaceName(['Rhayader']), null);
  assert.equal(readPlaceName(null), null);
});

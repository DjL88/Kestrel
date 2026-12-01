import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  backdropOf, biasPatch, editAction, editRecord, isoBucket, normaliseCamera, normaliseLens, sanitiseEditRecord, sceneOf, shutterBucket, untouchedAuto, type EditRecord,
} from './editLearning';

const fixture = JSON.parse(readFileSync(new URL('../../tests/fixtures/edit-learning/synthetic-history.json', import.meta.url), 'utf8')) as { records: unknown[] };
const history = fixture.records.map(sanitiseEditRecord).filter((r): r is EditRecord => r !== null);

test('camera make and model are normalised to the short names people use', () => {
  assert.deepEqual(normaliseCamera('NIKON CORPORATION', 'NIKON Z 8'), { make: 'Nikon', model: 'Z 8' });
  assert.deepEqual(normaliseCamera('Canon', 'Canon EOS R5'), { make: 'Canon', model: 'EOS R5' });
  assert.deepEqual(normaliseCamera('SONY', 'ILCE-7RM5'), { make: 'Sony', model: 'ILCE-7RM5' });
  assert.deepEqual(normaliseCamera('OM Digital Solutions', 'OM-1'), { make: 'OM System', model: 'OM-1' });
  assert.deepEqual(normaliseCamera('Apple', 'iPhone 15 Pro'), { make: 'Apple', model: 'iPhone 15 Pro' });
  assert.deepEqual(normaliseCamera('FUJIFILM', 'X-T5\u0000\u0000'), { make: 'Fujifilm', model: 'X-T5' });
  assert.deepEqual(normaliseCamera('Acme Optics Ltd', 'Acme One'), { make: 'Acme', model: 'One' });
  // V3 keeps only the combined label in the model field (measureWorker.ts): the maker is read from it.
  assert.deepEqual(normaliseCamera(undefined, 'NIKON Z 8'), { make: 'Nikon', model: 'Z 8' });
  assert.deepEqual(normaliseCamera(undefined, 'SONY ILCE-7RM5'), { make: 'Sony', model: 'ILCE-7RM5' });
  assert.equal(normaliseCamera(undefined, ''), null);
  assert.equal(normaliseCamera(42, null), null);
});

test('lens names keep only plain characters; empty or placeholder lenses are unknown', () => {
  assert.equal(normaliseLens('NIKKOR Z 100-400mm f/4.5-5.6 VR S'), 'NIKKOR Z 100-400mm f/4.5-5.6 VR S');
  assert.equal(normaliseLens('EF70-200mm f/2.8L IS II USM — owner: J. Smith'), 'EF70-200mm f/2.8L IS II USM owner J. Smith'.slice(0, 60));
  assert.equal(normaliseLens('----'), null);
  assert.equal(normaliseLens(''), null);
});

test('ISO and shutter are kept only as buckets', () => {
  assert.equal(isoBucket(64), 100);
  assert.equal(isoBucket(1000), 1600);
  assert.equal(isoBucket(409600), 102400);
  assert.equal(isoBucket(0), null);
  assert.equal(shutterBucket(1 / 4000), 'faster-1/2000');
  assert.equal(shutterBucket(1 / 250), '1/500-1/125');
  assert.equal(shutterBucket(2), 'slower-1/4');
  assert.equal(shutterBucket(undefined), null);
  assert.equal(sceneOf(['bird', 'seascape']), 'seascape');
  assert.equal(sceneOf(['Puffin on a cliff']), null);
  assert.equal(backdropOf(['bird', 'sky']), 'open-sky');
  assert.equal(backdropOf(['bird', 'sky', 'seascape']), 'other');
  assert.equal(backdropOf(['bird']), 'unknown', 'no sky label: never guessed');
  assert.equal(backdropOf([]), 'unknown');
});

test('a record holds numbers and fixed words only: no file names, paths, GPS, serials or times finer than a day', () => {
  const record = editRecord({
    autoRecipe: { exposure: 0.4, warmth: 0.1, contrast: 0.2 }, finalRecipe: { exposure: 0.7, warmth: 0.1, contrast: 0.2 }, strength: 1,
    exif: { make: 'NIKON CORPORATION', model: 'NIKON Z 8', lens: 'NIKKOR Z 400mm f/4.5 VR S', iso: 2500, exposureTime: 1 / 3200 },
    subjectKind: 'bird', labels: ['bird', 'seascape'], appVersion: '26.12.0', nowMs: Date.UTC(2026, 10, 30, 23, 59, 59),
  });
  assert.equal(record.day, '2026-11-30');
  assert.deepEqual(record.camera, { make: 'Nikon', model: 'Z 8' });
  assert.equal(record.iso, 3200);
  assert.equal(record.shutter, 'faster-1/2000');
  assert.equal(record.scene, 'seascape');
  assert.equal(record.action, 'edited');
  assert.equal(record.final.exposure, 0.7);
  const text = JSON.stringify(record);
  for (const banned of ['.NEF', '.jpg', '/', 'GPS', 'serial', 'T23:']) if (banned !== '/') assert.ok(!text.includes(banned), banned);
  assert.deepEqual(Object.keys(record).sort(), ['action', 'appVersion', 'backdrop', 'camera', 'day', 'final', 'iso', 'lens', 'proposal', 'scene', 'shutter', 'strength', 'subjectKind', 'v']);
  // Species names never reach a record: only the fixed subject kinds.
  assert.equal(editRecord({ autoRecipe: {}, finalRecipe: {}, strength: 1, exif: {}, subjectKind: 'Atlantic puffin', appVersion: '26.12.0', nowMs: 0 }).subjectKind, null);
});

test('accepted, edited and rejected are told apart (tuning counts as what was shown)', () => {
  const p = { exposure: 0.5, warmth: 0.1 };
  assert.equal(editAction(p, p, 1), 'accepted');
  assert.equal(editAction(p, { exposure: 0.8, warmth: 0.1 }, 1), 'edited');
  assert.equal(editAction(p, { exposure: 0.8, warmth: 0.1 }, 1, { exposure: 0.3 }), 'accepted');
  assert.equal(editAction(p, {}, 1), 'rejected');
  assert.equal(editAction(p, p, 0), 'rejected');
  assert.equal(editAction(p, p, 1, {}, true), 'rejected');
});

test('stored records are read back strictly: unknown fields and words are dropped', () => {
  const good = history[0];
  const dirty = { ...good, fileName: 'DSC_0001.NEF', gps: [51.5, -0.1], subjectKind: 'Atlantic puffin', camera: { make: 'Nikon', model: 'Z 8 <script>' } };
  const clean = sanitiseEditRecord(dirty)!;
  assert.ok(!('fileName' in clean) && !('gps' in clean));
  assert.equal(clean.subjectKind, null);
  assert.equal(clean.camera, null);
  assert.equal(sanitiseEditRecord({ ...good, day: '2026-11-30T10:00:00Z' }), null);
  assert.equal(sanitiseEditRecord({ ...good, action: 'deleted' }), null);
});

test('a tuning patch stays inside each slider range and Reset takes exactly it back', () => {
  const recipe = { exposure: 4.9, warmth: 0.1, contrast: 0.2 };
  const patch = biasPatch(recipe, { exposure: 0.5, warmth: -0.05 });
  assert.deepEqual(patch, { exposure: 5, warmth: 0.05 });
  const back = biasPatch({ exposure: 0.6, warmth: 0.05 }, { exposure: 0.5, warmth: -0.05 }, -1);
  assert.deepEqual(back, { exposure: 0.1, warmth: 0.1 });
  assert.deepEqual(biasPatch(recipe, {}), {});
  assert.equal(untouchedAuto({ exposure: 0.4, colour: 1 }, { exposure: 0.4, colour: 1 }), true);
  assert.equal(untouchedAuto({ exposure: 0.4 }, { exposure: 0.4, colour: 1 }), false, 'colour is a style slider too');
  assert.equal(untouchedAuto({ exposure: 0.5 }, { exposure: 0.4 }), false);
});

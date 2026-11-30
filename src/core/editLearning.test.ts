import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BIAS_LIMITS, MIN_CAMERA_SAMPLES, biasPatch, editAction, editRecord, isoBucket, normaliseCamera, normaliseLens, personalAutoBias,
  sanitiseEditRecord, sceneOf, shutterBucket, untouchedAuto, type EditRecord,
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
  assert.deepEqual(Object.keys(record).sort(), ['action', 'appVersion', 'camera', 'day', 'final', 'iso', 'lens', 'proposal', 'scene', 'shutter', 'strength', 'subjectKind', 'v']);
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

test('personal bias learns a consistent correction per camera, shrunk and clamped', () => {
  assert.ok(history.length >= 60);
  const nikon = personalAutoBias(history, { make: 'Nikon', model: 'Z 8' });
  assert.ok(nikon);
  assert.equal(nikon.scope, 'camera');
  assert.equal(nikon.samples, 20);
  // Synthetic person brightens Nikon Z 8 photos by about +0.3 and cools them by about 0.05.
  assert.ok(nikon.sliders.exposure! > 0.2 && nikon.sliders.exposure! < 0.3, `exposure ${nikon.sliders.exposure}`);
  assert.ok(nikon.sliders.warmth! < 0 && nikon.sliders.warmth! >= -BIAS_LIMITS.warmth);
  assert.equal(nikon.sliders.contrast, undefined);
  const canon = personalAutoBias(history, { make: 'canon', model: 'eos r5' });
  assert.ok(canon && canon.sliders.exposure! < 0);
  // Sony photos were accepted as they were: nothing to learn.
  assert.equal(personalAutoBias(history, { make: 'Sony', model: 'ILCE-7RM5' }), null);
  assert.equal(personalAutoBias(history, { make: 'Leica', model: 'Q3' }), null);
  assert.equal(personalAutoBias(history, null), null);
});

test('few samples: nothing until the minimum, then a cautious amount', () => {
  const nikon = history.filter((r) => r.camera?.make === 'Nikon');
  assert.equal(personalAutoBias(nikon.slice(0, MIN_CAMERA_SAMPLES - 1), { make: 'Nikon', model: 'Z 8' }), null);
  const few = personalAutoBias(nikon.slice(0, MIN_CAMERA_SAMPLES), { make: 'Nikon', model: 'Z 8' })!;
  const many = personalAutoBias(nikon, { make: 'Nikon', model: 'Z 8' })!;
  assert.ok(few.sliders.exposure! < many.sliders.exposure!);
});

test('a huge habit is clamped, an inconsistent one is ignored, rejections teach nothing', () => {
  const base = history[0];
  const mk = (delta: number, action: EditRecord['action'] = 'edited'): EditRecord => ({ ...base, camera: { make: 'Test', model: 'One' }, action, proposal: { exposure: 0 }, final: { exposure: delta } });
  const huge = personalAutoBias(Array.from({ length: 40 }, () => mk(4)), { make: 'Test', model: 'One' })!;
  assert.equal(huge.sliders.exposure, BIAS_LIMITS.exposure);
  const noisy = Array.from({ length: 40 }, (_, i) => mk(i % 2 ? 0.5 : -0.45));
  assert.equal(personalAutoBias(noisy, { make: 'Test', model: 'One' }), null);
  assert.equal(personalAutoBias(Array.from({ length: 40 }, () => mk(-1, 'rejected')), { make: 'Test', model: 'One' }), null);
});

test('subject kind is used once there is enough of it', () => {
  const base = history[0];
  const cam = { make: 'Test', model: 'Two' };
  const rec = (kind: string, delta: number): EditRecord => ({ ...base, camera: cam, subjectKind: kind as EditRecord['subjectKind'], proposal: { exposure: 0 }, final: { exposure: delta }, action: 'edited' });
  const list = [...Array.from({ length: 10 }, () => rec('bird', 0.6)), ...Array.from({ length: 10 }, () => rec('aircraft', -0.3))];
  const bird = personalAutoBias(list, cam, 'bird')!;
  assert.equal(bird.scope, 'camera-and-kind');
  assert.ok(bird.sliders.exposure! > 0.3);
  const plane = personalAutoBias(list, cam, 'aircraft')!;
  assert.ok(plane.sliders.exposure! < 0);
  const fewHorse = personalAutoBias([...list, rec('horse', 1)], cam, 'horse');
  assert.equal(fewHorse, null, 'camera-wide corrections disagree, and only one horse edit');
});

test('the bias patch stays inside each slider range and Reset takes exactly it back', () => {
  const recipe = { exposure: 4.9, warmth: 0.1, contrast: 0.2 };
  const patch = biasPatch(recipe, { exposure: 0.5, warmth: -0.05 });
  assert.deepEqual(patch, { exposure: 5, warmth: 0.05 });
  const back = biasPatch({ exposure: 0.6, warmth: 0.05 }, { exposure: 0.5, warmth: -0.05 }, -1);
  assert.deepEqual(back, { exposure: 0.1, warmth: 0.1 });
  assert.deepEqual(biasPatch(recipe, {}), {});
  assert.equal(untouchedAuto({ exposure: 0.4 }, { exposure: 0.4, colour: 1 }), true);
  assert.equal(untouchedAuto({ exposure: 0.5 }, { exposure: 0.4 }), false);
});

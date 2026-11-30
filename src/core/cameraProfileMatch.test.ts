import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_STRENGTH, matchCameraProfile, modelLabel, normaliseModel, type CameraProfileRef } from './cameraProfileMatch';

const p = (id: string, make: string, model: string, style: string, source: 'own' | 'shared' = 'own'): CameraProfileRef => ({ id, make, model, style, source });

test('model names from different sources meet', () => {
  const want = { brand: 'nikon', family: 'z', number: '6', generation: 'iii' };
  assert.deepEqual(normaliseModel('NIKON CORPORATION', 'NIKON Z 6_3'), want);
  assert.deepEqual(normaliseModel('', 'Z6III'), want, 'a Nikon Z model needs no Make');
  assert.equal(normaliseModel('', 'XYZ 100').brand, '', 'an unknown line stays unknown');
  assert.deepEqual(normaliseModel('Nikon', 'Z6III'), want);
  assert.deepEqual(normaliseModel('Nikon', 'Nikon Z6 III'), want);
  assert.deepEqual(normaliseModel('NIKON CORPORATION', 'NIKON Z 8'), { brand: 'nikon', family: 'z', number: '8', generation: '' });
  assert.deepEqual(normaliseModel('NIKON CORPORATION', 'NIKON Z 6_2'), { brand: 'nikon', family: 'z', number: '6', generation: 'ii' });
  assert.deepEqual(normaliseModel('Canon', 'Canon EOS R6 Mark II'), { brand: 'canon', family: 'r', number: '6', generation: 'ii' });
  assert.deepEqual(normaliseModel('SONY', 'ILCE-7M4'), { brand: 'sony', family: 'ilce', number: '7', generation: 'iv' });
  assert.equal(modelLabel(normaliseModel('Nikon', 'NIKON Z 6_3')), 'Z6III');
});

test('first match wins down the fallback chain', () => {
  const z6iii = { make: 'NIKON CORPORATION', model: 'NIKON Z 6_3', style: 'AUTO' };
  const all = [
    p('own-z63-auto', 'NIKON CORPORATION', 'NIKON Z 6_3', 'AUTO'),
    p('own-z63-std', 'NIKON CORPORATION', 'NIKON Z 6_3', 'STANDARD'),
    p('own-z63-vivid', 'NIKON CORPORATION', 'NIKON Z 6_3', 'VIVID'),
    p('shared-z63-auto', 'Nikon', 'Z6III', 'AUTO', 'shared'),
    p('own-z62', 'NIKON CORPORATION', 'NIKON Z 6_2', 'STANDARD'),
    p('own-z8', 'NIKON CORPORATION', 'NIKON Z 8', 'AUTO'),
    p('own-d850', 'NIKON CORPORATION', 'NIKON D850', 'STANDARD'),
    p('canon-r5', 'Canon', 'Canon EOS R5', 'Standard'),
  ];
  const drop = (...ids: string[]) => all.filter((x) => !ids.includes(x.id));

  let m = matchCameraProfile(z6iii, all);
  assert.equal(m.level, 'own-model-style');
  assert.equal(m.look?.id, 'own-z63-auto');
  assert.equal(m.strength, 1);

  m = matchCameraProfile(z6iii, drop('own-z63-auto'));
  assert.equal(m.level, 'own-model-nearest-style');
  assert.equal(m.look?.id, 'own-z63-std', 'the Standard-equivalent before Vivid');

  m = matchCameraProfile(z6iii, drop('own-z63-auto', 'own-z63-std', 'own-z63-vivid'));
  assert.equal(m.level, 'shared-model-style');
  assert.equal(m.look?.id, 'shared-z63-auto');

  m = matchCameraProfile(z6iii, drop('own-z63-auto', 'own-z63-std', 'own-z63-vivid', 'shared-z63-auto'));
  assert.equal(m.level, 'series');
  assert.equal(m.look?.id, 'own-z62');
  assert.equal(m.reason, 'Look: Nikon Z6 series (no Z6III profile yet)');

  m = matchCameraProfile(z6iii, drop('own-z63-auto', 'own-z63-std', 'own-z63-vivid', 'shared-z63-auto', 'own-z62'));
  assert.equal(m.level, 'family');
  assert.equal(m.look?.id, 'own-z8');
  assert.equal(m.reason, 'Look: Nikon Z family (no Z6III profile yet)');
  assert.equal(m.reasonKey, 'cameraLook.family');

  m = matchCameraProfile(z6iii, [all[6]!, all[7]!]);
  assert.equal(m.level, 'brand');
  assert.equal(m.look?.id, 'own-d850');

  m = matchCameraProfile(z6iii, [all[7]!]);
  assert.equal(m.level, 'neutral');
  assert.equal(m.look, null);
  assert.equal(m.strength, 0);
  assert.match(m.reason, /InFlight neutral/);
});

test('only the look is borrowed: sensor values never come from another model', () => {
  const z6iii = { make: 'NIKON CORPORATION', model: 'NIKON Z 6_3', style: 'AUTO' };
  const family = matchCameraProfile(z6iii, [p('own-z8', 'NIKON CORPORATION', 'NIKON Z 8', 'AUTO')]);
  assert.equal(family.look?.id, 'own-z8');
  assert.equal(family.sensor, null, 'no Z 8 colour matrix, white balance or noise for a Z6III');
  // Same model, other style: the look is the nearest style and the sensor values are the model's own.
  const nearest = matchCameraProfile(z6iii, [p('own-z63-std', 'NIKON CORPORATION', 'NIKON Z 6_3', 'STANDARD')]);
  assert.equal(nearest.sensor?.id, 'own-z63-std');
});

test('borrowed looks are softened more the further away they are', () => {
  const order = ['own-model-style', 'shared-model-style', 'own-model-nearest-style', 'shared-model-nearest-style', 'series', 'family', 'brand', 'neutral'] as const;
  for (let i = 1; i < order.length; i++) assert.ok(LOOK_STRENGTH[order[i]!] < LOOK_STRENGTH[order[i - 1]!], order[i]);
  const z6iii = { make: 'Nikon', model: 'Z6III', style: 'AUTO' };
  const series = matchCameraProfile(z6iii, [p('a', 'Nikon', 'Z 6_2', 'AUTO')]);
  const fam = matchCameraProfile(z6iii, [p('b', 'Nikon', 'Z 8', 'AUTO')]);
  const brand = matchCameraProfile(z6iii, [p('c', 'Nikon', 'D850', 'AUTO')]);
  assert.ok(series.softening < fam.softening && fam.softening < brand.softening);
  assert.equal(Math.round((series.strength + series.softening) * 100) / 100, 1);
});

test('a shared profile of the same model in another style is used before any relative, with a true reason', () => {
  const z6iii = { make: 'NIKON CORPORATION', model: 'NIKON Z 6_3', style: 'AUTO' };
  const m = matchCameraProfile(z6iii, [
    p('shared-z63-vivid', 'Nikon', 'Z6III', 'VIVID', 'shared'),
    p('shared-z63-std', 'Nikon', 'Z6III', 'STANDARD', 'shared'),
    p('own-z62', 'NIKON CORPORATION', 'NIKON Z 6_2', 'AUTO'),
  ]);
  assert.equal(m.level, 'shared-model-nearest-style');
  assert.equal(m.look?.id, 'shared-z63-std', 'the Standard-equivalent before Vivid');
  assert.equal(m.sensor?.id, 'shared-z63-std', 'same model, so its sensor values apply');
  assert.equal(m.strength, LOOK_STRENGTH['shared-model-nearest-style']);
  assert.equal(m.reason, 'Look: Nikon Z6III, STANDARD (no AUTO profile yet)');
  assert.doesNotMatch(m.reason, /no Z6III profile/);
});

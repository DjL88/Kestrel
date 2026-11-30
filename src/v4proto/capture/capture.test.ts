import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureName, frameClipping, lensList, lensName } from './lenses';

test('lenses: iPhone and Android labels become Ultra wide, Main, Tele, Front, in that order', () => {
  const list = lensList([
    { deviceId: 'f', label: 'Front Camera' }, { deviceId: 't', label: 'Back Telephoto Camera' },
    { deviceId: 'u', label: 'Back Ultra Wide Camera' }, { deviceId: 'm', label: 'Back Camera' },
  ]);
  assert.deepEqual(list.map((l) => l.name), ['Ultra wide', 'Main', 'Tele', 'Front']);
  assert.equal(lensName('camera2 0, facing back', 0).back, true);
  assert.equal(lensName('camera2 1, facing front', 1).name, 'Front');
  const android = lensList([{ deviceId: 'a', label: 'camera2 0, facing back' }, { deviceId: 'b', label: 'camera2 2, facing back' }]);
  assert.equal(new Set(android.map((l) => l.name)).size, 2, 'unknown cameras keep distinct names');
});

test('capture: live clipping share and file names', () => {
  const frame = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 120, 120, 120, 255, 100, 100, 100, 255]);
  assert.deepEqual(frameClipping(frame), { bright: 0.25, dark: 0.25 });
  assert.equal(captureName(new Date(2026, 10, 30, 4, 15, 23)), 'InFlight-20261130-041523.jpg');
  assert.equal(captureName(new Date(2026, 10, 30, 4, 15, 23), 2), 'InFlight-20261130-041523-2.jpg');
});

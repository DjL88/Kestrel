import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanCameraAddress, ptpIpIdentity } from './wifiTether';

test('a camera address is taken only as numbers (IPv4) or an IPv6 address; names and junk are refused', () => {
  assert.equal(cleanCameraAddress(' 192.168.1.1 '), '192.168.1.1');
  assert.equal(cleanCameraAddress('10.0.0.25'), '10.0.0.25');
  assert.equal(cleanCameraAddress('fe80::1'), 'fe80::1');
  assert.equal(cleanCameraAddress('192.168.1.300'), null);
  assert.equal(cleanCameraAddress('camera.local'), null);
  assert.equal(cleanCameraAddress('http://192.168.1.1'), null);
  assert.equal(cleanCameraAddress(''), null);
});

test('this computer keeps one PTP/IP identity, so a camera paired once recognises it next time', () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
  let made = 0;
  const make = () => { made++; return Uint8Array.from({ length: 16 }, (_, i) => i * 7); };
  const first = ptpIpIdentity(storage, make);
  const second = ptpIpIdentity(storage, make);
  assert.equal(first.length, 16);
  assert.deepEqual([...second], [...first]);
  assert.equal(made, 1);
  // Storage that refuses: still an identity for this shoot.
  assert.equal(ptpIpIdentity({ getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } }, make).length, 16);
});

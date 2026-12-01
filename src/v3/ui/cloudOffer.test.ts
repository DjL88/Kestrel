import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Job, V3Photo } from '../contract';
import { heavyRawFiles } from './CloudOffer';

const photo = (id: string, kind: V3Photo['kind'], picked: boolean, status = 'ready') =>
  ({ id, name: `${id}`, kind, size: 40_000_000, picked, edit: { status, pixels: null } } as unknown as V3Photo);
const job = (kind: V3Job['kind'], status: V3Job['status']) => ({ id: 'j', kind, status } as unknown as V3Job);

test('a heavy job is editing picks or saving; its RAW work is the RAW picks, else every RAW', () => {
  const photos = [photo('a', 'raw', true), photo('b', 'raw', true), photo('c', 'jpeg', true), photo('d', 'raw', false)];
  assert.deepEqual(heavyRawFiles({ photos, jobs: [job('share', 'running')] }).files.map((f) => f.id), ['a', 'b']);
  assert.equal(heavyRawFiles({ photos, jobs: [job('share', 'running')] }).running, true);
  assert.equal(heavyRawFiles({ photos, jobs: [job('import', 'running')] }).running, false, 'reading files is not develop work');
  assert.equal(heavyRawFiles({ photos, jobs: [job('export', 'done')] }).running, false);
  assert.equal(heavyRawFiles({ photos: [photo('a', 'raw', true, 'developing')], jobs: [] }).running, true, 'picks being edited');
  assert.deepEqual(heavyRawFiles({ photos: [photo('x', 'raw', false), photo('y', 'jpeg', false)], jobs: [] }).files.map((f) => f.id), ['x']);
});

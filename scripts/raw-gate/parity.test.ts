import assert from 'node:assert/strict';
import test from 'node:test';
import { compareParity } from './parity';

const row = (file: string, d: string, j: string) => ({ file, developSha256: d, jpegSha256: j });

test('parity passes only when every file has the same develop and the same saved JPEG in both engines', () => {
  assert.deepEqual(compareParity([row('a.NEF', 'd1', 'j1'), row('b.NEF', 'd2', 'j2')], [row('b.NEF', 'd2', 'j2'), row('a.NEF', 'd1', 'j1')]), []);
  const problems = compareParity([row('a.NEF', 'd1', 'j1'), row('b.NEF', 'd2', 'j2')], [row('a.NEF', 'dX', 'jX')]);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /a\.NEF: the 16-bit develop differs/);
  assert.match(problems[2], /b\.NEF: missing from the native report/);
  assert.match(compareParity([row('a.NEF', 'd1', 'j1')], [row('a.NEF', 'd1', 'j1'), row('c.NEF', 'd', 'j')])[0], /c\.NEF: missing from the WebAssembly report/);
  assert.match(compareParity([], [])[0], /no files/);
  assert.match(compareParity([{ file: 'a.NEF' }], [{ file: 'a.NEF' }])[0], /no develop digest/);
});

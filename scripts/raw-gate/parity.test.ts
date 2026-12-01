import assert from 'node:assert/strict';
import test from 'node:test';
import { compareParity } from './parity';

const row = (file: string, d: string, j: string, tag = 'icc') => ({ file, developSha256: d, jpegSha256: j, jpegColourTag: tag });

test('parity passes only when every file has the same develop and the same saved JPEG in both engines', () => {
  assert.deepEqual(compareParity([row('a.NEF', 'd1', 'j1'), row('b.NEF', 'd2', 'j2')], [row('b.NEF', 'd2', 'j2'), row('a.NEF', 'd1', 'j1')]), []);
  const problems = compareParity([row('a.NEF', 'd1', 'j1'), row('b.NEF', 'd2', 'j2')], [row('a.NEF', 'dX', 'jX')]);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /a\.NEF: the 16-bit develop differs/);
  assert.match(problems[2], /b\.NEF: missing from the native report/);
  assert.match(compareParity([row('a.NEF', 'd1', 'j1')], [row('a.NEF', 'd1', 'j1'), row('c.NEF', 'd', 'j')])[0], /c\.NEF: missing from the WebAssembly report/);
  assert.match(compareParity([], [])[0], /no files/);
  assert.match(compareParity([{ file: 'a.NEF' }], [{ file: 'a.NEF' }])[0], /no develop digest/);
  const rec = (ev: number, sha: string) => ({ ...row('a.NEF', 'd1', 'j1'), recoveryEv: ev, recoverySha256: sha });
  assert.deepEqual(compareParity([rec(-1.875, 'r')], [rec(-1.875, 'r')]), []);
  assert.match(compareParity([rec(-1.875, 'r')], [rec(-1.75, 'r')])[0], /recovery offset differs/);
  assert.match(compareParity([rec(-1.875, 'r')], [rec(-1.875, 'x')])[0], /recovery develop differs/);
});

test('parity fails a saved JPEG without the sRGB tag in either engine, or with none recorded', () => {
  assert.match(compareParity([row('a.NEF', 'd', 'j', 'none')], [row('a.NEF', 'd', 'j')])[0], /must say sRGB \(ICC\) in both engines \(WebAssembly none, native icc\)/);
  assert.match(compareParity([row('a.NEF', 'd', 'j')], [{ file: 'a.NEF', developSha256: 'd', jpegSha256: 'j' }])[0], /native not recorded/);
});

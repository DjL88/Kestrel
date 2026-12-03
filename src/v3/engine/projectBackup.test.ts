import assert from 'node:assert/strict';
import test from 'node:test';
import { fingerprint, makeBackup, matchBackup, parseBackup, restoredMatchKey, type BackupPhoto } from './projectBackup';

const recipe = { exposure: 0.75, warmth: 0, colour: 0 };
const edit = { decision: 'keep' as const, picked: true, rating: 4, recipe, strength: 0.8, copies: [2] };
async function example(): Promise<BackupPhoto> {
  return { name: 'robin.jpg', size: 3, sha256: await fingerprint(new Blob(['abc'])), edit,
    copies: [{ number: 2, edit: { ...edit, copies: undefined, recipe: { ...recipe, exposure: -0.1 } } }] };
}

test('portable recipes and copies round-trip without paths or source pixels', async () => {
  const row = await example();
  const blob = makeBackup('Robins', [row]);
  const text = await blob.text();
  const got = parseBackup(text);
  assert.equal(got.title, 'Robins');
  assert.equal(got.photos[0].edit.rating, 4);
  assert.equal(got.photos[0].copies[0].edit.recipe?.exposure, -0.1);
  assert.equal(got.photos[0].sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.doesNotMatch(text, /blob:|data:image|lastModified|"path"/);
  assert.notEqual(restoredMatchKey('project-a', row), restoredMatchKey('project-b', row));
});

test('a same-name, same-size imposter does not receive any backup edits', async () => {
  const row = await example();
  const backup = parseBackup(await makeBackup('Robins', [row]).text());
  assert.equal(await matchBackup(backup, row, async () => new Blob(['xyz'])), null);
  assert.equal(await matchBackup(backup, { name: 'other.jpg', size: 3 }, () => { throw Error('must not read'); }), null);
  assert.equal((await matchBackup(backup, row, async () => new Blob(['abc'])))?.edit.rating, 4);
});

test('bad schemas, ambiguous identities and missing versions are refused', async () => {
  const row = await example();
  assert.throws(() => parseBackup('{"format":"inflight-project","version":2}'));
  assert.throws(() => parseBackup('{"__proto__":{"polluted":true}}'));
  assert.throws(() => makeBackup('Robins', [row, row]));
  assert.throws(() => makeBackup('Robins', [{ ...row, copies: [] }]));
  assert.throws(() => makeBackup('Robins', [{ ...row, sha256: 'abc' }]));
  assert.throws(() => makeBackup('Robins', [{ ...row, name: '../robin.jpg' }]));
});

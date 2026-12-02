import assert from 'node:assert/strict';
import test from 'node:test';
import { DropboxContentHash, type CopyDestination, type CopyResult, type CopySource } from '../core/copyDestination';
import { backupToDrive, sameOnDrive } from './copyOriginals';

const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7) & 0xff);
const source: CopySource = { size: bytes.length, slice: async (start, end) => bytes.slice(start, end) };
const copy = { path: 'D:/Shoots/2026/Puffins/DSC_0001.NEF', size: bytes.length, sha256: 'ab12' };

/** A pretend drive: answers each name from `answers`, records what was asked. */
function drive(answers: Record<string, CopyResult>) {
  const asked: { dest: CopyDestination; path: string }[] = [];
  const write = async (dest: CopyDestination, path: string): Promise<CopyResult> => {
    asked.push({ dest, path });
    return answers[path] ?? { path, verified: true, hash: { kind: 'sha256', value: 'ab12' } };
  };
  return { asked, write: write as unknown as typeof import('./driveWriter').writeNew };
}

test('the backup goes to the drive\'s "InFlight copies" folder under the photo\'s own name, and counts once the drive verified it', async () => {
  const d = drive({});
  const outcome = await backupToDrive('dropbox', copy, 'InFlight copies/2026/Puffins', 'DSC_0001.NEF', undefined, { write: d.write, source });
  assert.deepEqual(outcome, { ok: true, path: 'InFlight copies/2026/Puffins/DSC_0001.NEF', alreadyThere: false });
  assert.equal(d.asked[0].dest.kind, 'dropbox');
  assert.equal(d.asked[0].dest.root, '');
});

test('a file already there with the same bytes counts as the copy; a different one is never overwritten: the next free name is used', async () => {
  const same = drive({ 'F/DSC_0001.NEF': { refused: 'exists', path: 'F/DSC_0001.NEF', existing: { kind: 'sha256', value: 'AB12' } } });
  assert.deepEqual(await backupToDrive('googledrive', copy, 'F', 'DSC_0001.NEF', undefined, { write: same.write, source }), { ok: true, path: 'F/DSC_0001.NEF', alreadyThere: true });
  assert.equal(same.asked[0].dest.root, 'root', 'Google Drive starts at the top of My Drive');
  const other = drive({ 'F/DSC_0001.NEF': { refused: 'exists', path: 'F/DSC_0001.NEF', existing: { kind: 'sha256', value: 'ffff' } } });
  const outcome = await backupToDrive('onedrive', copy, 'F', 'DSC_0001.NEF', undefined, { write: other.write, source });
  assert.deepEqual(outcome, { ok: true, path: 'F/DSC_0001 (2).NEF', alreadyThere: false });
  assert.deepEqual(other.asked.map((a) => a.path), ['F/DSC_0001.NEF', 'F/DSC_0001 (2).NEF']);
});

test('a refusal is passed on by its kind, so the receipt can say what to do (sign in again, offline, full)', async () => {
  const d = drive({ 'F/DSC_0001.NEF': { refused: 'signIn', path: 'F/DSC_0001.NEF' } });
  assert.deepEqual(await backupToDrive('dropbox', copy, 'F', 'DSC_0001.NEF', undefined, { write: d.write, source }), { ok: false, code: 'signIn' });
});

test('Dropbox\'s own content hash is worked out from the copy to tell the same file; an unknown hash is not trusted', async () => {
  const hash = new DropboxContentHash().update(bytes).digest();
  assert.equal(await sameOnDrive({ kind: 'dropbox', value: hash.toUpperCase() }, source, 'x'), true);
  assert.equal(await sameOnDrive({ kind: 'dropbox', value: 'ff' }, source, 'x'), false);
  assert.equal(await sameOnDrive(null, source, 'x'), false);
  assert.equal(await sameOnDrive({ kind: 'sha1', value: 'abc' }, source, 'x'), false);
});

test('in the desktop app the drive is handed the verified copy by its path, never its bytes', async () => {
  const sent: unknown[] = [];
  const write = (async (_dest: CopyDestination, path: string, src: unknown): Promise<CopyResult> => { sent.push(src); return { path, verified: true, hash: { kind: 'sha256', value: 'ab12' } }; }) as unknown as typeof import('./driveWriter').writeNew;
  const outcome = await backupToDrive('googledrive', copy, 'F', 'DSC_0001.NEF', undefined, { write });
  assert.equal(outcome.ok, true);
  assert.deepEqual(sent, [{ path: copy.path, size: copy.size }]);
});

test('a Dropbox clash on a copy sent by path gets the next free name (its bytes are not read here to compare)', async () => {
  assert.equal(await sameOnDrive({ kind: 'dropbox', value: 'abc' }, null, 'x'), false);
  const d = drive({ 'F/DSC_0001.NEF': { refused: 'exists', path: 'F/DSC_0001.NEF', existing: { kind: 'dropbox', value: 'abc' } } });
  const outcome = await backupToDrive('dropbox', copy, 'F', 'DSC_0001.NEF', undefined, { write: d.write });
  assert.deepEqual(outcome, { ok: true, path: 'F/DSC_0001 (2).NEF', alreadyThere: false });
});

test('the writer\'s own same flag decides: same is already there, different (or unknown) gets the next free name', async () => {
  const same = drive({ 'F/DSC_0001.NEF': { refused: 'exists', path: 'F/DSC_0001.NEF', existing: { kind: 'dropbox', value: 'abc' }, same: true } });
  assert.deepEqual(await backupToDrive('dropbox', copy, 'F', 'DSC_0001.NEF', undefined, { write: same.write }), { ok: true, path: 'F/DSC_0001.NEF', alreadyThere: true });
  const differs = drive({ 'F/DSC_0001.NEF': { refused: 'exists', path: 'F/DSC_0001.NEF', existing: { kind: 'sha256', value: 'ab12' }, same: false } });
  assert.deepEqual(await backupToDrive('googledrive', copy, 'F', 'DSC_0001.NEF', undefined, { write: differs.write }), { ok: true, path: 'F/DSC_0001 (2).NEF', alreadyThere: false }, 'the writer\'s answer wins over a hash compared here');
});

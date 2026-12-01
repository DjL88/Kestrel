import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { copyPathParts, DROPBOX_BLOCK, DropboxContentHash, handledByDriveWriter, safeCopyName, UPLOAD_CHUNK } from './copyDestination.ts';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();

/** Dropbox's spec, done the slow obvious way with node's own SHA-256. */
function dropboxReference(bytes: Uint8Array): string {
  const blocks: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += DROPBOX_BLOCK) blocks.push(sha(bytes.subarray(at, at + DROPBOX_BLOCK)));
  return createHash('sha256').update(Buffer.concat(blocks)).digest('hex');
}

test('Dropbox content hash matches its spec, however the bytes arrive (empty, small, several blocks, odd pieces)', () => {
  const big = new Uint8Array(DROPBOX_BLOCK * 2 + 12_345);
  for (let i = 0; i < big.length; i += 1) big[i] = (i * 31 + 7) & 0xff;
  for (const bytes of [new Uint8Array(0), big.subarray(0, 10), big.subarray(0, DROPBOX_BLOCK), big]) {
    const whole = new DropboxContentHash().update(bytes).digest();
    const pieces = new DropboxContentHash();
    for (let at = 0; at < bytes.length; at += 1_000_003) pieces.update(bytes.subarray(at, at + 1_000_003));
    assert.equal(whole, dropboxReference(bytes));
    assert.equal(pieces.digest(), whole);
  }
});

test('the network services come to the drive writer; a folder and a mounted NAS use the native copy', () => {
  const at = (kind: Parameters<typeof handledByDriveWriter>[0]['kind'], via?: 'mount' | 'webdav') => handledByDriveWriter({ kind, label: '', root: '/', template: '', via });
  assert.equal(at('folder'), false);
  assert.equal(at('nas', 'mount'), false);
  assert.equal(at('nas', 'webdav'), true);
  for (const kind of ['googledrive', 'dropbox', 'onedrive'] as const) assert.equal(at(kind), true);
});

test('paths stay under the chosen root, and names lose only what the service refuses', () => {
  assert.deepEqual(copyPathParts('dropbox', '../../Shoots/1 Dec/DSC_0001.NEF'), { folders: ['Shoots', '1 Dec'], name: 'DSC_0001.NEF' });
  assert.deepEqual(copyPathParts('onedrive', 'Shoots/Puffins: Skomer?/a.NEF'), { folders: ['Shoots', 'Puffins_ Skomer_'], name: 'a.NEF' });
  assert.equal(safeCopyName('onedrive', 'trailing. '), 'trailing');
  assert.equal(safeCopyName('onedrive', 'CON.jpg'), '_CON.jpg');
  assert.equal(safeCopyName('googledrive', 'Puffins: Skomer?'), 'Puffins: Skomer?');
  assert.equal(safeCopyName('dropbox', '..'), null);
  assert.equal(copyPathParts('dropbox', '../..'), null);
  const long = `${'a'.repeat(300)}.NEF`;
  assert.equal(safeCopyName('dropbox', long)!.length, 255);
  assert.ok(safeCopyName('dropbox', long)!.endsWith('.NEF'));
});

test('upload pieces are whole units of each service', () => {
  assert.equal(UPLOAD_CHUNK.dropbox % (4 * 1024 * 1024), 0);
  assert.equal(UPLOAD_CHUNK.onedrive % (320 * 1024), 0);
  assert.equal(UPLOAD_CHUNK.googledrive % (256 * 1024), 0);
});

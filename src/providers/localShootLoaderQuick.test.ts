import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadLocalFileListShoot, rehydrateLocalFramesFromStore } from './localShootLoader';
import type { BrowserCatalogueStore } from './browserCatalogueStore';
import type { BrowserPreviewProvider } from './browserPreviewProvider';
import { hashOriginalHead, IMPORT_HEAD_BYTES } from '../core/pendingFingerprint';
import { EXIF_HEAD_BYTES } from './rangeBlob';
import { hashOriginalBytes } from '../core/originalFileIdentity';

const file = (index: number, byte = index) =>
  new File([new Uint8Array(2 * 1024 * 1024 + index).fill(byte)], `DSC_${index}.JPG`, { lastModified: 1_700_000_000_000 + index });

function deps(stored = new Map<string, Blob>()) {
  const blobs = new Map<string, Blob>();
  const preview = {
    registerBlob(key: string, blob: Blob) { blobs.set(key, blob); },
    hasBlob(key: string) { return blobs.has(key); },
    async cacheOfflinePreviews() { return true; },
  } as unknown as BrowserPreviewProvider;
  const store = {
    async saveLocalFileBlob(key: string, blob: Blob) { stored.set(key, blob); return true; },
    async loadLocalFileBlob(key: string) { return stored.get(key); },
  } as unknown as BrowserCatalogueStore;
  return { preview, store, blobs, stored };
}

test('Quick add returns pending photos with what was added, and no whole fingerprint yet', async () => {
  const d = deps();
  const picked = [file(1), file(2)];
  const result = await loadLocalFileListShoot(picked, d.preview, d.store, undefined, { quickImport: true });
  assert.equal(result.frames.length, 2);
  for (const frame of result.frames) {
    const original = picked.find((f) => f.name === frame.filename)!;
    assert.equal(frame.fingerprintPending, true);
    assert.equal(frame.originalSha256, undefined);
    assert.deepEqual(frame.importIdentity, { size: original.size, lastModified: original.lastModified, headSha256: await hashOriginalHead(original) });
  }
  assert.equal(d.stored.size, 2, 'still stored for reopening');
});

test('with Quick add off, import fingerprints every original whole, exactly as before', async () => {
  const d = deps();
  const picked = [file(3)];
  const result = await loadLocalFileListShoot(picked, d.preview, d.store);
  assert.equal(result.frames[0].originalSha256, await hashOriginalBytes(picked[0]));
  assert.equal(result.frames[0].fingerprintPending, undefined);
  assert.equal(result.frames[0].importIdentity, undefined);
});

test('reopening restores a pending photo only when the stored copy still has its size and first bytes', async () => {
  const d = deps();
  const picked = [file(4), file(5)];
  const { frames } = await loadLocalFileListShoot(picked, d.preview, d.store, undefined, { quickImport: true });
  const fresh = deps(new Map(d.stored));
  // The second photo's stored copy is replaced by different bytes of the same size.
  const second = frames.find((frame) => frame.filename === 'DSC_5.JPG')!;
  fresh.stored.set(second.stableKey, file(5, 99));
  const allFound = await rehydrateLocalFramesFromStore(frames, fresh.preview, fresh.store);
  assert.equal(allFound, false);
  assert.equal(fresh.blobs.has(frames.find((frame) => frame.filename === 'DSC_4.JPG')!.stableKey), true);
  assert.equal(fresh.blobs.has(second.stableKey), false, 'a changed copy is never attached');
});

test('Quick add fingerprints the same first bytes the check compares: the EXIF head covers them', () => {
  assert.ok(EXIF_HEAD_BYTES >= IMPORT_HEAD_BYTES);
});

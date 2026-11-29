import { hashOriginalBytes } from '../core/originalFileIdentity';
import { hashOriginalHead, type PendingObservation } from '../core/pendingFingerprint';
import type { BrowserPreviewProvider } from './browserPreviewProvider';
import { linkedRangeOpener, linkedReader } from './linkedOriginals';
import { nativeFingerprint } from './nativeImportIo';
import { openLinkedRange } from './rangeBlob';

/**
 * Quick add's background check, on this device: read a pending photo's whole original once and report what it saw
 * (size and time before and after, first bytes, whole fingerprint). The decision is `judgePendingOriginal` (core).
 * Desktop: the app reads the file from its path itself (one whole-file read at a time across the app). Browser: the file
 * the person chose, held in memory or restored from this device's storage. Null when this photo has nothing to read here.
 */
export async function observePendingOriginal(provider: BrowserPreviewProvider, stableKey: string, signal?: AbortSignal): Promise<PendingObservation | null> {
  const source = provider.pendingOriginalSource(stableKey);
  if (!source) return null;
  if ('blob' in source) {
    const { blob } = source;
    const time = typeof File !== 'undefined' && blob instanceof File ? blob.lastModified : undefined;
    const size = blob.size;
    const headSha256 = await hashOriginalHead(blob, signal);
    const sha256 = await hashOriginalBytes(blob, signal);
    return { size, lastModified: time, headSha256, sha256, sizeAfter: blob.size, lastModifiedAfter: time };
  }
  const fs = await import('@tauri-apps/plugin-fs');
  const before = await fs.stat(source.path);
  const range = await openLinkedRange(source.path, before.size);
  try {
    const headSha256 = await hashOriginalHead(range.blob, signal);
    const sha256 = await nativeFingerprint(source.path, before.size) ?? await hashOriginalBytes(range.blob, signal);
    const after = await fs.stat(source.path);
    return {
      size: before.size, lastModified: before.mtime?.getTime(), headSha256, sha256,
      sizeAfter: after.size, lastModifiedAfter: after.mtime?.getTime(),
    };
  } finally {
    await range.close().catch(() => undefined);
  }
}

/** A desktop Quick add photo was proven: from now on its readers check the whole fingerprint, as for any other photo. */
export function confirmPendingOriginal(provider: BrowserPreviewProvider, stableKey: string, filename: string, sha256: string,
  identity: { size: number; lastModified: number }): void {
  const source = provider.pendingOriginalSource(stableKey);
  if (!source || !('path' in source)) return;
  provider.confirmLinkedFingerprint(stableKey, sha256, {
    read: linkedReader(source.path, filename, identity.lastModified, identity.size, sha256),
    openRange: linkedRangeOpener(source.path, identity.size, sha256),
  });
}

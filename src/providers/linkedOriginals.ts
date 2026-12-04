import { openLinkedRange, type RangeBlob } from './rangeBlob';
import { hashOriginalBytes, isSameOriginalBytes } from '../core/originalFileIdentity';
import { sha256Plain } from '../core/sha256';
import { originalSourceKey } from '../core/originalSourceKey';
import { PHOTO_EXTENSIONS } from '../core/rawFormats';
import { isDesktopApp } from './desktopShell';
import { discoverPhotoPaths } from './nativeFolderDiscovery';
import { nativeFingerprint, nativePhotoStats } from './nativeImportIo';
import { hashOriginalHead, IMPORT_HEAD_BYTES } from '../core/pendingFingerprint';
import type { ImportIdentity } from '../core/types';

/**
 * A photo InFlight knows about without holding it: where it is, and how to read it when it is needed.
 * On the desktop app photos stay where they are on the disk and are read from there on demand, instead of
 * being copied into the app's own storage. In a browser a picked file has no path, so it is wrapped as it is.
 */
export interface PickedPhoto {
  name: string;
  size: number;
  lastModified: number;
  /** Where the original lives on the disk (desktop app only). Never written to. */
  path?: string;
  /**
   * True when the photo can be reached again where it is (for example it comes from a connected network drive), so a phone
   * app does not need to keep its own copy. Photos from the system picker are not reconnectable and are copied.
   */
  reconnectable?: boolean;
  read(): Promise<File>;
}

export const pickedFromFile = (file: File): PickedPhoto => ({
  name: file.name, size: file.size, lastModified: file.lastModified, read: async () => file,
});

/** The same key the app has always used for a photo, so projects made before this change still match. */
export const pickedKey = (photo: Pick<PickedPhoto, 'name' | 'size' | 'lastModified' | 'path'>) =>
  originalSourceKey(photo);

const extensions = PHOTO_EXTENSIONS.map((entry) => entry.replace(/^\./, ''));
const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
/** The last part of a folder path, Windows or POSIX, so a project made from a folder can take its name. */
export const folderNameOf = (path: string) => baseName(path.trim());

/** A photo that lives at this path, read from the disk each time it is needed. */
export async function linkedPhoto(path: string, known?: { size: number; modifiedMs: number }): Promise<PickedPhoto> {
  const fs = await import('@tauri-apps/plugin-fs');
  const info = known ? { size: known.size, mtime: known.modifiedMs ? new Date(known.modifiedMs) : null } : await fs.stat(path);
  const name = baseName(path);
  const lastModified = info.mtime ? info.mtime.getTime() : 0;
  return {
    name, size: info.size, lastModified, path,
    async read() { return new File([await fs.readFile(path)], name, { lastModified }); },
  };
}

/**
 * Is the file now at a linked path still the photo that was imported? Size must match when it is known.
 * The modified time is deliberately NOT compared with the import time: Reconnect accepts a file whose name and size
 * match but whose modified time changed (copied, re-downloaded, restored from backup), and FAT/exFAT cards and NAS
 * shares round times by up to two seconds. Rejecting those would make reconnected photos refuse to open.
 */
export function linkedSourceMatches(expectedSize: number | undefined, actualSize: number): boolean {
  if (!Number.isSafeInteger(actualSize) || actualSize < 0) return false;
  if (expectedSize === undefined) return true;
  return Number.isSafeInteger(expectedSize) && expectedSize > 0 && expectedSize === actualSize;
}

/** SHA-256 of bytes in memory, with the system SHA-256 when there is one. */
async function digestHex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return sha256Plain(bytes);
  // Bytes read from a file are never in a SharedArrayBuffer; the cast only narrows the declared type for digest().
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** Compare the bytes actually read, not the file's mutable name/size/time metadata. */
/** Uses the system SHA-256 when there is one: the JavaScript version froze the screen for about a second per RAW read. */
export async function linkedBytesMatchImportedOriginal(bytes: Uint8Array, expectedOriginalSha256: string): Promise<boolean> {
  return isSameOriginalBytes(expectedOriginalSha256, await digestHex(bytes));
}

/**
 * Quick add: a whole read of a photo whose fingerprint is still being checked hands its fingerprint to the background
 * check, so a photo opened early is read once, not twice. The check still decides; this only offers what was read.
 */
type PendingDigestListener = (stableKey: string, identity: ImportIdentity, sha256: string) => void;
const pendingDigestListeners = new Set<PendingDigestListener>();
export function onPendingDigest(listener: PendingDigestListener): () => void {
  pendingDigestListeners.add(listener);
  return () => { pendingDigestListeners.delete(listener); };
}
function offerPendingDigest(stableKey: string, identity: ImportIdentity, sha256: string): void {
  for (const listener of [...pendingDigestListeners]) { try { listener(stableKey, identity, sha256); } catch { /* one listener must not stop the rest */ } }
}

/** The file at a pending photo's path still has the size and modified time it had when added. */
const pendingStatMatches = (identity: ImportIdentity, info: { size: number; mtime: Date | null }) =>
  info.size === identity.size && !(identity.lastModified && info.mtime && info.mtime.getTime() !== identity.lastModified);

/**
 * Reader for a Quick add photo whose whole fingerprint is not known yet. It refuses a file whose size, modified time or
 * first bytes differ from what was added, and offers the whole fingerprint of what it read to the background check.
 */
export function pendingLinkedReader(stableKey: string, path: string, name: string, identity: ImportIdentity): () => Promise<File> {
  return async () => {
    const fs = await import('@tauri-apps/plugin-fs');
    const before = await fs.stat(path);
    if (!pendingStatMatches(identity, before)) {
      throw new Error('Linked original differs from the imported photo. Reconnect the original before editing.');
    }
    const bytes = await fs.readFile(path);
    const after = await fs.stat(path);
    if (before.size !== after.size || bytes.byteLength !== after.size || !pendingStatMatches(identity, after)) {
      throw new Error('Linked original changed during reading. Retry or reconnect the original.');
    }
    if (!isSameOriginalBytes(identity.headSha256, await digestHex(bytes.subarray(0, Math.min(bytes.byteLength, IMPORT_HEAD_BYTES))))) {
      throw new Error('Linked original bytes do not match the imported photo. Reconnect the genuine original.');
    }
    offerPendingDigest(stableKey, identity, await digestHex(bytes));
    return new File([bytes], name, { lastModified: identity.lastModified });
  };
}

/**
 * Ranged reader for a Quick add photo whose whole fingerprint is not known yet: the same as linkedRangeOpener, except
 * that verify() checks the size, time and first bytes against what was added and offers the whole fingerprint it read.
 */
export function pendingLinkedRangeOpener(stableKey: string, path: string, identity: ImportIdentity): (options?: { headBytes?: number }) => Promise<LinkedRange> {
  return async (options) => {
    const fs = await import('@tauri-apps/plugin-fs');
    const before = await fs.stat(path);
    if (!pendingStatMatches(identity, before)) {
      throw new Error('Linked original differs from the imported photo. Reconnect the original before editing.');
    }
    const range = await openLinkedRange(path, before.size, '', options?.headBytes);
    const unchanged = async () => { try { return pendingStatMatches(identity, await fs.stat(path)); } catch { return false; } };
    const headMatches = async () => isSameOriginalBytes(identity.headSha256, await hashOriginalHead(range.blob));
    return {
      blob: range.blob,
      close: range.close,
      unchanged,
      verifyNatively: async () => {
        try {
          if (!await unchanged() || !await headMatches()) return false;
          const actual = await nativeFingerprint(path, before.size);
          if (!actual) return null;
          if (!await unchanged()) return false;
          offerPendingDigest(stableKey, identity, actual);
          return true;
        } catch { return false; }
      },
      verify: async () => {
        try {
          if (!await unchanged() || !await headMatches()) return false;
          const actual = await nativeFingerprint(path, before.size) ?? await hashOriginalBytes(range.blob);
          if (!await unchanged()) return false;
          offerPendingDigest(stableKey, identity, actual);
          return true;
        } catch { return false; }
      },
    };
  };
}

/** Reader for a photo already in a project, given its saved path and the name, size and time it had when added. */
export function linkedReader(path: string, name: string, lastModified: number, expectedSize: number | undefined, expectedOriginalSha256: string): () => Promise<File> {
  return async () => {
    const fs = await import('@tauri-apps/plugin-fs');
    // A path can be reused by a different photo after a card is reimported.
    const before = await fs.stat(path);
    if (!linkedSourceMatches(expectedSize, before.size)) {
      throw new Error('Linked original differs from the imported photo. Reconnect the original before editing.');
    }
    const bytes = await fs.readFile(path);
    // A file can change while it is being read. Do not silently return changed bytes.
    const after = await fs.stat(path);
    if (before.size !== after.size || bytes.byteLength !== after.size ||
        (before.mtime && after.mtime && before.mtime.getTime() !== after.mtime.getTime())) {
      throw new Error('Linked original changed during reading. Retry or reconnect the original.');
    }
    // Rechecking the bytes at use time closes the gap after import/reconnect:
    // size and mtime can be identical for a substituted original.
    if (!await linkedBytesMatchImportedOriginal(bytes, expectedOriginalSha256)) {
      throw new Error('Linked original bytes do not match the imported SHA-256. Reconnect the genuine original.');
    }
    return new File([bytes], name, { lastModified });
  };
}

export interface LinkedRange {
  blob: RangeBlob;
  /** True when the file still has the size and modified time it had when opened (it did not change while being read). */
  verify(): Promise<boolean>;
  /**
   * The same check with the app's own fingerprint only (one native read at the drive's speed): null when the app cannot
   * fingerprint here, so a caller that only wants the cheap route can read the file the usual way instead.
   */
  verifyNatively?(): Promise<boolean | null>;
  /** True while the file keeps the size and modified time it had when opened (a stat, no read). */
  unchanged?(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Ranged reader for a linked original: only the bytes asked for are read (a RAW's embedded preview is a few MB of a
 * 30-60 MB file, which matters on external drives and network shares). Same identity rule as linkedReader.
 */
/** headBytes: how much of the start one read brings in (a thumbnail needs only the first 256 KB; see rangeBlob.ts). */
export function linkedRangeOpener(path: string, expectedSize: number | undefined, expectedOriginalSha256: string): (options?: { headBytes?: number }) => Promise<LinkedRange> {
  return async (options) => {
    const fs = await import('@tauri-apps/plugin-fs');
    const before = await fs.stat(path);
    if (!linkedSourceMatches(expectedSize, before.size)) {
      throw new Error('Linked original differs from the imported photo. Reconnect the original before editing.');
    }
    const range = await openLinkedRange(path, before.size, '', options?.headBytes);
    const unchanged = (after: { size: number; mtime: Date | null }) => after.size === before.size &&
      !(before.mtime && after.mtime && before.mtime.getTime() !== after.mtime.getTime());
    return {
      blob: range.blob,
      close: range.close,
      unchanged: async () => { try { return unchanged(await fs.stat(path)); } catch { return false; } },
      verifyNatively: async () => {
        try {
          if (!unchanged(await fs.stat(path))) return false;
          const actual = await nativeFingerprint(path, before.size);
          if (!actual) return null;
          return isSameOriginalBytes(expectedOriginalSha256, actual) && unchanged(await fs.stat(path));
        } catch { return false; }
      },
      verify: async () => {
        const after = await fs.stat(path);
        if (after.size !== before.size ||
            (before.mtime && after.mtime && before.mtime.getTime() !== after.mtime.getTime())) return false;
        try {
          // The preview has not been displayed yet. Authenticate the entire ranged
          // original before returning it, not just its JPEG header or file metadata.
          // Read by the app itself when it can (one call, at the drive's speed), not a MiB at a time across the bridge.
          const actual = await nativeFingerprint(path, before.size) ?? await hashOriginalBytes(range.blob);
          const final = await fs.stat(path);
          return isSameOriginalBytes(expectedOriginalSha256, actual) &&
            final.size === before.size &&
            !(before.mtime && final.mtime && before.mtime.getTime() !== final.mtime.getTime());
        } catch { return false; }
      },
    };
  };
}

/** Ask the desktop app to choose photos. They are linked, not copied. */
export async function pickPhotosNatively(onUnreadable?: (name: string) => void, progress: {
  /** Called once photos are chosen, before each one's size and time is read, so progress can show at once. */
  onChosen?: (count: number) => void;
  onProgress?: (done: number, total: number) => void;
} = {}): Promise<PickedPhoto[] | 'cancelled'> {
  if (!isDesktopApp()) return 'cancelled';
  const { open } = await import('@tauri-apps/plugin-dialog');
  const chosen = await open({ multiple: true, directory: false, title: 'Choose photos', filters: [{ name: 'Photos', extensions }] });
  const paths = Array.isArray(chosen) ? chosen : typeof chosen === 'string' ? [chosen] : [];
  if (!paths.length) return 'cancelled';
  progress.onChosen?.(paths.length);
  if (!onUnreadable) return Promise.all(paths.map((path) => linkedPhoto(path)));
  const photos: PickedPhoto[] = [];
  // An unavailable file (e.g. a card was removed) must not discard the other explicitly selected originals.
  for (let index = 0; index < paths.length; index += 8) {
    const batch = paths.slice(index, index + 8);
    const results = await Promise.allSettled(batch.map((path) => linkedPhoto(path)));
    results.forEach((result, i) => {
      if (result.status === 'fulfilled') photos.push(result.value);
      else onUnreadable(baseName(batch[i]));
    });
    progress.onProgress?.(Math.min(index + 8, paths.length), paths.length);
  }
  return photos;
}

/** Choose a folder and link photographs throughout its nested shoot folders.
 * Metadata reads are bounded; original bytes are still read only when needed.
 */
export async function pickFolderNatively(options: {
  /** Called once a folder is chosen, before the (possibly long) look through it, so progress can show at once. */
  onChosen?: (folder: string) => void;
  /** Photos found so far and how many have been looked at; total is known once the folder has been listed. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
} = {}): Promise<PickedPhoto[] | 'cancelled'> {
  if (!isDesktopApp()) return 'cancelled';
  const { open } = await import('@tauri-apps/plugin-dialog');
  const fs = await import('@tauri-apps/plugin-fs');
  const chosen = await open({ directory: true, multiple: false, recursive: true, title: 'Choose a folder of photos' });
  if (typeof chosen !== 'string') return 'cancelled';
  options.onChosen?.(chosen);
  const discovery = await discoverPhotoPaths(chosen, fs.readDir, new Set(extensions));
  if (options.signal?.aborted) return 'cancelled';
  if (discovery.truncated || discovery.skippedFolders) {
    // Never silently import only part of a shoot when the scan was incomplete.
    throw new Error(discovery.truncated
      ? 'This folder contains more photos than InFlight can safely scan at once. Choose a smaller shoot folder.'
      : 'Some folders could not be read. Check drive permissions and try again.');
  }
  // The app answers every photo's size and time in one call; one stat per photo took over two minutes for 2,000 RAWs.
  const known = await nativePhotoStats(discovery.paths);
  if (options.signal?.aborted) return 'cancelled';
  if (known && known.every(Boolean)) {
    const photos = await Promise.all(discovery.paths.map((path, index) => linkedPhoto(path, known[index]!)));
    options.onProgress?.(photos.length, discovery.paths.length);
    return photos;
  }
  // Limit concurrent filesystem metadata requests for large camera cards/NAS volumes.
  const photos: PickedPhoto[] = [];
  for (let index = 0; index < discovery.paths.length; index += 8) {
    if (options.signal?.aborted) return 'cancelled';
    const batch = await Promise.all(discovery.paths.slice(index, index + 8).map((path) => linkedPhoto(path)));
    photos.push(...batch);
    options.onProgress?.(photos.length, discovery.paths.length);
  }
  return photos;
}

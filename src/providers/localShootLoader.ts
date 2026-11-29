import { isHeifFile, PHOTO_EXTENSIONS } from '../core/rawFormats';
import { nativeFingerprint, type WholeFileReadTiming } from './nativeImportIo';
import { assignBurstGroups } from '../core/cullingEngine';
import { spreadPhotoOrder } from '../core/photoProcessingOrder';
import { completeImportChunk } from '../core/progressiveImportChunk';
import { parseImageExif } from '../core/exifParser';
import type { ExifMetadata, ImportIdentity, PhotoFrame, ShootDescriptor } from '../core/types';
import { hashOriginalHead, IMPORT_HEAD_BYTES, isFingerprintPending, readImportIdentity } from '../core/pendingFingerprint';
import type { BrowserCatalogueStore } from './browserCatalogueStore';
import type { BrowserPreviewProvider } from './browserPreviewProvider';
import { linkedReader, linkedRangeOpener, pendingLinkedRangeOpener, pendingLinkedReader, pickedFromFile, pickedKey, type PickedPhoto } from './linkedOriginals';
import { checkOriginalPaths } from './originalPathStatus';
import { isDesktopApp } from './desktopShell';
import { appCopiesAvailable, copyIntoAppStorage } from './appStorageCopies';
import { headBlob, materialize, openLinkedRange, type RangeBlob } from './rangeBlob';
import { hashOriginalBytes, isSameOriginalBytes } from '../core/originalFileIdentity';
import { editStatusWithSidecar, sidecarIndex } from './editStatusSidecar';
import { recordImportSpan, startImportStep, timedImportStep } from './importTimingRecorder';

const SUPPORTED_EXTENSIONS = new Set(PHOTO_EXTENSIONS);

export function isSupportedPhotoFilename(name: string): boolean {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return false;
  return SUPPORTED_EXTENSIONS.has(lower.slice(dot));
}

export function getLocalFileKey(file: File): string {
  return `local-file://${file.name}::${file.size}::${file.lastModified}`;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export interface LocalLoadProgress {
  frames: PhotoFrame[];
  loaded: number;
  total: number;
}

function frameFor(file: PickedPhoto, stableKey: string, idx: number, exif: ExifMetadata): PhotoFrame {
  if (!exif.capturedAtMs && file.lastModified) exif.capturedAtMs = file.lastModified;
  return {
    id: `file-${idx}-${file.name}`,
    stableKey,
    filename: file.name,
    sequenceIndex: idx,
    decision: exif.rejectedByMetadata ? 'reject' : 'unreviewed',
    burstGroupId: null,
    burstIndex: 1,
    burstCount: 1,
    exif,
    isDemo: false,
    sourceKind: 'file',
    ...(file.path ? { sourcePath: file.path } : {}),
  };
}

/** The desktop app's fingerprint read, as two steps: waiting for its turn, then the read itself. */
function nativeReadTimed({ askedAt, turnAt, doneAt }: WholeFileReadTiming): void {
  recordImportSpan('fingerprint-queue', askedAt, turnAt);
  recordImportSpan('fingerprint-native', turnAt, doneAt);
}

/**
 * Desktop import of a linked original by ranged reads: the embedded preview for the offline cache, and EXIF from the
 * first 1 MiB (identical to the whole file on 120/120 real photos). Returns null when the photo cannot be used, so the
 * caller reports it as unreadable. If ranged reading is not available it falls back to reading the whole file.
 */
async function importLinkedWithoutFullRead(
  file: PickedPhoto & { path: string }, stableKey: string,
  previewProvider: BrowserPreviewProvider, uncachedPreviewKeys: string[],
  /** Quick add: fingerprint only the first bytes now; the background check fingerprints the whole file later. */
  quick = false,
): Promise<{ exif: ExifMetadata; originalSha256?: string; importIdentity?: ImportIdentity } | null> {
  // Reading the first 1 MiB doubles as a check that ranged reading works on this drive. If opening or reading fails
  // (an unusual share, an older app permission), the whole file is read instead: a photo is never dropped for it.
  let range: Awaited<ReturnType<typeof openLinkedRange>> | null = null;
  let source: Blob | RangeBlob | null = null;
  let head: Blob | null = null;
  let exif: ExifMetadata;
  let originalSha256: string | undefined;
  let importIdentity: ImportIdentity | undefined;
  // Timed on its own (and the fingerprint below), so the drive's share of an import shows in Build information.
  const headDone = startImportStep('head');
  try {
    range = await openLinkedRange(file.path, file.size);
    head = await headBlob(range.blob);
    source = range.blob;
  } catch {
    await range?.close().catch(() => undefined);
    range = null;
  }
  headDone();
  try {
    if (!source || !head) {
      let whole: File;
      try {
        whole = await timedImportStep('read', () => file.read());
      } catch {
        return null;
      }
      if (whole.size !== file.size || whole.lastModified !== file.lastModified) return null;
      source = whole;
      head = await headBlob(whole);
    }
    // Fingerprint exact bytes before exposing a linked original or cached preview.
    // RangeBlob hashes in bounded 1 MiB slices and rejects truncated reads.
    try {
      // Quick add: the first 1 MiB is already in memory for EXIF; the whole file is read by the background check, after
      // the import, so the first tiles do not wait for every RAW to be read whole.
      // The head read for EXIF covers the bytes the check compares; if it ever did not, the original's own start is read.
      if (quick) importIdentity = { size: file.size, lastModified: file.lastModified, headSha256: await hashOriginalHead(head.size >= Math.min(file.size, IMPORT_HEAD_BYTES) ? head : source) };
      // The app reads it itself when it can: one call at the drive's speed, not a seek and a read per MiB across the
      // bridge, which made a 2,000-RAW folder import at about 4 photos a minute.
      // Timed inside its turn: the wait behind other photos' reads and the app's own read are recorded apart, and only
      // when the app answered (a fallback is timed as the page's own fingerprint).
      else {
        const hashed = source;
        originalSha256 = await nativeFingerprint(file.path, file.size, nativeReadTimed)
          ?? await timedImportStep('fingerprint', () => hashOriginalBytes(hashed));
      }
    } catch {
      // A failed or short ranged read cannot establish identity; do not register the photo.
      return null;
    }
    // A HEIF's EXIF item can sit anywhere in the file, so a HEIC (a few megabytes) is read whole for it.
    const exifSource = source;
    const exifHead = head;
    exif = await timedImportStep('exif', async () => parseImageExif(isHeifFile(file.name) ? await materialize(exifSource) : exifHead, file.name));
    // A NAS file may be replaced or still copying while we hash or parse it.
    // Reject before registering any linked reader or offline preview, not afterwards.
    try {
      const { stat } = await import('@tauri-apps/plugin-fs');
      const after = await stat(file.path);
      const modified = after.mtime ? after.mtime.getTime() : 0;
      if (after.size !== file.size || (file.lastModified && modified && modified !== file.lastModified)) return null;
    } catch {
      return null;
    }
    if (importIdentity) {
      previewProvider.registerPendingLinked(stableKey, { read: pendingLinkedReader(stableKey, file.path, file.name, importIdentity), openRange: pendingLinkedRangeOpener(stableKey, file.path, importIdentity), size: file.size, lastModified: file.lastModified, path: file.path, pending: importIdentity });
    } else {
      previewProvider.registerLinked(stableKey, { read: linkedReader(file.path, file.name, file.lastModified, file.size, originalSha256!), openRange: linkedRangeOpener(file.path, file.size, originalSha256!), size: file.size, lastModified: file.lastModified, path: file.path, sha256: originalSha256 });
    }
    try {
      const previewSource = source;
      if (!await timedImportStep('previews', () => previewProvider.cacheOfflinePreviews(stableKey, file.name, previewSource))) uncachedPreviewKeys.push(stableKey);
    } catch {
      uncachedPreviewKeys.push(stableKey);
    }
    return importIdentity ? { exif, importIdentity } : { exif, originalSha256 };
  } finally {
    await range?.close().catch(() => undefined);
  }
}

export async function loadLocalFileListShoot(
  files: Array<File | PickedPhoto>,
  previewProvider: BrowserPreviewProvider,
  store: BrowserCatalogueStore,
  onProgress?: (progress: LocalLoadProgress) => void,
  /** signal: Stop. Photos already read are returned (nothing is lost); the rest are not started.
   * onFrameReady: only partial/manual import, after this original is fully registered
   * and its EXIF and previews are available. Other files may still be reading.
   */
  /** quickImport: Quick add (preview). Only the first bytes are fingerprinted now; the photo is returned pending
   * (`fingerprintPending`, `importIdentity`) and the caller checks the whole original in the background. Phone and
   * tablet app copies and other linked paths are still fingerprinted whole here. */
  options: { allowPartial?: boolean; signal?: AbortSignal; onFrameReady?: (frame: PhotoFrame) => void; quickImport?: boolean } = {},
): Promise<{ shoot: ShootDescriptor; frames: PhotoFrame[]; storedAllBlobs: boolean; unstoredKeys: string[]; uncachedPreviewKeys: string[]; failedNames: string[]; stopped: boolean }> {
  // A folder pick brings the .xmp sidecars along: they say whether a photo was edited in another app.
  const sidecars = sidecarIndex(files);
  const sortedFiles = files
    .map((f) => (f instanceof File ? pickedFromFile(f) : f))
    .filter((f) => isSupportedPhotoFilename(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  // Manual imports release a diverse spread of photos (1,21,41,61,81...)
  // without losing original indices, camera metadata, or burst chronology.
  // Watched imports stay in source order, so retries remain deterministic.
  const captureOrder = new Map(sortedFiles.map((file, index) => [file, index + 1]));
  const validFiles = options.allowPartial === false ? sortedFiles : spreadPhotoOrder(sortedFiles);

  const shootId = `local-files-${Date.now()}`;
  const rawFrames: PhotoFrame[] = [];
  const unstoredKeys: string[] = [];
  const uncachedPreviewKeys: string[] = [];
  const copiedPaths = new Map<string, string>();
  const failedNames: string[] = [];

  // Manual imports preserve the rest of a shoot if an original is inaccessible.
  // Watched imports remain atomic: the watcher retries the whole selection when
  // a transfer temporarily fails, and successful files are deduplicated later.
  const allowPartial = options.allowPartial !== false;
  const BATCH_SIZE = validFiles.some((photo) => photo.path) ? 4 : 12;
  let stopped = false;
  for (let i = 0; i < validFiles.length; i += BATCH_SIZE) {
    if (options.signal?.aborted) { stopped = true; break; }
    const chunk = validFiles.slice(i, i + BATCH_SIZE);
    const processed = await completeImportChunk(
      chunk,
      async (file, offset): Promise<PhotoFrame | null> => {
        const idx = captureOrder.get(file) ?? i + offset + 1;
        const stableKey = pickedKey(file);
        if (file.path && isDesktopApp()) {
          // Stays where it is on the disk: nothing is copied into the app, and it is read again when needed.
          // Only the embedded preview and the EXIF are read here, not the whole RAW (about 3 MB of a 29 MB NEF).
          const imported = await importLinkedWithoutFullRead(file as PickedPhoto & { path: string }, stableKey, previewProvider, uncachedPreviewKeys, options.quickImport === true);
          if (imported === null) return null;
          const editStatus = await editStatusWithSidecar(imported.exif.editStatus, file.name, file.path, sidecars);
          const exif = editStatus ? { ...imported.exif, editStatus } : imported.exif;
          return imported.importIdentity
            ? { ...frameFor(file, stableKey, idx, exif), fingerprintPending: true, importIdentity: imported.importIdentity }
            : { ...frameFor(file, stableKey, idx, exif), originalSha256: imported.originalSha256 };
        }
        // Quick add in a browser: the picked file is held as it is (and stored for reopening), so only its first bytes are
        // fingerprinted now. A phone or tablet app copy, and a linked path, are still fingerprinted whole here.
        const quick = options.quickImport === true && !file.path && (file.reconnectable === true || !appCopiesAvailable());
        let opened: File;
        let originalSha256: string | undefined;
        let importIdentity: ImportIdentity | undefined;
        try {
          opened = await timedImportStep('read', () => file.read());
          // A file that changed while being opened is not the chosen original.
          // Never show a stale/corrupt half-transfer as a successfully imported photo.
          if (opened.size !== file.size || opened.lastModified !== file.lastModified) {
            throw new Error('Photo changed while being imported.');
          }
          // A metadata key is only a lookup hint, NOT proof of byte identity.
          // Hash browser originals as they are imported so later reselects can be checked.
          if (quick) importIdentity = { size: opened.size, lastModified: opened.lastModified, headSha256: await hashOriginalHead(opened, options.signal) };
          else {
            const read = opened;
            originalSha256 = await timedImportStep('fingerprint', () => hashOriginalBytes(read, options.signal));
          }
        } catch {
          return null;
        }
        if (file.path) {
          // Stays where it is on the disk: nothing is copied into the app, and it is read again when needed.
          previewProvider.registerLinked(stableKey, { read: linkedReader(file.path, file.name, file.lastModified, file.size, originalSha256!), openRange: linkedRangeOpener(file.path, file.size, originalSha256!), size: file.size, lastModified: file.lastModified, path: file.path, sha256: originalSha256 });
          try {
            if (!await timedImportStep('previews', () => previewProvider.cacheOfflinePreviews(stableKey, file.name, opened))) uncachedPreviewKeys.push(stableKey);
          } catch {
            uncachedPreviewKeys.push(stableKey);
          }
        } else {
          // Phone and tablet apps keep their own copy of photos that cannot be reached again after a restart, so the
          // project never has to ask for them again. Photos that can be reconnected where they are are not copied.
          const copy = !file.reconnectable && appCopiesAvailable() ? await timedImportStep('app-copy', () => copyIntoAppStorage(stableKey, opened, file.name)) : null;
          if (copy) {
            copiedPaths.set(stableKey, copy);
            previewProvider.registerLinked(stableKey, { read: linkedReader(copy, file.name, file.lastModified, file.size, originalSha256!), openRange: linkedRangeOpener(copy, file.size, originalSha256!), size: file.size, lastModified: file.lastModified });
            try {
              if (!await timedImportStep('previews', () => previewProvider.cacheOfflinePreviews(stableKey, file.name, opened))) uncachedPreviewKeys.push(stableKey);
            } catch {
              uncachedPreviewKeys.push(stableKey);
            }
          } else {
          previewProvider.registerBlob(stableKey, opened);
          const saved = await timedImportStep('idb-copy', () => store.saveLocalFileBlob(stableKey, opened));
          if (!saved) {
            unstoredKeys.push(stableKey);
            try {
              if (!await timedImportStep('previews', () => previewProvider.cacheOfflinePreviews(stableKey, file.name, opened))) uncachedPreviewKeys.push(stableKey);
            } catch {
              uncachedPreviewKeys.push(stableKey);
            }
          }
          }
        }

        const exif = await timedImportStep('exif', () => parseImageExif(opened, file.name));
        const editStatus = await editStatusWithSidecar(exif.editStatus, file.name, file.path, sidecars);
        if (editStatus) exif.editStatus = editStatus;
        const copiedTo = copiedPaths.get(stableKey);
        const frame = frameFor(copiedTo ? { ...file, path: copiedTo } : file, stableKey, idx, exif);
        if (importIdentity) return { ...frame, fingerprintPending: true, importIdentity };
        return originalSha256 ? { ...frame, originalSha256 } : frame;
      },
      // A slow 29 MB NEF must not delay ready neighbours in its 4-file
      // import lane. Watched batches are deliberately all-or-nothing.
      allowPartial ? (frame) => {
        if (!options.signal?.aborted) options.onFrameReady?.(frame);
      } : undefined,
    );

    for (let index = 0; index < processed.length; index += 1) {
      if (processed[index] === null) failedNames.push(chunk[index].name);
      else rawFrames.push(processed[index]!);
    }
    onProgress?.({
      frames: assignBurstGroups([...rawFrames].sort((a, b) => a.sequenceIndex - b.sequenceIndex)),
      loaded: rawFrames.length,
      total: validFiles.length,
    });

    // Yield to browser paint loop for smooth progressive grid updates
    await new Promise((r) => setTimeout(r, 0));
  }

  if (failedNames.length && !allowPartial) {
    throw new Error('Some watched photos could not be read. The watcher will retry.');
  }
  const grouped = assignBurstGroups([...rawFrames].sort((a, b) => a.sequenceIndex - b.sequenceIndex));
  const now = Date.now();
  const shoot: ShootDescriptor = {
    id: shootId,
    title:
      validFiles.length === 1
        ? validFiles[0].name
        : `Local Import (${validFiles.length} files)`,
    sourceKind: 'local-files',
    totalFrames: grouped.length,
    needsFileReselect: unstoredKeys.length > 0,
    createdAt: now,
    lastUpdatedAt: now,
  };

  return { shoot, frames: grouped, storedAllBlobs: unstoredKeys.length === 0, unstoredKeys, uncachedPreviewKeys, failedNames, stopped };
}

export async function readFilesFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle
): Promise<{ name: string; file: File; relativePath: string; sidecars?: ReturnType<typeof sidecarIndex> }[]> {
  const entries: { name: string; file: File; relativePath: string; sidecars?: ReturnType<typeof sidecarIndex> }[] = [];
  const xmp: File[] = [];

  // Single-level folder scan (safe and predictable for a shoot folder)
  for await (const [, handle] of (
    dirHandle as FileSystemDirectoryHandle & {
      entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
    }
  ).entries()) {
    if (handle.kind === 'file' && isSupportedPhotoFilename(handle.name)) {
      const fileHandle = handle as FileSystemFileHandle;
      const file = await fileHandle.getFile();
      entries.push({
        name: file.name,
        file,
        relativePath: `${dirHandle.name}/${file.name}`,
      });
    } else if (handle.kind === 'file' && handle.name.toLowerCase().endsWith('.xmp')) {
      // Read only for whether a photo was edited in another app (src/core/editStatus.ts).
      xmp.push(await (handle as FileSystemFileHandle).getFile());
    }
  }

  const sidecars = xmp.length ? sidecarIndex(xmp) : undefined;
  entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return sidecars ? entries.map((entry) => ({ ...entry, sidecars })) : entries;
}

export async function loadDirectoryHandleShoot(
  dirHandle: FileSystemDirectoryHandle,
  previewProvider: BrowserPreviewProvider,
  store: BrowserCatalogueStore,
  onProgress?: (progress: LocalLoadProgress) => void,
  options?: {
    /** Catalogue project that owns this folder permission. */
    handleKey?: string;
    /** Reuse an already enumerated folder so the picker path is only walked once. */
    entries?: Awaited<ReturnType<typeof readFilesFromDirectoryHandle>>;
  }
): Promise<{ shoot: ShootDescriptor; frames: PhotoFrame[] }> {
  const entries = options?.entries ?? await readFilesFromDirectoryHandle(dirHandle);
  const shootId = `local-folder-${dirHandle.name}`;
  await store.saveDirectoryHandle(options?.handleKey ?? shootId, dirHandle);

  const rawFrames: PhotoFrame[] = [];
  const BATCH_SIZE = 16;

  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const chunk = entries.slice(i, i + BATCH_SIZE);
    const processed = await Promise.all(
      chunk.map(async (entry, offset) => {
        const idx = i + offset + 1;
        const stableKey = `folder://${entry.relativePath}`;
        // Folder permissions can expire between sessions. Record the exact original bytes
        // before exposing a preview so a later reselect cannot attach a different file.
        const originalSha256 = await hashOriginalBytes(entry.file);
        previewProvider.registerBlob(stableKey, entry.file);

        const exif = await parseImageExif(entry.file, entry.name);
        const editStatus = await editStatusWithSidecar(exif.editStatus, entry.name, undefined, entry.sidecars);
        if (editStatus) exif.editStatus = editStatus;
        if (!exif.capturedAtMs && entry.file.lastModified) {
          exif.capturedAtMs = entry.file.lastModified;
        }

        const frame: PhotoFrame = {
          id: `dir-${idx}-${entry.name}`,
          stableKey,
          filename: entry.name,
          sequenceIndex: idx,
          decision: exif.rejectedByMetadata ? 'reject' : 'unreviewed',
          burstGroupId: null,
          burstIndex: 1,
          burstCount: 1,
          exif,
          isDemo: false,
          sourceKind: 'directory-handle',
          originalSha256,
        };
        return frame;
      })
    );

    rawFrames.push(...processed);
    onProgress?.({
      frames: assignBurstGroups(rawFrames),
      loaded: rawFrames.length,
      total: entries.length,
    });

    await new Promise((r) => setTimeout(r, 0));
  }

  const grouped = assignBurstGroups(rawFrames);
  const now = Date.now();
  const shoot: ShootDescriptor = {
    id: shootId,
    title: dirHandle.name,
    folderName: dirHandle.name,
    sourceKind: 'local-folder',
    totalFrames: grouped.length,
    needsFolderRegrant: false,
    createdAt: now,
    lastUpdatedAt: now,
  };

  return { shoot, frames: grouped };
}

/** The size and modified time a photo had when it was added are part of its key: local-file://name::size::time. */
const keyParts = (key: string) => key.split('::');
const sizeOf = (key: string) => Number(keyParts(key).at(-2)) || 0;
const lastModifiedOf = (key: string) => Number(keyParts(key).at(-1)) || 0;

/**
 * Which linked photos can be given a reader when a project opens: a saved fingerprint, and a file at the saved path with
 * the size it had when added. Metadata only, a few at a time, never the photo's bytes (each reader checks those on use).
 */
export async function linkablePaths(
  frames: readonly PhotoFrame[],
  stat: (path: string) => Promise<{ size: number }>,
  concurrency = 8,
): Promise<Set<string>> {
  // A Quick add photo still being checked has no fingerprint yet: what was added (size, time, first bytes) stands in, and
  // its readers check that. One the check found changed is not linked again.
  const pending = frames.filter((frame) => frame.sourcePath && (typeof frame.originalSha256 === 'string' ||
    (isFingerprintPending(frame) && !frame.originalMismatch && readImportIdentity(frame.importIdentity))));
  const ok = new Set<string>();
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
    while (cursor < pending.length) {
      const frame = pending[cursor++];
      try {
        const { size } = await stat(frame.sourcePath!);
        const expected = sizeOf(frame.stableKey);
        if (size > 0 && (!expected || size === expected)) ok.add(frame.stableKey);
      } catch { /* Missing drive or denied access: edits are kept, the original shows as offline. */ }
    }
  }));
  return ok;
}

export async function rehydrateLocalFramesFromStore(
  frames: PhotoFrame[],
  previewProvider: BrowserPreviewProvider,
  store: BrowserCatalogueStore,
  /** checkPaths false: skip the on-disk check here so the project can open at once; run linkedOriginalsAvailable after. */
  options: { checkPaths?: boolean } = {},
): Promise<boolean> {
  // A saved path is only a location hint. Every linked reader checks the bytes it reads against the saved SHA-256 each
  // time (linkedReader, linkedRangeOpener.verify), so opening a project only checks the file is still there with the
  // same size. Hashing every original here read the whole of a 1,200-photo shoot (tens of GB) before the project could
  // open, which left large projects on "Loading" for many minutes. Legacy projects without a fingerprint stay visible
  // but still need a safe reselect.
  let allFound = true;
  const candidates = frames.filter((frame) => frame.sourcePath && !previewProvider.hasBlob(frame.stableKey));
  if (candidates.length) {
    const verified = isDesktopApp()
      ? await linkablePaths(candidates, async (path) => (await import('@tauri-apps/plugin-fs')).stat(path))
      : new Set<string>();
    for (const frame of candidates) {
      if (!verified.has(frame.stableKey)) { allFound = false; continue; }
      const identity = isFingerprintPending(frame) ? readImportIdentity(frame.importIdentity) : null;
      if (identity) {
        previewProvider.registerPendingLinked(frame.stableKey, {
          read: pendingLinkedReader(frame.stableKey, frame.sourcePath!, frame.filename, identity),
          openRange: pendingLinkedRangeOpener(frame.stableKey, frame.sourcePath!, identity),
          size: identity.size, lastModified: identity.lastModified, path: frame.sourcePath, pending: identity,
        });
        continue;
      }
      previewProvider.registerLinked(frame.stableKey, {
        read: linkedReader(frame.sourcePath!, frame.filename, lastModifiedOf(frame.stableKey), sizeOf(frame.stableKey) || undefined, frame.originalSha256!),
        openRange: linkedRangeOpener(frame.sourcePath!, sizeOf(frame.stableKey) || undefined, frame.originalSha256!),
        size: sizeOf(frame.stableKey), lastModified: lastModifiedOf(frame.stableKey),
        path: frame.sourcePath, sha256: frame.originalSha256,
      });
    }
  }
  const linkedKeys = new Set(frames.filter((frame) => frame.sourcePath).map((frame) => frame.stableKey));
  const missing = [...new Set(frames.filter((frame) => !frame.isDemo).map((frame) => frame.stableKey))]
    // A stored thumbnail or legacy cache must not be mistaken for verified original bytes.
    .filter((key) => !linkedKeys.has(key) && !previewProvider.hasBlob(key));
  for (let offset = 0; offset < missing.length; offset += 12) {
    const restored = await Promise.all(missing.slice(offset, offset + 12).map(async (key) => {
      // A stableKey is only filename/size/mtime metadata. Even IndexedDB's
      // persisted blob may be stale or replaced with different bytes.
      const candidates = frames.filter((frame) => !frame.isDemo && frame.stableKey === key);
      // Quick add: a photo whose whole fingerprint was still being checked is restored only when the stored copy has the
      // size and first bytes it had when added. It stays pending; the background check fingerprints it whole.
      if (candidates.some(isFingerprintPending)) {
        const identities = [...new Set(candidates.map((frame) => JSON.stringify(readImportIdentity(frame.importIdentity))))];
        const identity = identities.length === 1 ? readImportIdentity(candidates[0].importIdentity) : null;
        if (!identity || !candidates.every(isFingerprintPending) || candidates.some((frame) => frame.originalMismatch)) return false;
        try {
          const blob = await store.loadLocalFileBlob(key);
          if (!blob || blob.size !== identity.size || !isSameOriginalBytes(identity.headSha256, await hashOriginalHead(blob))) return false;
          previewProvider.registerBlob(key, blob);
          return true;
        } catch {
          return false;
        }
      }
      const expected = [...new Set(candidates.map((frame) => frame.originalSha256))];
      if (expected.length !== 1 || typeof expected[0] !== 'string') return false;
      try {
        const blob = await store.loadLocalFileBlob(key);
        if (!blob || !isSameOriginalBytes(expected[0], await hashOriginalBytes(blob))) return false;
        previewProvider.registerBlob(key, blob);
        return true;
      } catch {
        // Corrupt storage, quota/permission failures and truncated reads must
        // leave the project and all edit recipes intact, with original offline.
        return false;
      }
    }));
    if (restored.some((found) => !found)) allFound = false;
  }
  if (options.checkPaths !== false && !await linkedOriginalsAvailable(frames)) allFound = false;
  return allFound;
}

/**
 * A registered reader is not proof that its saved path is still accessible. Metadata-only native checks, bounded across
 * the project, without opening NEF bytes. 600 photos on a sleeping external drive can take many seconds, so callers run
 * this after the project is on screen rather than before.
 */
export async function linkedOriginalsAvailable(frames: PhotoFrame[]): Promise<boolean> {
  if (!isDesktopApp()) return true;
  const paths = frames.filter((frame) => !frame.isDemo && frame.sourcePath).map((frame) => frame.sourcePath!);
  if (!paths.length) return true;
  const { stat } = await import('@tauri-apps/plugin-fs');
  const statuses = await checkOriginalPaths(paths, stat);
  return ![...statuses.values()].some((status) => status !== 'available');
}

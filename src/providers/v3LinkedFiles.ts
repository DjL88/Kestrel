/**
 * V3 on the desktop app: photos linked by their path, so a project remembers where they are and reopens them. The system
 * dialogs choose photos or a folder (the same pickers V2 imports with, `linkedOriginals.ts`); the app's file system reads
 * them when the engine needs them. Nothing here writes, moves or copies an original. In a browser none of this runs: a
 * page is never given a file's path, so V3 on the web adds files exactly as before.
 */
import type { V3LinkedFile } from '../v3/contract';
import { nameOfPath, sameFileNow, type V3FileLocation, type V3FileStat } from '../v3/engine/locations';
import { ownerSwitchOffForPreview } from '../core/featureSwitches';
import { isDesktopApp, isMobileShell } from './desktopShell';
import { pickFolderNatively, pickPhotosNatively, type PickedPhoto } from './linkedOriginals';
import { discoverPhotoPaths } from './nativeFolderDiscovery';
import { nativePhotoStats, oneWholeFileReadAtATime } from './nativeImportIo';
import { PHOTO_EXTENSIONS } from '../core/rawFormats';

/**
 * Linking needs the desktop app on a computer (phone shells hand over copies, not paths). It is on there by default since
 * InFlight became V3 only (1 Dec 2026): the preview switch that held it back lived in V2's Settings, which the app no
 * longer has, and a project that reopens its photos without adding them again is what a V2 user already had. The
 * owner's switch 'linked-photos' (src/core/featureSwitches.ts, loaded at start by src/v3/main.tsx) turns it off; off,
 * the desktop app adds copies as a browser does.
 */
export const canLinkFiles = (desktop = isDesktopApp(), mobile = isMobileShell(), switchedOff = ownerSwitchOffForPreview('v3LinkedProjects')) =>
  desktop && !mobile && !switchedOff;

/** Where a linked photo is, as a project keeps it (a reopened or relinked one keeps its recorded location as it was). */
export const locationOf = (file: Pick<V3LinkedFile, 'path' | 'name' | 'size' | 'lastModified'>): V3FileLocation =>
  (file as { location?: V3FileLocation }).location ?? { path: file.path, name: nameOfPath(file.path), size: file.size, lastModified: file.lastModified };

/** What is at this path now, as the engine's rules compare it (size and time on disk). */
async function statNow(path: string): Promise<V3FileStat> {
  const fs = await import('@tauri-apps/plugin-fs');
  const info = await fs.stat(path);
  return { size: info.size, lastModified: info.mtime ? info.mtime.getTime() : 0 };
}

const NOT_THIS_PHOTO = 'Linked original differs from the photo that was added.';

/**
 * The original at this location, read when needed. It must still have the recorded size and time on disk (with the
 * slack cards need, `sameFileNow`) before and after the read, or it is refused. Same-size files are common (uncompressed
 * RAWs), so size alone is not enough. Name, size and time are what is checked: the bytes themselves are not hashed. The
 * recorded time is kept on the File, so its kept decisions come back.
 */
export function linkedFile(location: V3FileLocation): V3LinkedFile & { location: V3FileLocation } {
  const { path, name, size, lastModified } = location;
  return {
    path, name, size, lastModified, location,
    async read() {
      const fs = await import('@tauri-apps/plugin-fs');
      if (!sameFileNow(location, await statNow(path))) throw new Error(NOT_THIS_PHOTO);
      // One whole-file read at a time, as V2's import: several at once make a spinning disk seek between files.
      const bytes = await oneWholeFileReadAtATime(() => fs.readFile(path));
      if (bytes.byteLength !== size || !sameFileNow(location, await statNow(path))) throw new Error('Linked original changed while it was read.');
      return new File([bytes], name, { lastModified });
    },
    async openRanges() {
      if (!sameFileNow(location, await statNow(path))) throw new Error(NOT_THIS_PHOTO);
      const { openLinkedRange } = await import('./rangeBlob');
      const range = await openLinkedRange(path, size);
      return {
        blob: range.blob,
        async done() {
          await range.close();
          if (!sameFileNow(location, await statNow(path))) throw new Error('Linked original changed while it was read.');
        },
      };
    },
    async developFullNative(signal) {
      signal?.throwIfAborted();
      if (!sameFileNow(location, await statNow(path))) throw new Error(NOT_THIS_PHOTO);
      const [{ openLinkedRange }, { developRawRgb16At }] = await Promise.all([import('./rangeBlob'), import('./rawDevelop')]);
      signal?.throwIfAborted();
      const range = await openLinkedRange(path, size);
      let picture: ArrayBuffer;
      try {
        picture = await developRawRgb16At(path, size, range.blob as unknown as Blob, signal);
      } finally {
        await range.close();
      }
      if (!sameFileNow(location, await statNow(path))) throw new Error('Linked original changed while it was read.');
      return picture;
    },
    async developRecoveryNative(ev, signal) {
      signal?.throwIfAborted();
      // The same as developFullNative, with the highlights brought back (src/core/highlightRecovery.ts).
      if (!sameFileNow(location, await statNow(path))) throw new Error(NOT_THIS_PHOTO);
      const [{ openLinkedRange }, { developRawRgb16RecoveryAt }] = await Promise.all([import('./rangeBlob'), import('./rawDevelop')]);
      signal?.throwIfAborted();
      const range = await openLinkedRange(path, size);
      let picture: ArrayBuffer;
      try {
        picture = await developRawRgb16RecoveryAt(path, size, range.blob as unknown as Blob, ev, signal);
      } finally {
        await range.close();
      }
      if (!sameFileNow(location, await statNow(path))) throw new Error('Linked original changed while it was read.');
      return picture;
    },
    async head(bytes) {
      if (!sameFileNow(location, await statNow(path))) throw new Error(NOT_THIS_PHOTO);
      const { openLinkedRange } = await import('./rangeBlob');
      const range = await openLinkedRange(path, size, '', Math.min(size, bytes));
      try {
        return new Uint8Array(await range.blob.slice(0, Math.min(size, bytes)).arrayBuffer());
      } finally {
        await range.close();
      }
    },
  };
}

const fromPicked = (photo: PickedPhoto): V3LinkedFile | null =>
  photo.path ? linkedFile({ path: photo.path, name: nameOfPath(photo.path), size: photo.size, lastModified: photo.lastModified }) : null;

/** The system dialog for photos, or for a folder (looked through, nested folders too). Linked, never copied. */
export async function pickLinkedFiles(kind: 'files' | 'folder', progress: {
  /** The dialog closed with a choice; the (possibly long) listing starts now. */
  onChosen?: () => void;
  /** Photos looked at so far and the whole, once the whole is known. */
  onProgress?: (done: number, total: number) => void;
} = {}): Promise<{ files: V3LinkedFile[]; unreadable: string[] } | 'cancelled'> {
  const unreadable: string[] = [];
  const picked = kind === 'files'
    ? await pickPhotosNatively((name) => unreadable.push(name), { onChosen: () => progress.onChosen?.(), onProgress: progress.onProgress })
    : await pickFolderNatively({ onChosen: () => progress.onChosen?.(), onProgress: progress.onProgress });
  if (picked === 'cancelled') return picked;
  return { files: picked.map(fromPicked).filter((file): file is V3LinkedFile => file !== null), unreadable };
}

/** What is at each path now (size and time), or null where nothing readable is. */
export async function statPaths(paths: readonly string[]): Promise<(V3FileStat | null)[]> {
  const native = await nativePhotoStats(paths);
  if (native) return native.map((stat) => (stat ? { size: stat.size, lastModified: stat.modifiedMs } : null));
  const fs = await import('@tauri-apps/plugin-fs');
  const out: (V3FileStat | null)[] = [];
  for (const path of paths) {
    try {
      const info = await fs.stat(path);
      out.push(info.isFile ? { size: info.size, lastModified: info.mtime ? info.mtime.getTime() : 0 } : null);
    } catch {
      out.push(null);
    }
  }
  return out;
}

const extensions = new Set(PHOTO_EXTENSIONS.map((entry) => entry.replace(/^\./, '').toLowerCase()));

/**
 * Relink: the person chooses a folder; the photos in it (nested folders too) whose names are wanted are listed with
 * their size and time. Only reads names and sizes here; matching is `matchRelink` in the engine's pure rules.
 */
export async function filesForRelink(wantedNames: ReadonlySet<string>, title: string): Promise<V3FileLocation[] | 'cancelled'> {
  const [{ open }, fs] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs')]);
  const folder = await open({ directory: true, multiple: false, recursive: true, title });
  if (typeof folder !== 'string' || !folder) return 'cancelled';
  const wanted = new Set([...wantedNames].map((name) => name.toLowerCase()));
  const found = await discoverPhotoPaths(folder, fs.readDir, extensions);
  const paths = found.paths.filter((path) => wanted.has(nameOfPath(path).toLowerCase()));
  const stats = await statPaths(paths);
  return paths.flatMap((path, i) => {
    const stat = stats[i];
    return stat ? [{ path, name: nameOfPath(path), size: stat.size, lastModified: stat.lastModified }] : [];
  });
}

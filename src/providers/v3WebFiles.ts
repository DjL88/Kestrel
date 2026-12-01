/**
 * InFlight in a browser that can keep file handles (Chrome and Edge on a computer): the photos and folders the person
 * chooses, or drops in, are kept as handles in this browser (IndexedDB `inflight-v3-handles`, the same way V2 kept a
 * shoot's folder handle in `browserCatalogueStore.ts`), so a project reopens its photos without asking for the folder
 * again. The browser may ask once to allow reading them again after a restart; that is its own prompt, and InFlight says
 * so first. Handles only read: nothing is copied, moved, written or uploaded. Where handles are not offered (Firefox,
 * Safari, phones) the plain file inputs are used and reopening asks for the photos again, as before.
 */
import type { V3LinkedFile } from '../v3/contract';
import { sameFileNow, type V3FileLocation, type V3FileStat } from '../v3/engine/locations';
import { indexedDbBackend, type KeyValueBackend } from '../v3/engine/persistence';
import { newRootId, parseWebLink, rootsOf, webLink } from '../core/webFileLinks';
import { PHOTO_EXTENSIONS } from '../core/rawFormats';
import { isDesktopApp, isMobileShell } from './desktopShell';

type Permission = 'granted' | 'denied' | 'prompt';
interface PermissionHandle {
  readonly kind: 'file' | 'directory';
  readonly name: string;
  queryPermission?: (options: { mode: 'read' }) => Promise<Permission>;
  requestPermission?: (options: { mode: 'read' }) => Promise<Permission>;
}
type FileHandle = PermissionHandle & { kind: 'file'; getFile(): Promise<File> };
type DirectoryHandle = PermissionHandle & {
  kind: 'directory';
  getFileHandle(name: string): Promise<FileHandle>;
  getDirectoryHandle(name: string): Promise<DirectoryHandle>;
  values(): AsyncIterable<FileHandle | DirectoryHandle>;
};
type RootHandle = FileHandle | DirectoryHandle;

interface PickerWindow {
  showOpenFilePicker?: (options?: object) => Promise<FileHandle[]>;
  showDirectoryPicker?: (options?: object) => Promise<DirectoryHandle>;
}
const pickerWindow = () => (typeof window === 'undefined' ? {} : (window as unknown as PickerWindow));

const PHOTO_EXT = new Set([...PHOTO_EXTENSIONS, '.avif'].map((ext) => ext.toLowerCase()));
const isPhotoName = (name: string) => {
  const dot = name.lastIndexOf('.');
  return !name.startsWith('.') && dot > 0 && PHOTO_EXT.has(name.slice(dot).toLowerCase());
};

/** A folder walk stops here (links that loop); far beyond a shoot. */
const MAX_FILES = 50_000;
/** Files' sizes and times read a few at a time, so a 2,000-photo folder does not open 2,000 reads at once. */
const AT_ONCE = 8;

/** Whether this browser can keep handles at all (and so remember where a project's photos are). */
const canKeepHandles = () => typeof indexedDB !== 'undefined' && !isMobileShell();

/** Whether Add's buttons open the browser's own file and folder pickers that hand back handles (Chrome, Edge). */
export const canRememberWebFiles = () => {
  const w = pickerWindow();
  return !isDesktopApp() && canKeepHandles() && typeof w.showOpenFilePicker === 'function' && typeof w.showDirectoryPicker === 'function';
};

/** Whether a drop can hand back handles here (Chromium, the Windows desktop app's web view included). */
export const canRememberDrops = () =>
  canKeepHandles() && typeof DataTransferItem !== 'undefined'
  && typeof (DataTransferItem.prototype as { getAsFileSystemHandle?: unknown }).getAsFileSystemHandle === 'function';

let backend: KeyValueBackend | null | undefined;
const store = () => (backend === undefined ? (backend = indexedDbBackend('inflight-v3-handles', 'roots')) : backend);
/** Handles already read this session (and every handle chosen in it). */
const roots = new Map<string, RootHandle>();

/** For tests: a store of their own. */
export function setHandleStoreForTests(next: KeyValueBackend | null) { backend = next; roots.clear(); }

const isRoot = (value: unknown): value is RootHandle =>
  !!value && typeof value === 'object' && ((value as RootHandle).kind === 'file' || (value as RootHandle).kind === 'directory');

async function keepRoot(handle: RootHandle): Promise<string> {
  const id = newRootId(cryptoRandom);
  roots.set(id, handle);
  try { await store()?.put(id, handle); } catch { /* not kept: this session still reads it; reopening asks again */ }
  return id;
}

async function rootOf(id: string): Promise<RootHandle | null> {
  const known = roots.get(id);
  if (known) return known;
  try {
    const value = await store()?.get(id);
    if (!isRoot(value)) return null;
    roots.set(id, value);
    return value;
  } catch {
    return null;
  }
}

function cryptoRandom(): number {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.getRandomValues) return c.getRandomValues(new Uint8Array(1))[0] / 256;
  return Math.random();
}

/** The photo's file handle under its root, walking the folders by name. Throws when it is not there now. */
async function handleAt(link: string): Promise<FileHandle> {
  const parsed = parseWebLink(link);
  if (!parsed) throw new Error('Not a browser link.');
  const root = await rootOf(parsed.rootId);
  if (!root) throw new Error('The chosen folder is no longer kept in this browser.');
  if (root.kind === 'file') {
    if (parsed.parts.length !== 1 || parsed.parts[0] !== root.name) throw new Error('Not this photo.');
    return root;
  }
  let dir: DirectoryHandle = root;
  const inside = parsed.parts.slice(1);
  for (const name of inside.slice(0, -1)) dir = await dir.getDirectoryHandle(name);
  return dir.getFileHandle(inside[inside.length - 1]);
}

const NOT_THIS_PHOTO = 'Linked original differs from the photo that was added.';

/** The photo now, refused when its size or time on disk is not the one recorded (as the desktop's `linkedFile`). */
async function fileNow(location: V3FileLocation, cached?: FileHandle): Promise<File> {
  const file = await (cached ?? await handleAt(location.path)).getFile();
  if (!sameFileNow(location, { size: file.size, lastModified: file.lastModified })) throw new Error(NOT_THIS_PHOTO);
  return file;
}

/**
 * A photo kept by a browser handle, read only when needed. Its recorded name and time are kept on the File handed to
 * the engine, so its kept decisions (keyed by name, size and time) come back after Find moved photos too.
 */
export function webLinkedFile(location: V3FileLocation, cached?: FileHandle): V3LinkedFile & { location: V3FileLocation } {
  const { path, name, size, lastModified } = location;
  const asRecorded = (file: File) => (file.name === name && file.lastModified === lastModified ? file : new File([file], name, { type: file.type, lastModified }));
  return {
    path, name, size, lastModified, location,
    async read() { return asRecorded(await fileNow(location, cached)); },
    async head(bytes) {
      const file = await fileNow(location, cached);
      return new Uint8Array(await file.slice(0, Math.min(size, bytes)).arrayBuffer());
    },
    async openRanges() {
      const file = await fileNow(location, cached);
      return {
        blob: file,
        async done() { await fileNow(location, cached); },
      };
    },
  };
}

/** A photo found under a root, as a location and a linked file. */
async function found(rootId: string, parts: string[], handle: FileHandle): Promise<V3LinkedFile | null> {
  const link = webLink(rootId, parts);
  if (!link) return null;
  try {
    const file = await handle.getFile();
    return webLinkedFile({ path: link, name: handle.name, size: file.size, lastModified: file.lastModified }, handle);
  } catch {
    return null; // unreadable (gone meanwhile, or not allowed): left out, as a folder input leaves it out
  }
}

/** Every photo under a folder handle (nested folders too), as `[parts, handle]`. Hidden files are skipped. */
async function photosUnder(dir: DirectoryHandle, wanted?: ReadonlySet<string>): Promise<{ parts: string[]; handle: FileHandle }[]> {
  const out: { parts: string[]; handle: FileHandle }[] = [];
  const walk = async (at: DirectoryHandle, parts: string[]) => {
    for await (const entry of at.values()) {
      if (out.length >= MAX_FILES) return;
      if (entry.name.startsWith('.')) continue;
      if (entry.kind === 'directory') await walk(entry, [...parts, entry.name]);
      else if (isPhotoName(entry.name) && (!wanted || wanted.has(entry.name.toLowerCase()))) out.push({ parts: [...parts, entry.name], handle: entry });
    }
  };
  await walk(dir, [dir.name]);
  return out;
}

async function inBatches<T, R>(items: readonly T[], each: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += AT_ONCE) out.push(...await Promise.all(items.slice(i, i + AT_ONCE).map(each)));
  return out;
}

async function linkedUnder(dir: DirectoryHandle): Promise<V3LinkedFile[]> {
  const rootId = await keepRoot(dir);
  const photos = await photosUnder(dir);
  return (await inBatches(photos, ({ parts, handle }) => found(rootId, parts, handle))).filter((f): f is V3LinkedFile => f !== null);
}

async function linkedFiles(handles: readonly FileHandle[]): Promise<V3LinkedFile[]> {
  const photos = handles.filter((handle) => isPhotoName(handle.name));
  const out = await inBatches(photos, async (handle) => found(await keepRoot(handle), [handle.name], handle));
  return out.filter((f): f is V3LinkedFile => f !== null);
}

const cancelled = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

/**
 * The browser's own picker for photos, or for a folder (looked through, nested folders too). 'cancelled' when the
 * person closed it; 'unavailable' when the browser would not open it (no recent press, or blocked), so the caller can
 * use the plain file input instead. A folder that cannot be looked through after it was chosen rejects, as the desktop's
 * dialog does, so the caller says so.
 */
export async function pickWebFiles(kind: 'files' | 'folder'): Promise<V3LinkedFile[] | 'cancelled' | 'unavailable'> {
  const w = pickerWindow();
  let chosen: DirectoryHandle | FileHandle[];
  try {
    chosen = kind === 'folder'
      ? await w.showDirectoryPicker!({ id: 'inflight-photos', mode: 'read' })
      : await w.showOpenFilePicker!({ id: 'inflight-photos', multiple: true });
  } catch (error) {
    return cancelled(error) ? 'cancelled' : 'unavailable';
  }
  return Array.isArray(chosen) ? linkedFiles(chosen) : linkedUnder(chosen);
}

type DropItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<RootHandle | null> };

/**
 * Start reading a drop's handles. It must be called during the drop event (the browser empties the drop afterwards);
 * the promise can be awaited later. Null when this browser gives no handles, or any item had none (the caller then
 * uses the plain files from the same drop).
 */
export function handlesFromDrop(data: DataTransfer): Promise<V3LinkedFile[] | null> | null {
  if (!canRememberDrops()) return null;
  const items = Array.from(data.items ?? []).filter((item) => item.kind === 'file') as DropItem[];
  if (!items.length) return null;
  const pending = items.map((item) => item.getAsFileSystemHandle?.() ?? Promise.resolve(null));
  return (async () => {
    try {
      const handles = await Promise.all(pending);
      if (handles.some((handle) => !isRoot(handle))) return null;
      const out: V3LinkedFile[] = [];
      for (const handle of handles as RootHandle[]) {
        out.push(...(handle.kind === 'directory' ? await linkedUnder(handle) : await linkedFiles([handle])));
      }
      return out;
    } catch {
      return null;
    }
  })();
}

/** Whether every kept root these links need may be read now; with `ask`, the browser is asked (needs a recent press). */
export async function webAccess(links: readonly string[], ask: boolean): Promise<{ granted: number; needed: number }> {
  let granted = 0;
  let needed = 0;
  for (const id of rootsOf(links)) {
    const root = await rootOf(id);
    if (!root) continue; // not kept any more: its photos are simply not found
    let state: Permission = 'granted';
    try { state = (await root.queryPermission?.({ mode: 'read' })) ?? 'granted'; } catch { state = 'prompt'; }
    if (state !== 'granted' && ask) {
      try { state = (await root.requestPermission?.({ mode: 'read' })) ?? state; } catch { /* no recent press: asked on the card */ }
    }
    if (state === 'granted') granted += 1; else needed += 1;
  }
  return { granted, needed };
}

/** What is at each browser link now (size and time), or null where it is gone or may not be read. */
export async function statWebLinks(links: readonly string[]): Promise<(V3FileStat | null)[]> {
  return inBatches(links, async (link) => {
    try {
      const file = await (await handleAt(link)).getFile();
      return { size: file.size, lastModified: file.lastModified };
    } catch {
      return null;
    }
  });
}

/**
 * Find moved photos in a browser: the person chooses a folder; the photos in it (nested folders too) whose names are
 * wanted are listed with their size and time. Matching is the engine's `matchRelink`, as on the desktop.
 */
export async function webFilesForRelink(wantedNames: ReadonlySet<string>): Promise<V3FileLocation[] | 'cancelled'> {
  let dir: DirectoryHandle;
  try {
    dir = await pickerWindow().showDirectoryPicker!({ id: 'inflight-photos', mode: 'read' });
  } catch (error) {
    if (cancelled(error)) return 'cancelled';
    throw error;
  }
  const rootId = await keepRoot(dir);
  const wanted = new Set([...wantedNames].map((name) => name.toLowerCase()));
  const photos = await photosUnder(dir, wanted);
  const out = await inBatches(photos, async ({ parts, handle }) => {
    const link = webLink(rootId, parts);
    if (!link) return null;
    try {
      const file = await handle.getFile();
      return { path: link, name: handle.name, size: file.size, lastModified: file.lastModified };
    } catch {
      return null;
    }
  });
  return out.filter((f): f is V3FileLocation => f !== null);
}

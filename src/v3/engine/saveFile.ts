/**
 * Saving a finished file, and saying where it went (owner, 30 Nov: "I tried to export … I have no idea where it saved to").
 *
 * - Desktop app: the person chooses a folder when they press Save (`chooseSaveFolder`, the system's own dialog, which
 *   grants the app that folder only). Each save makes "InFlight Exports\<date time>" inside it and writes every file
 *   there with an exclusive create, so nothing is ever overwritten. The full path is known and shown, with Open and
 *   Show in folder.
 * - Browser (and the desktop app when no folder was chosen): the browser's own download. Its folder is the browser's
 *   choice and is never known to the page, so the receipt says "your browser's Downloads" and how to open that list.
 *
 * Originals are only ever read; nothing here writes beside them unless the person chose that folder.
 */
import type { V3SaveTarget } from '../contract';
import { isDesktopApp, isMobileShell } from '../../providers/desktopShell';
import { downloadBlob } from './export';

export interface SavedFile {
  where: 'folder' | 'downloads';
  /** The name it was saved under (a number is added when that name was taken). */
  name: string;
  path?: string;
  folder?: string;
}

/** Whether Save asks for a folder (the desktop app on a computer); a browser and the phone app download. */
export const savesToFolder = () => isDesktopApp() && !isMobileShell();

/** "photo.jpg" → "photo (2).jpg": the next free name when one is taken. */
export function numberedName(name: string, n: number): string {
  if (n <= 1) return name;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

/** The run folder's name: "2026-11-30 14.12.05" (no characters Windows refuses). */
export function runFolderName(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
}

const LAST_FOLDER_KEY = 'inflight.lastExportFolder';

/**
 * Desktop only: ask where to save, once per press of Save. Returns the run folder made inside the chosen one, or null
 * when the person cancelled. Throws (with the reason) when the folder cannot be written.
 */
export async function chooseSaveFolder(title: string): Promise<V3SaveTarget | null> {
  if (!savesToFolder()) return { where: 'downloads' };
  const [{ open }, { mkdir }, { join, pictureDir }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs'), import('@tauri-apps/api/path'),
  ]);
  let start: string | undefined;
  try { start = localStorage.getItem(LAST_FOLDER_KEY) ?? undefined; } catch { start = undefined; }
  if (!start) start = await pictureDir().catch(() => undefined);
  // recursive: the grant must cover the folders made inside the chosen one.
  const chosen = await open({ directory: true, multiple: false, recursive: true, defaultPath: start, title });
  if (typeof chosen !== 'string' || !chosen) return null;
  try { localStorage.setItem(LAST_FOLDER_KEY, chosen); } catch { /* the dialog starts at Pictures next time */ }
  const folder = await join(chosen, 'InFlight Exports', runFolderName(new Date()));
  await mkdir(folder, { recursive: true });
  return { where: 'folder', folder };
}

/** Save one file to the target (default: the browser's downloads). */
export async function saveOutput(blob: Blob, name: string, target?: V3SaveTarget): Promise<SavedFile> {
  if (target?.where === 'folder' && savesToFolder()) return writeToFolder(blob, name, target.folder);
  downloadBlob(blob, name);
  return { where: 'downloads', name };
}

async function writeToFolder(blob: Blob, name: string, folder: string): Promise<SavedFile> {
  const [{ open, remove, exists }, { join }, { writeExclusiveBlob }] = await Promise.all([
    import('@tauri-apps/plugin-fs'), import('@tauri-apps/api/path'), import('../../core/exclusiveExportWrite'),
  ]);
  for (let n = 1; n < 200; n += 1) {
    const candidate = numberedName(name, n);
    const path = await join(folder, candidate);
    if (await exists(path).catch(() => false)) continue;
    // createNew: never truncates a file that is already there; a partial file is removed if the write fails.
    await writeExclusiveBlob(blob, () => open(path, { write: true, createNew: true }), () => remove(path));
    return { where: 'folder', name: candidate, path, folder };
  }
  throw new Error('msgSaveNameTaken');
}

/** Show a saved file in Explorer or Finder. Resolves false when the shell refused. */
export async function showSavedInFolder(path: string): Promise<boolean> {
  try {
    const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
    await revealItemInDir(path);
    return true;
  } catch {
    return false;
  }
}

/** Open a saved file with the system's own app for it. Resolves false when the shell refused. */
export async function openSaved(path: string): Promise<boolean> {
  try {
    const { openPath } = await import('@tauri-apps/plugin-opener');
    await openPath(path);
    return true;
  } catch {
    return false;
  }
}

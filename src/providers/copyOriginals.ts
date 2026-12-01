/**
 * Copy to (desktop app, preview): before the project reads a photo from a camera card or a tethered camera, copy it
 * into the copy folder (and a backup folder, when chosen), verified, and read from the copy, so nothing is lost when the
 * card or camera is unplugged. The source is only ever read. Each copy is made by the desktop app itself
 * (src-tauri/src/copy_verified.rs): written under a name that does not exist yet, read back, and checked by SHA-256
 * against the source before it counts. A photo that could not be copied is still added, read from where it is, and the
 * receipt says why: nothing is quietly dropped.
 *
 * Folders on this computer and mounted NAS shares only. Google Drive, Dropbox, OneDrive and WebDAV destinations are the
 * integrations lane's `driveWriter.ts` (agreed on #890) and are not in this build yet.
 */
import type { V3LinkedFile } from '../v3/contract';
import { copyFolderFor, readCopyTo, shouldCopy, sourceKindOfPath, type CopyRecord, type CopyToSettings, type TemplateValues } from '../core/copyTemplate';
import { isDesktopApp, isMobileShell } from './desktopShell';
import { linkedFile } from './v3LinkedFiles';

export const canCopyOriginals = () => isDesktopApp() && !isMobileShell();

const deviceStorage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

export const copyToSettings = (): CopyToSettings => readCopyTo(deviceStorage());

interface VerifiedCopy { path: string; size: number; sha256: string; alreadyThere: boolean }

export interface CopyProgress { done: number; total: number; current: string | null }

export interface CopyResult {
  /** What to add: each photo read from its verified copy, or from where it is when it could not be copied. */
  files: V3LinkedFile[];
  records: CopyRecord[];
  /** Photos that could not be copied (added from where they are), with the reason. */
  failed: { name: string; reason: string }[];
  copied: number;
  /** Already in the copy folder with the very same bytes, so not written again. */
  alreadyThere: number;
  /** Every photo from the card has a verified copy at every chosen folder. */
  safeToFormat: boolean;
  folder: string | null;
}

/** Which of these photos the settings say to copy (only photos linked by path can be). */
export function filesToCopy(files: readonly (File | V3LinkedFile)[], settings: CopyToSettings = copyToSettings()): V3LinkedFile[] {
  if (!canCopyOriginals() || !settings.on) return [];
  return files.filter((file): file is V3LinkedFile => 'path' in file && typeof file.path === 'string' && shouldCopy(settings, sourceKindOfPath(file.path)));
}

async function statOf(path: string): Promise<{ size: number; lastModified: number }> {
  const fs = await import('@tauri-apps/plugin-fs');
  const info = await fs.stat(path);
  return { size: info.size, lastModified: info.mtime ? info.mtime.getTime() : 0 };
}

/** Copy these photos (one at a time: a card reader is slow at several at once), verified, to every chosen folder. */
export async function copyOriginals(files: readonly V3LinkedFile[], values: Omit<TemplateValues, 'taken'>, options: {
  settings?: CopyToSettings;
  onProgress?: (progress: CopyProgress) => void;
  signal?: AbortSignal;
} = {}): Promise<CopyResult> {
  const settings = options.settings ?? copyToSettings();
  const { invoke } = await import('@tauri-apps/api/core');
  const destinations = [{ id: 'main', root: settings.root }, ...(settings.backupRoot ? [{ id: 'backup', root: settings.backupRoot }] : [])];
  const records: CopyRecord[] = [];
  const failed: CopyResult['failed'] = [];
  const out: V3LinkedFile[] = [];
  let copied = 0, alreadyThere = 0;
  let mainFolder: string | null = null;
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    if (options.signal?.aborted) { out.push(...files.slice(index)); break; }
    options.onProgress?.({ done: index, total: files.length, current: file.name });
    let readFromCopy: V3LinkedFile | null = null;
    try {
      for (const destination of destinations) {
        const folder = copyFolderFor(settings, destination.root, file.path, { ...values, taken: new Date(file.lastModified || Date.now()) });
        if (destination.id === 'main') mainFolder = folder;
        const copy = await invoke<VerifiedCopy>('copy_original_verified', { source: file.path, folder, name: file.name });
        records.push({ source: file.path, sourceSha256: copy.sha256, size: copy.size, destination: destination.id, copyPath: copy.path, verified: true });
        if (destination.id === 'main') {
          if (copy.alreadyThere) alreadyThere++; else copied++;
          const stat = await statOf(copy.path);
          readFromCopy = linkedFile({ path: copy.path, name: file.name, size: stat.size, lastModified: stat.lastModified });
        }
      }
    } catch (error) {
      failed.push({ name: file.name, reason: typeof error === 'string' ? error : error instanceof Error ? error.message : 'The copy could not be made.' });
    }
    // Read from the verified copy; a photo whose copy failed is still added, from where it is.
    out.push(readFromCopy ?? file);
  }
  options.onProgress?.({ done: files.length, total: files.length, current: null });
  const sources = files.map((file) => file.path);
  const verifiedEverywhere = sources.every((source) => destinations.every((d) => records.some((r) => r.source === source && r.destination === d.id && r.verified)));
  return { files: out, records, failed, copied, alreadyThere, safeToFormat: sources.length > 0 && verifiedEverywhere && !options.signal?.aborted, folder: mainFolder };
}

/** The shoot folder for a tethered camera, when Copy to is on and has a folder: frames land straight in it. */
export function tetherFolder(values: Omit<TemplateValues, 'taken'>, settings: CopyToSettings = copyToSettings()): string | null {
  if (!canCopyOriginals() || !settings.on || settings.originals === 'leave' || !settings.root) return null;
  try {
    // A template relative to the photo (../) has no photo yet for a tether: the copy folder itself is used.
    const template = settings.template.trim().startsWith('..') ? '{yyyy}/{date} {projectName}' : settings.template;
    return copyFolderFor({ root: settings.root, template }, settings.root, settings.root, { ...values, taken: new Date() });
  } catch { return null; }
}

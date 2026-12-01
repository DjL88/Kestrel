/**
 * Copy to (desktop app, preview): before the project reads a photo from a camera card or a tethered camera, copy it
 * into the copy folder (and a backup folder, when chosen), verified, and read from the copy, so nothing is lost when the
 * card or camera is unplugged. The source is only ever read. Each copy is made by the desktop app itself
 * (src-tauri/src/copy_verified.rs): written under a name that does not exist yet, read back, and checked by SHA-256
 * against the source before it counts. A photo that could not be copied is still added, read from where it is, and the
 * receipt says why: nothing is quietly dropped.
 *
 * The main copy goes to a folder on this computer or a mounted NAS share, so the project can read it with the card
 * unplugged. The backup copy can go to another folder, or to Dropbox, OneDrive or Google Drive through the integrations
 * lane's `driveWriter.ts` (agreed on #890): a new file in the drive's "InFlight copies" folder, never an overwrite, and
 * counted only once the drive's own hash matches.
 */
import type { V3LinkedFile } from '../v3/contract';
import { copyFolderFor, driveCopyFolder, freeCopyName, readCopyTo, shouldCopy, sourceKindOfPath, type BackupDrive, type CopyRecord, type CopyToSettings, type TemplateValues } from '../core/copyTemplate';
import { DropboxContentHash, type CopyDestination, type CopyFile, type CopyHash, type CopySource } from '../core/copyDestination';
import { isDesktopApp, isMobileShell } from './desktopShell';
import { linkedFile } from './v3LinkedFiles';

export const canCopyOriginals = () => isDesktopApp() && !isMobileShell();

/**
 * Can the backup copy go to a drive here? In the desktop app, where Copy to runs: the verified local copy is uploaded by
 * the app itself (src-tauri/src/drive_upload.rs, integrations lane), given only its path, so no photo bytes cross into the
 * web view (the desktop memory budget, 1 Dec). Elsewhere a path means nothing, so no.
 */
export const canBackUpToDrive = () => canCopyOriginals();

const deviceStorage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

export const copyToSettings = (): CopyToSettings => readCopyTo(deviceStorage());

interface VerifiedCopy { path: string; size: number; sha256: string; alreadyThere: boolean }

export interface CopyProgress { done: number; total: number; current: string | null }

export interface CopyResult {
  /** What to add: each photo read from its verified copy, or from where it is when it could not be copied. */
  files: V3LinkedFile[];
  records: CopyRecord[];
  /**
   * Photos that could not be copied (added from where they are), with the reason. With `drive`, the main copy was made
   * (the photo is read from it) but the drive backup was not, for that reason.
   */
  failed: { name: string; reason: string; drive?: { kind: BackupDrive; code: DriveRefusal } }[];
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
  // A drive backup replaces a backup folder (Settings offers one or the other).
  const destinations = [{ id: 'main', root: settings.root }, ...(settings.backupRoot && !(canBackUpToDrive() && settings.backupDrive) ? [{ id: 'backup', root: settings.backupRoot }] : [])];
  const drive = canBackUpToDrive() ? settings.backupDrive : null;
  const everywhere = [...destinations.map((d) => d.id), ...(drive ? ['drive'] : [])];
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
    let mainCopy: VerifiedCopy | null = null;
    const taken = new Date(file.lastModified || Date.now());
    try {
      for (const destination of destinations) {
        const folder = copyFolderFor(settings, destination.root, file.path, { ...values, taken });
        if (destination.id === 'main') mainFolder = folder;
        const copy = await invoke<VerifiedCopy>('copy_original_verified', { source: file.path, folder, name: file.name });
        records.push({ source: file.path, sourceSha256: copy.sha256, size: copy.size, destination: destination.id, copyPath: copy.path, verified: true });
        if (destination.id === 'main') {
          mainCopy = copy;
          if (copy.alreadyThere) alreadyThere++; else copied++;
          const stat = await statOf(copy.path);
          readFromCopy = linkedFile({ path: copy.path, name: file.name, size: stat.size, lastModified: stat.lastModified });
        }
      }
      if (drive && mainCopy) {
        const outcome = await backupToDrive(drive, mainCopy, driveCopyFolder(settings.template, { ...values, taken }), file.name, options.signal);
        if (outcome.ok) records.push({ source: file.path, sourceSha256: mainCopy.sha256, size: mainCopy.size, destination: 'drive', copyPath: outcome.path, verified: true });
        else failed.push({ name: file.name, reason: outcome.reason ?? '', drive: { kind: drive, code: outcome.code } });
      }
    } catch (error) {
      failed.push({ name: file.name, reason: typeof error === 'string' ? error : error instanceof Error ? error.message : 'The copy could not be made.' });
    }
    // Read from the verified copy; a photo whose copy failed is still added, from where it is.
    out.push(readFromCopy ?? file);
  }
  options.onProgress?.({ done: files.length, total: files.length, current: null });
  const sources = files.map((file) => file.path);
  const verifiedEverywhere = sources.every((source) => everywhere.every((id) => records.some((r) => r.source === source && r.destination === id && r.verified)));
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

export type DriveRefusal = 'signIn' | 'offline' | 'quota' | 'stopped' | 'failed';
export type DriveOutcome = { ok: true; path: string; alreadyThere: boolean } | { ok: false; code: DriveRefusal; reason?: string };

const PIECE = 8 * 1024 * 1024;

/**
 * Does a file already on the drive hold these very bytes? Compared by the hash the drive gave; unknown counts as no.
 * Dropbox's own hash is worked out from the bytes, so only when they are readable here (`source`); a copy sent by path
 * (the desktop app) is never read into the web view for it, and a Dropbox clash then gets the next free name instead.
 */
export async function sameOnDrive(existing: CopyHash | null, source: CopySource | null, sha256: string): Promise<boolean> {
  if (!existing) return false;
  if (existing.kind === 'sha256') return existing.value.toLowerCase() === sha256.toLowerCase();
  if (existing.kind === 'dropbox' && source) {
    const hash = new DropboxContentHash();
    for (let start = 0; start < source.size; start += PIECE) hash.update(await source.slice(start, Math.min(source.size, start + PIECE)));
    return hash.digest() === existing.value.toLowerCase();
  }
  return false; // SHA-1 (OneDrive personal) is not worked out here: the copy gets a free name instead, never an overwrite.
}

/**
 * Send the verified main copy to the drive as the backup: a new file in `folder`, under the photo's name or the next free
 * one ("name (2).ext"); a file already there with the same bytes counts as the copy. Read from the local copy a piece at a
 * time, so the card can already be gone. `write` is driveWriter's writeNew (tests pass their own).
 */
export async function backupToDrive(kind: BackupDrive, copy: { path: string; size: number; sha256: string }, folder: string, name: string, signal?: AbortSignal,
  deps: { write?: typeof import('./driveWriter').writeNew; source?: CopySource } = {}): Promise<DriveOutcome> {
  const write = deps.write ?? (await import('./driveWriter')).writeNew;
  // The verified local copy, by its path: the desktop app reads and uploads it itself (it must hash to copy.sha256 first).
  // A readable source (tests) is used as it is.
  const source: CopySource | CopyFile = deps.source ?? { path: copy.path, size: copy.size };
  const dest: CopyDestination = { kind, label: kind, root: kind === 'googledrive' ? 'root' : '', template: '' };
  const tried = new Set<string>();
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      const candidate = freeCopyName(name, tried);
      const result = await write(dest, `${folder}/${candidate}`, source, { sha256: copy.sha256, signal });
      if ('verified' in result) return { ok: true, path: result.path, alreadyThere: false };
      if (result.refused === 'exists') {
        // The writer says whether it is the same file (worked out in Rust for a copy sent by path); else compare here.
        const same = result.same ?? await sameOnDrive(result.existing, 'slice' in source ? source : null, copy.sha256);
        if (same) return { ok: true, path: result.path, alreadyThere: true };
        tried.add(candidate);
        continue;
      }
      return { ok: false, code: result.refused, ...(result.reason ? { reason: result.reason } : {}) };
    }
    return { ok: false, code: 'failed', reason: 'Too many files with this name in the drive folder.' };
  } catch (error) {
    return { ok: false, code: 'failed', reason: error instanceof Error ? error.message : String(error) };
  }
}

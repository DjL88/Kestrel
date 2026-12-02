/**
 * "Copy to" destinations (owner, 1 Dec 2026): originals from a card or tether, and finished edits, copied to a folder on
 * this device, a NAS, Google Drive, Dropbox or OneDrive so they stay readable once the card or camera is gone. Pure: no
 * network. The tethering session owns the feature (template expansion in copyTemplate.ts, the queue, Jobs, Settings);
 * this file holds only the destination type and each service's path rules, shared with src/providers/driveWriter.ts.
 *
 * A copy is a new file: never an overwrite. It counts as copied only once the service's own hash (or a read-back) matches
 * what was sent. Originals on the card or in the camera are only read.
 */
import { Sha256Stream } from './sha256';

export type CopyKind = 'folder' | 'nas' | 'googledrive' | 'dropbox' | 'onedrive';

export interface CopyDestination {
  kind: CopyKind;
  /** What the person sees ("Studio NAS", "Dropbox › Shoots"). */
  label: string;
  /**
   * Where copies go: a folder path (folder, or a NAS mounted as a drive), a path under the NAS's WebDAV address, a Dropbox
   * or OneDrive path ("/Shoots"), or the id of a Google Drive folder InFlight created (drive.file sees only its own).
   */
  root: string;
  /** The folder template, expanded by copyTemplate.ts before writeNew is called (e.g. "../{projectName}"). */
  template: string;
  /** A NAS reached as a mounted folder (the tethering session's native copy) or over WebDAV (driveWriter.ts). */
  via?: 'mount' | 'webdav';
}

/** The bytes to copy, read a piece at a time so a 100 MB file is never held whole. A Blob (File) also fits. */
export interface CopySource { size: number; slice(start: number, end: number): Promise<Uint8Array> }
/**
 * A file on this device, read by the desktop app itself (src-tauri/src/drive_upload.rs): only its path, where it goes and
 * the result cross into the page, never its bytes. Only Google Drive, Dropbox and OneDrive take one.
 */
export interface CopyFile { path: string; size: number }
export const isCopyFile = (source: unknown): source is CopyFile =>
  !!source && typeof (source as CopyFile).path === 'string' && typeof (source as { slice?: unknown }).slice !== 'function';

export type CopyHash = { kind: 'sha256' | 'dropbox' | 'sha1'; value: string };
export type CopyResult =
  | { path: string; verified: true; hash: CopyHash }
  /** Something is already there under that name: never replaced. Its hash, when the service gives it cheaply. */
  /** `same`: the file already there has the very same bytes (or not), when its hash shows it; absent when unknown. */
  | { refused: 'exists'; path: string; existing: CopyHash | null; same?: boolean }
  | { refused: 'signIn' | 'offline' | 'quota' | 'stopped' | 'failed'; path: string; reason?: string };

/** Folder copies and a mounted NAS go to the native copy (tethering session); the network services come here. */
export function handledByDriveWriter(dest: CopyDestination): boolean {
  if (dest.kind === 'folder') return false;
  if (dest.kind === 'nas') return dest.via === 'webdav';
  return true;
}

const ONEDRIVE_BAD = /["*:<>?/\\|]/g;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * One name made safe for the service, or null when nothing usable is left. The tethering session decides numbered free
 * names for clashes; this only removes what the service would refuse, so a name never silently becomes another.
 */
export function safeCopyName(kind: CopyKind, name: string): string | null {
  let clean = name.normalize('NFC').replace(/[\u0000-\u001f]/g, '').trim();
  if (kind === 'onedrive') clean = clean.replace(ONEDRIVE_BAD, '_').replace(/[. ]+$/, '');
  else clean = clean.replace(/[\\/]/g, '_');
  if (!clean || clean === '.' || clean === '..') return null;
  if ((kind === 'onedrive' || kind === 'nas') && WINDOWS_RESERVED.test(clean)) clean = `_${clean}`;
  // Each service allows at least 255 characters in a name; longer names keep their extension.
  if (clean.length > 255) { const dot = clean.lastIndexOf('.'); const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : ''; clean = clean.slice(0, 255 - ext.length) + ext; }
  return clean;
}

/**
 * The folder parts and file name under the destination root, from an already expanded relative path. "." and ".." are
 * dropped here (a template's "../" is only for folder and mounted-NAS copies, expanded on the other side), so a copy can
 * never land outside the chosen root.
 */
export function copyPathParts(kind: CopyKind, relativePath: string): { folders: string[]; name: string } | null {
  const raw = relativePath.split(/[\\/]+/).filter((part) => part && part !== '.' && part !== '..');
  const parts = raw.map((part) => safeCopyName(kind, part));
  if (parts.length === 0 || parts.some((part) => part === null)) return null;
  const all = parts as string[];
  return { folders: all.slice(0, -1), name: all[all.length - 1] };
}

/** Dropbox's own content hash: SHA-256 of each 4 MiB block, then SHA-256 of those digests joined (Dropbox's spec). */
export const DROPBOX_BLOCK = 4 * 1024 * 1024;

export class DropboxContentHash {
  private readonly outer = new Sha256Stream();
  private block = new Sha256Stream();
  private inBlock = 0;
  private any = false;

  update(chunk: Uint8Array): this {
    let at = 0;
    while (at < chunk.length) {
      const take = Math.min(DROPBOX_BLOCK - this.inBlock, chunk.length - at);
      this.block.update(chunk.subarray(at, at + take));
      this.inBlock += take;
      at += take;
      this.any = true;
      if (this.inBlock === DROPBOX_BLOCK) this.closeBlock();
    }
    return this;
  }

  private closeBlock() {
    const hex = this.block.digest();
    this.outer.update(Uint8Array.from(hex.match(/../g)!.map((byte) => parseInt(byte, 16))));
    this.block = new Sha256Stream();
    this.inBlock = 0;
  }

  digest(): string {
    if (this.inBlock > 0 || !this.any) { if (this.any) this.closeBlock(); }
    return this.outer.digest();
  }
}

/** Chunk sizes each service accepts for a resumable upload (a multiple of its unit), about 8 MiB each. */
export const UPLOAD_CHUNK: Record<'dropbox' | 'onedrive' | 'googledrive', number> = {
  dropbox: 2 * DROPBOX_BLOCK, // Dropbox appends in multiples of 4 MiB
  onedrive: 26 * 320 * 1024, // Graph upload sessions: a multiple of 320 KiB
  googledrive: 32 * 256 * 1024, // Drive resumable uploads: a multiple of 256 KiB
};

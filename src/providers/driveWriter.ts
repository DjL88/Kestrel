/**
 * Copy to (owner, 1 Dec 2026), the network half: write a NEW file to Google Drive, Dropbox, OneDrive or a NAS over WebDAV,
 * verify it, and never overwrite. The tethering session owns the feature (templates, queue, Jobs, Settings) and the native
 * copy to a folder or a mounted NAS; it calls `writeNew` for the destinations `handledByDriveWriter` accepts.
 *
 * - **Never an overwrite.** Each service is asked to refuse a clash itself (Dropbox `mode: add` with a strict conflict,
 *   Graph `conflictBehavior: fail`, WebDAV `If-None-Match: *`), and the name is looked up first. A clash comes back as
 *   `exists` with the existing file's hash where the service gives it, so a re-run can say "already copied, same file".
 * - **Verified before it counts.** The bytes are hashed while they are sent; the service's own hash of what it stored
 *   (Dropbox content_hash, Drive sha256Checksum, OneDrive sha256Hash) must match, else the copy is read back and hashed.
 *   If the source read differs from the `sha256` the caller gave, the copy is reported as failed.
 * - **Never held whole.** Read a piece at a time (about 8 MiB) through resumable uploads; progress and Stop between pieces.
 *   WebDAV has no resumable upload: a NAS copy is sent as one body (a File or Blob is streamed by the browser).
 * - **Write access only when asked.** Dropbox and OneDrive need a separate sign-in with write scopes, asked for only when
 *   the person picks that drive as a Copy to destination (`connectCopyWrites`). Reading for Add stays read-only. Google
 *   Drive's drive.file already lets InFlight create files (and see only those); a NAS uses its own login.
 * - **Nothing large through the bridge.** In the desktop app, pass the file as `{ path, size }`: the app reads and uploads
 *   it itself (src-tauri/src/drive_upload.rs, same rules, same result) and only progress comes back to the page.
 */
import { normalisePath, oneDriveItemUrl, PHOTO_SOURCES } from '../core/cloudPhotoSource';
import {
  copyPathParts, DropboxContentHash, isCopyFile, UPLOAD_CHUNK, type CopyDestination, type CopyFile, type CopyResult, type CopySource,
} from '../core/copyDestination';
import { isConfigured } from '../core/cloudDrive';
import { Sha256Stream } from '../core/sha256';
import { isDesktopApp } from './desktopShell';
import { nasReady, nasRequest } from './nasSource';
import { accessTokenWith, buildSetting, hasTokens, rememberTokens, signInWith } from './oauthSession';
import { isSignedIn, signInToPhotoSource, sourceAccessToken } from './cloudPhotoSources';
import { SourceError } from './photoSourceShared';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type WriteKind = 'dropbox' | 'onedrive';

/** The scopes asked for only when a drive becomes a Copy to destination (incremental consent). */
export const WRITE_SCOPES: Record<WriteKind, string[]> = {
  dropbox: [...PHOTO_SOURCES.dropbox.scopes, 'files.content.write'],
  onedrive: ['Files.ReadWrite', 'offline_access'],
};
export const writeConnectionId = (kind: WriteKind) => `v3-write-${kind}`;
const writeConfig = (kind: WriteKind) => ({ ...PHOTO_SOURCES[kind], scopes: WRITE_SCOPES[kind] });
const writeClientId = (kind: WriteKind) => buildSetting(PHOTO_SOURCES[kind].clientIdEnv) ?? '';

/** True when this device may write to that destination now (its write sign-in, or the NAS's login, is here). */
export function canWriteTo(dest: CopyDestination): boolean {
  if (dest.kind === 'dropbox' || dest.kind === 'onedrive') return hasTokens(writeConnectionId(dest.kind));
  if (dest.kind === 'googledrive') return isSignedIn('googledrive');
  if (dest.kind === 'nas') return dest.via === 'webdav' && nasReady();
  return false;
}

/** Ask for write access to a drive, only when the person picks it as a Copy to destination. Call from a click. */
export async function connectCopyWrites(kind: 'dropbox' | 'onedrive' | 'googledrive'): Promise<void> {
  if (kind === 'googledrive') { await signInToPhotoSource('googledrive'); return; }
  if (!isConfigured(writeClientId(kind))) throw new SourceError('signIn', 'This copy of InFlight is not registered for that drive.');
  rememberTokens(writeConnectionId(kind), await signInWith(writeConfig(kind), writeClientId(kind), undefined));
}

const plainFetch: FetchLike = async (input, init) => (isDesktopApp() ? ((await import('@tauri-apps/plugin-http')).fetch as FetchLike)(input, init) : fetch(input, init));

export interface WriteOptions {
  /** SHA-256 (hex) of the source, as the caller measured it; a different read is refused as a changed source. */
  sha256: string;
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
}
type InvokeLike = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type ListenLike = <T>(event: string, handler: (event: { payload: T }) => void) => Promise<() => void>;
export interface WriterDeps {
  fetch?: FetchLike;
  token?: (kind: 'dropbox' | 'onedrive' | 'googledrive') => Promise<string>;
  /** The desktop app's own upload (tests pass stand-ins). */
  native?: { desktop: boolean; invoke: InvokeLike; listen: ListenLike };
}

/** How a copy ends early (a refusal), carried out of the upload loop. */
class Stop extends Error { constructor(readonly result: Exclude<CopyResult, { verified: true }>) { super('stop'); } }
const refuse = (refused: 'signIn' | 'offline' | 'quota' | 'stopped' | 'failed', path: string, reason?: string) => new Stop({ refused, path, reason });

function asSource(source: CopySource | Blob): CopySource {
  if (typeof Blob !== 'undefined' && source instanceof Blob) return { size: source.size, slice: async (start, end) => new Uint8Array(await source.slice(start, end).arrayBuffer()) };
  return source as CopySource;
}

const hex = (value: string | undefined | null) => (value ? value.toLowerCase() : null);

async function defaultToken(kind: 'dropbox' | 'onedrive' | 'googledrive'): Promise<string> {
  if (kind === 'googledrive') return sourceAccessToken('googledrive');
  try { return await accessTokenWith(writeConnectionId(kind), writeConfig(kind), writeClientId(kind), undefined); }
  catch (error) { throw new SourceError(error instanceof Error && /Could not reach/.test(error.message) ? 'offline' : 'signIn'); }
}

/**
 * Copy `source` to `relativePath` (already expanded by copyTemplate.ts) under the destination. Never overwrites; counts
 * only when verified. Returns how it ended, never throws for an expected refusal.
 */
export async function writeNew(dest: CopyDestination, relativePath: string, source: CopySource | Blob | CopyFile, options: WriteOptions, deps: WriterDeps = {}): Promise<CopyResult> {
  const parts = copyPathParts(dest.kind, relativePath);
  const shown = normalisePath(`${dest.root}/${relativePath}`);
  if (!parts) return { refused: 'failed', path: shown, reason: 'The name is not usable there.' };
  const token = deps.token ?? defaultToken;
  if (isCopyFile(source)) return fromThisDevice(dest, parts, shown, source, options, token, deps.native);
  const fetchImpl = deps.fetch ?? plainFetch;
  const src = asSource(source);
  try {
    if (dest.kind === 'dropbox') return await toDropbox(dest, parts, src, options, fetchImpl, token);
    if (dest.kind === 'onedrive') return await toOneDrive(dest, parts, src, options, fetchImpl, token);
    if (dest.kind === 'googledrive') return await toGoogleDrive(dest, parts, src, options, fetchImpl, token);
    if (dest.kind === 'nas' && dest.via === 'webdav') return await toNas(dest, parts, src, options, fetchImpl);
    return { refused: 'failed', path: shown, reason: 'This destination is copied on this device, not over the network.' };
  } catch (error) {
    if (error instanceof Stop) return error.result;
    if (error instanceof SourceError) return { refused: error.reason === 'signIn' ? 'signIn' : error.reason === 'offline' ? 'offline' : 'failed', path: shown };
    if (options.signal?.aborted) return { refused: 'stopped', path: shown };
    return { refused: 'offline', path: shown };
  }
}

/**
 * A file on this device, uploaded by the desktop app itself so its bytes never cross into the page. Same rules and same
 * result as the web path; progress arrives as `drive-upload-progress` events, and Stop asks the app to stop between pieces.
 */
async function fromThisDevice(dest: CopyDestination, parts: { folders: string[]; name: string }, shown: string, file: CopyFile, options: WriteOptions,
  token: NonNullable<WriterDeps['token']>, native?: WriterDeps['native']): Promise<CopyResult> {
  if (dest.kind !== 'dropbox' && dest.kind !== 'onedrive' && dest.kind !== 'googledrive') {
    return { refused: 'failed', path: shown, reason: 'Only Google Drive, Dropbox and OneDrive take a file by its place on this device.' };
  }
  if (!(native?.desktop ?? isDesktopApp())) return { refused: 'failed', path: shown, reason: 'Only the desktop app reads a file by its place on this device.' };
  if (options.signal?.aborted) return { refused: 'stopped', path: shown };
  let accessToken: string;
  try { accessToken = await token(dest.kind); } catch (error) {
    return { refused: error instanceof SourceError && error.reason === 'offline' ? 'offline' : 'signIn', path: shown };
  }
  const invoke: InvokeLike = native?.invoke ?? (async (command, args) => (await import('@tauri-apps/api/core')).invoke(command, args));
  const listen: ListenLike = native?.listen ?? (async (event, handler) => (await import('@tauri-apps/api/event')).listen(event, handler));
  const jobId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  const unlisten = options.onProgress
    ? await listen<{ jobId: string; sent: number; total: number }>('drive-upload-progress', ({ payload }) => { if (payload.jobId === jobId) options.onProgress?.(payload.sent, payload.total); }).catch(() => null)
    : null;
  const stop = () => { void invoke('drive_upload_stop', { jobId }).catch(() => undefined); };
  options.signal?.addEventListener('abort', stop, { once: true });
  try {
    return await invoke<CopyResult>('drive_upload', {
      request: { path: file.path, kind: dest.kind, root: dest.root, folders: parts.folders, name: parts.name, sha256: options.sha256.toLowerCase(), accessToken, jobId },
    });
  } catch (error) {
    return { refused: 'failed', path: shown, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    options.signal?.removeEventListener('abort', stop);
    unlisten?.();
  }
}

/** Read the source piece by piece, hashing as it goes; `send` uploads each piece. Checks Stop between pieces. */
async function pump(src: CopySource, chunk: number, options: WriteOptions, path: string, send: (bytes: Uint8Array, start: number, last: boolean) => Promise<void>, extra?: { update(b: Uint8Array): unknown }) {
  const sha = new Sha256Stream();
  let start = 0;
  do {
    if (options.signal?.aborted) throw refuse('stopped', path);
    const end = Math.min(src.size, start + chunk);
    const bytes = await src.slice(start, end);
    if (bytes.length !== end - start) throw refuse('failed', path, 'The source changed while it was copied.');
    sha.update(bytes);
    extra?.update(bytes);
    await send(bytes, start, end >= src.size);
    start = end;
    options.onProgress?.(start, src.size);
  } while (start < src.size);
  if (sha.digest() !== options.sha256.toLowerCase()) throw refuse('failed', path, 'The source changed while it was copied.');
}

function statusRefusal(response: Response, path: string): Stop | null {
  if (response.ok || response.status === 308) return null;
  if (response.status === 401) return refuse('signIn', path);
  if (response.status === 507) return refuse('quota', path);
  if (response.status === 429 || response.status >= 500) return refuse('offline', path, `HTTP ${response.status}`);
  return refuse('failed', path, `HTTP ${response.status}`);
}

// ---- Dropbox ------------------------------------------------------------------------------------------------------
async function toDropbox(dest: CopyDestination, parts: { folders: string[]; name: string }, src: CopySource, options: WriteOptions, fetchImpl: FetchLike, token: WriterDeps['token'] & object): Promise<CopyResult> {
  const path = normalisePath([dest.root, ...parts.folders, parts.name].join('/'));
  const auth = { Authorization: `Bearer ${await token('dropbox')}` };
  const rpc = (endpoint: string, body: unknown) => fetchImpl(`https://api.dropboxapi.com/2/${endpoint}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const content = (endpoint: string, arg: unknown, bytes: Uint8Array) => fetchImpl(`https://content.dropboxapi.com/2/${endpoint}`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify(arg).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) },
    body: bytes as unknown as BodyInit,
  });
  const existing = await rpc('files/get_metadata', { path });
  if (existing.ok) {
    const meta = await existing.json() as { '.tag'?: string; content_hash?: string };
    return { refused: 'exists', path, existing: meta.content_hash ? { kind: 'dropbox', value: meta.content_hash } : null };
  }
  if (existing.status !== 409) throw statusRefusal(existing, path) ?? refuse('failed', path);
  const commit = { path, mode: 'add', autorename: false, strict_conflict: true };
  const hash = new DropboxContentHash();
  let session = '';
  let result: Response | null = null;
  await pump(src, UPLOAD_CHUNK.dropbox, options, path, async (bytes, start, last) => {
    let response: Response;
    if (start === 0 && last) response = await content('files/upload', commit, bytes);
    else if (start === 0) response = await content('files/upload_session/start', { close: false }, bytes);
    else if (!last) response = await content('files/upload_session/append_v2', { cursor: { session_id: session, offset: start }, close: false }, bytes);
    else response = await content('files/upload_session/finish', { cursor: { session_id: session, offset: start }, commit }, bytes);
    if (response.status === 409) {
      const error = await response.json().catch(() => ({})) as { error_summary?: string };
      if (/conflict/.test(error.error_summary ?? '')) throw new Stop({ refused: 'exists', path, existing: null });
      if (/insufficient_space/.test(error.error_summary ?? '')) throw refuse('quota', path);
      throw refuse('failed', path, error.error_summary);
    }
    const stop = statusRefusal(response, path);
    if (stop) throw stop;
    if (start === 0 && !last) session = (await response.json() as { session_id: string }).session_id;
    if (last) result = response;
  }, hash);
  const stored = await (result as unknown as Response).json() as { content_hash?: string; path_display?: string };
  const expected = hash.digest();
  if (hex(stored.content_hash) !== expected) return { refused: 'failed', path, reason: 'Dropbox stored something different.' };
  return { path: stored.path_display ?? path, verified: true, hash: { kind: 'dropbox', value: expected } };
}

// ---- OneDrive -----------------------------------------------------------------------------------------------------
async function toOneDrive(dest: CopyDestination, parts: { folders: string[]; name: string }, src: CopySource, options: WriteOptions, fetchImpl: FetchLike, token: WriterDeps['token'] & object): Promise<CopyResult> {
  const path = normalisePath([dest.root, ...parts.folders, parts.name].join('/'));
  const auth = { Authorization: `Bearer ${await token('onedrive')}` };
  const existing = await fetchImpl(`${oneDriveItemUrl(path)}?$select=id,file`, { headers: auth });
  if (existing.ok) {
    const item = await existing.json() as { file?: { hashes?: { sha256Hash?: string; sha1Hash?: string } } };
    const hashes = item.file?.hashes;
    if (hashes?.sha256Hash) return { refused: 'exists', path, existing: { kind: 'sha256', value: hashes.sha256Hash.toLowerCase() }, same: hashes.sha256Hash.toLowerCase() === options.sha256.toLowerCase() };
    return { refused: 'exists', path, existing: hashes?.sha1Hash ? { kind: 'sha1', value: hashes.sha1Hash.toLowerCase() } : null };
  }
  if (existing.status !== 404) throw statusRefusal(existing, path) ?? refuse('failed', path);
  const created = await fetchImpl(oneDriveItemUrl(path, 'createUploadSession'), {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'fail' } }),
  });
  if (created.status === 409) return { refused: 'exists', path, existing: null };
  const stop = statusRefusal(created, path);
  if (stop) throw stop;
  const uploadUrl = (await created.json() as { uploadUrl?: string }).uploadUrl;
  if (!uploadUrl || !uploadUrl.startsWith('https://')) throw refuse('failed', path, 'No upload address.');
  let item: { file?: { hashes?: { sha256Hash?: string } }; id?: string } | null = null;
  // The upload address carries its own authorisation: the access token is not sent to it.
  await pump(src, UPLOAD_CHUNK.onedrive, options, path, async (bytes, start, last) => {
    const response = await fetchImpl(uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${start}-${start + bytes.length - 1}/${src.size}` }, body: bytes as unknown as BodyInit });
    if (response.status === 409) throw new Stop({ refused: 'exists', path, existing: null });
    const failed = statusRefusal(response, path);
    if (failed) throw failed;
    if (last) item = await response.json();
  });
  const stored = hex((item as { file?: { hashes?: { sha256Hash?: string } } } | null)?.file?.hashes?.sha256Hash);
  if (stored && stored !== options.sha256.toLowerCase()) return { refused: 'failed', path, reason: 'OneDrive stored something different.' };
  if (!stored) {
    // Personal OneDrive gives no SHA-256: read the copy back and hash it.
    const back = await fetchImpl(oneDriveItemUrl(path, 'content'), { headers: auth });
    if (!back.ok || (await readBackHash(back)) !== options.sha256.toLowerCase()) return { refused: 'failed', path, reason: 'The copy could not be checked.' };
  }
  return { path, verified: true, hash: { kind: 'sha256', value: options.sha256.toLowerCase() } };
}

async function readBackHash(response: Response): Promise<string> {
  const sha = new Sha256Stream();
  const reader = response.body?.getReader();
  if (!reader) return sha.update(new Uint8Array(await response.arrayBuffer())).digest();
  for (;;) { const { done, value } = await reader.read(); if (done) break; sha.update(value); }
  return sha.digest();
}

// ---- Google Drive -------------------------------------------------------------------------------------------------
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const q = (value: string) => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function toGoogleDrive(dest: CopyDestination, parts: { folders: string[]; name: string }, src: CopySource, options: WriteOptions, fetchImpl: FetchLike, token: WriterDeps['token'] & object): Promise<CopyResult> {
  const shown = normalisePath(['Google Drive', ...parts.folders, parts.name].join('/'));
  const auth = { Authorization: `Bearer ${await token('googledrive')}` };
  const find = async (name: string, parent: string, folder: boolean) => {
    const query = `name = '${q(name)}' and '${q(parent)}' in parents and trashed = false${folder ? ` and mimeType = '${FOLDER}'` : ''}`;
    const response = await fetchImpl(`${DRIVE}?q=${encodeURIComponent(query)}&fields=files(id,sha256Checksum,mimeType)&supportsAllDrives=true`, { headers: auth });
    const stop = statusRefusal(response, shown);
    if (stop) throw stop;
    return ((await response.json() as { files?: { id: string; sha256Checksum?: string; mimeType?: string }[] }).files ?? [])[0] ?? null;
  };
  let parent = dest.root;
  for (const folder of parts.folders) {
    const found = await find(folder, parent, true);
    if (found) { parent = found.id; continue; }
    const made = await fetchImpl(`${DRIVE}?fields=id&supportsAllDrives=true`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: folder, mimeType: FOLDER, parents: [parent] }) });
    const stop = statusRefusal(made, shown);
    if (stop) throw stop;
    parent = (await made.json() as { id: string }).id;
  }
  const existing = await find(parts.name, parent, false);
  if (existing?.sha256Checksum) return { refused: 'exists', path: shown, existing: { kind: 'sha256', value: existing.sha256Checksum.toLowerCase() }, same: existing.sha256Checksum.toLowerCase() === options.sha256.toLowerCase() };
  if (existing) return { refused: 'exists', path: shown, existing: null };
  const start = await fetchImpl(`https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size,sha256Checksum&supportsAllDrives=true`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(src.size) },
    body: JSON.stringify({ name: parts.name, parents: [parent] }),
  });
  const stop = statusRefusal(start, shown);
  if (stop) throw stop;
  const session = start.headers.get('Location');
  if (!session || !session.startsWith('https://www.googleapis.com/')) throw refuse('failed', shown, 'No upload address.');
  let stored: { id?: string; sha256Checksum?: string } | null = null;
  await pump(src, UPLOAD_CHUNK.googledrive, options, shown, async (bytes, from, last) => {
    const response = await fetchImpl(session, { method: 'PUT', headers: { ...auth, 'Content-Range': `bytes ${from}-${from + bytes.length - 1}/${src.size}` }, body: bytes as unknown as BodyInit });
    const failed = statusRefusal(response, shown);
    if (failed) throw failed;
    if (last) stored = await response.json();
  });
  const sum = hex((stored as { sha256Checksum?: string } | null)?.sha256Checksum);
  if (sum !== options.sha256.toLowerCase()) return { refused: 'failed', path: shown, reason: 'Google Drive stored something different.' };
  return { path: shown, verified: true, hash: { kind: 'sha256', value: sum } };
}

// ---- NAS over WebDAV ----------------------------------------------------------------------------------------------
async function toNas(dest: CopyDestination, parts: { folders: string[]; name: string }, src: CopySource, options: WriteOptions, fetchImpl: FetchLike): Promise<CopyResult> {
  const path = normalisePath([dest.root, ...parts.folders, parts.name].join('/'));
  const folders = normalisePath([dest.root, ...parts.folders].join('/')).split('/').filter(Boolean);
  for (let i = 1; i <= folders.length; i += 1) {
    const response = await nasRequest('MKCOL', `/${folders.slice(0, i).join('/')}`, {}, fetchImpl);
    if (!response.ok && response.status !== 405 && response.status !== 301) throw statusRefusal(response, path) ?? refuse('failed', path);
  }
  const there = await nasRequest('PROPFIND', path, { headers: { Depth: '0' } }, fetchImpl);
  if (there.ok || there.status === 207) return { refused: 'exists', path, existing: null };
  // WebDAV has no resumable upload: the pieces are gathered into one body (a File passed in is streamed by the browser).
  const pieces: Uint8Array[] = [];
  await pump(src, 8 * 1024 * 1024, options, path, async (bytes) => { pieces.push(bytes); });
  const put = await nasRequest('PUT', path, { headers: { 'If-None-Match': '*', 'Content-Type': 'application/octet-stream' }, body: new Blob(pieces as BlobPart[]) }, fetchImpl);
  if (put.status === 412) return { refused: 'exists', path, existing: null };
  if (put.status === 507) return { refused: 'quota', path };
  const stop = statusRefusal(put, path);
  if (stop) throw stop;
  const back = await nasRequest('GET', path, {}, fetchImpl);
  if (!back.ok || (await readBackHash(back)) !== options.sha256.toLowerCase()) return { refused: 'failed', path, reason: 'The copy could not be checked.' };
  return { path, verified: true, hash: { kind: 'sha256', value: options.sha256.toLowerCase() } };
}

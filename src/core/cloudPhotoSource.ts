/**
 * Photos in a person's own Dropbox, OneDrive, Google Drive or NAS (WebDAV), opened where they are (V3 Add). Pure: no network, no browser.
 *
 * V2's cloud connections (cloudDrive.ts) only see InFlight's own app folder, so they can never list a person's photos.
 * These are separate, read-only sign-ins: Dropbox needs its own "Full Dropbox" app with read scopes only
 * (VITE_DROPBOX_PHOTOS_APP_KEY, since a Dropbox app's access type cannot be changed), and OneDrive asks the same Microsoft
 * app for Files.Read. Neither can write, move or delete anything. Kestrel keeps a link (`dropbox:/Photos/a.NEF`) and its
 * own previews; the original is read from the service when it is needed and stays where it is.
 */
import { CLOUD_DRIVES, type CloudDriveConfig } from './cloudDrive';
import { PHOTO_EXTENSIONS } from './rawFormats';

export type PhotoSourceKind = 'dropbox' | 'onedrive' | 'googledrive' | 'nas';
export const PHOTO_SOURCE_KINDS: readonly PhotoSourceKind[] = ['dropbox', 'onedrive', 'googledrive', 'nas'];
/** The sources signed in to with OAuth; a NAS takes an address, user and password instead (nasSource.ts). */
export type OAuthSourceKind = Exclude<PhotoSourceKind, 'nas'>;
export const isPhotoSourceKind = (kind: string): kind is PhotoSourceKind => (PHOTO_SOURCE_KINDS as readonly string[]).includes(kind);

export const PHOTO_SOURCES: Record<OAuthSourceKind, CloudDriveConfig> = {
  dropbox: {
    ...CLOUD_DRIVES.dropbox,
    // Read only: list folders and read files. Never files.content.write.
    scopes: ['files.metadata.read', 'files.content.read', 'account_info.read'],
    clientIdEnv: 'VITE_DROPBOX_PHOTOS_APP_KEY',
  },
  onedrive: {
    ...CLOUD_DRIVES.onedrive,
    scopes: ['Files.Read', 'offline_access'],
  },
  // drive.file only: InFlight sees just the files the person picks in Google's own Picker, never the rest of the Drive.
  // It is Google's non-sensitive scope (no security assessment). InFlight only reads what was picked.
  googledrive: {
    ...CLOUD_DRIVES.googledrive,
    scopes: ['https://www.googleapis.com/auth/drive.file'],
  },
};

/** The web build signs in to Google Drive with a Web client (no secret; a token for about an hour) and runs the Picker. */
export const GOOGLE_DRIVE_WEB_CLIENT_ENV = 'VITE_GOOGLE_DRIVE_WEB_CLIENT_ID';
export const GOOGLE_PICKER_KEY_ENV = 'VITE_GOOGLE_PICKER_API_KEY';
/** The Google Cloud project number: the Picker grants the picked files to this project's apps (setAppId). */
export const GOOGLE_PROJECT_NUMBER_ENV = 'VITE_GOOGLE_CLOUD_PROJECT_NUMBER';

/** Where tokens for each source are kept (V2's token store, keyed by connection id). */
export const photoSourceConnectionId = (kind: PhotoSourceKind) => `v3-photos-${kind}`;

/** A file or folder in the service, by its path from the top of the account ("/" is the top). */
export interface CloudFolder { name: string; path: string }
export interface CloudPhoto { name: string; path: string; size: number; lastModified: number }
export interface CloudListing { folders: CloudFolder[]; photos: CloudPhoto[]; /** Files here that are not photos InFlight opens. */ others: number; next: string | null }

/** What the service says is at a path now: compared with the recorded size and time before any read. */
export interface CloudStat { size: number; lastModified: number; /** Dropbox `rev` or OneDrive item id: reads ask for exactly this version. */ version: string }

const LINK = /^(dropbox|onedrive|googledrive|nas):(\/.*)$/;

/** The link a project keeps: the service and the path in it. */
export const cloudLink = (kind: PhotoSourceKind, path: string) => `${kind}:${normalisePath(path)}`;

export function parseCloudLink(link: string): { kind: PhotoSourceKind; path: string } | null {
  const match = LINK.exec(link);
  return match ? { kind: match[1] as PhotoSourceKind, path: match[2] } : null;
}

export const isCloudLink = (link: string) => parseCloudLink(link) !== null;

export function normalisePath(path: string): string {
  const clean = `/${path}`.replace(/\/+/g, '/').replace(/\/$/, '');
  return clean || '/';
}

export function parentOf(path: string): string {
  const clean = normalisePath(path);
  return clean === '/' ? '/' : clean.slice(0, clean.lastIndexOf('/')) || '/';
}

/** Each folder above this one, for the "you are here" line: [{name:'Dropbox', path:'/'}, {name:'Photos', path:'/Photos'}…]. */
export function crumbs(path: string, top: string): CloudFolder[] {
  const parts = normalisePath(path).split('/').filter(Boolean);
  return [{ name: top, path: '/' }, ...parts.map((name, i) => ({ name, path: `/${parts.slice(0, i + 1).join('/')}` }))];
}

const EXTENSIONS = new Set(PHOTO_EXTENSIONS.map((ext) => ext.toLowerCase()));
export const isPhotoName = (name: string) => { const dot = name.lastIndexOf('.'); return dot > 0 && EXTENSIONS.has(name.slice(dot).toLowerCase()); };

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const time = (value: unknown) => { const ms = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(ms) ? ms : 0; };

/** Dropbox `files/list_folder` (or `/continue`): folders and photos, the rest counted. */
export function parseDropboxListing(body: unknown): CloudListing {
  const json = body as { entries?: unknown[]; has_more?: boolean; cursor?: string } | null;
  const folders: CloudFolder[] = [];
  const photos: CloudPhoto[] = [];
  let others = 0;
  for (const raw of json?.entries ?? []) {
    const entry = raw as { '.tag'?: string; name?: string; path_display?: string; size?: number; client_modified?: string };
    if (typeof entry.name !== 'string' || typeof entry.path_display !== 'string') continue;
    if (entry['.tag'] === 'folder') folders.push({ name: entry.name, path: entry.path_display });
    else if (entry['.tag'] === 'file' && isPhotoName(entry.name) && typeof entry.size === 'number') {
      photos.push({ name: entry.name, path: entry.path_display, size: entry.size, lastModified: time(entry.client_modified) });
    } else if (entry['.tag'] === 'file') others += 1;
  }
  return { folders: folders.sort(byName), photos: photos.sort(byName), others, next: json?.has_more && json.cursor ? json.cursor : null };
}

export function parseDropboxStat(body: unknown): CloudStat | null {
  const entry = body as { '.tag'?: string; size?: number; client_modified?: string; rev?: string } | null;
  if (entry?.['.tag'] !== 'file' || typeof entry.size !== 'number' || typeof entry.rev !== 'string') return null;
  return { size: entry.size, lastModified: time(entry.client_modified), version: entry.rev };
}

/** Microsoft Graph `children` of a folder: folders and photos, the rest counted. `parent` is the folder's path. */
export function parseOneDriveListing(body: unknown, parent: string): CloudListing {
  const json = body as { value?: unknown[]; '@odata.nextLink'?: string } | null;
  const folders: CloudFolder[] = [];
  const photos: CloudPhoto[] = [];
  let others = 0;
  const base = normalisePath(parent);
  for (const raw of json?.value ?? []) {
    const item = raw as { name?: string; size?: number; folder?: unknown; file?: unknown; lastModifiedDateTime?: string; fileSystemInfo?: { lastModifiedDateTime?: string } };
    if (typeof item.name !== 'string') continue;
    const path = normalisePath(`${base}/${item.name}`);
    if (item.folder) folders.push({ name: item.name, path });
    else if (item.file && isPhotoName(item.name) && typeof item.size === 'number') {
      photos.push({ name: item.name, path, size: item.size, lastModified: time(item.fileSystemInfo?.lastModifiedDateTime ?? item.lastModifiedDateTime) });
    } else if (item.file) others += 1;
  }
  const next = json?.['@odata.nextLink'];
  return { folders: folders.sort(byName), photos: photos.sort(byName), others, next: typeof next === 'string' && next.startsWith('https://graph.microsoft.com/') ? next : null };
}

export function parseOneDriveStat(body: unknown): CloudStat | null {
  const item = body as { id?: string; size?: number; file?: unknown; lastModifiedDateTime?: string; fileSystemInfo?: { lastModifiedDateTime?: string } } | null;
  if (!item?.file || typeof item.size !== 'number' || typeof item.id !== 'string') return null;
  return { size: item.size, lastModified: time(item.fileSystemInfo?.lastModifiedDateTime ?? item.lastModifiedDateTime), version: item.id };
}

/** Graph path addressing: `/me/drive/root:/Photos/a b.NEF:` with each part escaped ("/" is the root itself). */
export function oneDriveItemUrl(path: string, suffix = ''): string {
  const clean = normalisePath(path);
  const root = 'https://graph.microsoft.com/v1.0/me/drive/root';
  if (clean === '/') return `${root}${suffix ? `/${suffix}` : ''}`;
  const escaped = clean.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `${root}:/${escaped}:${suffix ? `/${suffix}` : ''}`;
}

/** The Dropbox-API-Arg header must be plain ASCII: anything else is escaped as JSON allows. */
export const dropboxArg = (value: unknown) => JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** A Google Drive file is kept by its id (`googledrive:/<id>`): names are not unique in Drive, and files move freely. */
export const driveFileId = (path: string) => normalisePath(path).slice(1);
const DRIVE_ID = /^[A-Za-z0-9_-]{10,}$/;
export const isDriveFileId = (id: string) => DRIVE_ID.test(id);

/** Drive `files.get` (fields id,size,modifiedTime,mimeType,trashed) as a stat, or null when it is not a readable file. */
export function parseDriveStat(body: unknown): CloudStat | null {
  const file = body as { id?: string; size?: string | number; modifiedTime?: string; mimeType?: string; trashed?: boolean } | null;
  const size = typeof file?.size === 'string' ? Number(file.size) : file?.size;
  if (!file || typeof file.id !== 'string' || file.trashed || file.mimeType === 'application/vnd.google-apps.folder') return null;
  if (typeof size !== 'number' || !Number.isFinite(size)) return null;
  // Reads ask for the file by id; size and time tell a replaced file apart (Drive keeps the id when the content changes).
  return { size, lastModified: time(file.modifiedTime), version: file.id };
}

/** What Google's Picker hands back for each picked document, as photos InFlight opens (anything else is skipped). */
export function parsePickedDocs(docs: unknown): (CloudPhoto & { id: string })[] {
  const out: (CloudPhoto & { id: string })[] = [];
  for (const raw of Array.isArray(docs) ? docs : []) {
    const doc = raw as { id?: string; name?: string; sizeBytes?: number | string; lastEditedUtc?: number };
    if (typeof doc.id !== 'string' || !isDriveFileId(doc.id) || typeof doc.name !== 'string' || !isPhotoName(doc.name)) continue;
    const size = Number(doc.sizeBytes);
    out.push({ id: doc.id, name: doc.name, path: `/${doc.id}`, size: Number.isFinite(size) ? size : 0, lastModified: typeof doc.lastEditedUtc === 'number' ? doc.lastEditedUtc : 0 });
  }
  return out;
}

/** The Picker's answer on the desktop app comes back through the loopback as `ids=a,b,c`: only well-formed ids are kept. */
export function parsePickedIds(query: string): string[] {
  const ids = new URLSearchParams(query.replace(/^\?/, '')).get('ids') ?? '';
  return [...new Set(ids.split(',').map((id) => id.trim()).filter(isDriveFileId))].slice(0, 500);
}

/** One entry of a WebDAV PROPFIND answer (Depth 1): its path on the server, and what it is. */
export interface DavEntry { href: string; isFolder: boolean; size: number | null; lastModified: number; etag: string | null }

const unescapeXml = (text: string) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (block: string, name: string) => new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'i').exec(block)?.[1]?.trim() ?? null;

/** Read a PROPFIND answer, whichever XML prefix the server uses (Synology, QNAP, Nextcloud and Apache all differ). */
export function parseDavEntries(xml: string): DavEntry[] {
  const out: DavEntry[] = [];
  for (const block of xml.split(/<(?:[\w-]+:)?response[\s>]/i).slice(1)) {
    const href = tag(block, 'href');
    if (!href) continue;
    // Some servers send the whole address, others only the path; either way it is decoded exactly once.
    const raw = unescapeXml(href);
    let path: string;
    try { path = decodeURIComponent(/^https?:\/\//i.test(raw) ? new URL(raw).pathname : raw); } catch { continue; }
    const length = tag(block, 'getcontentlength');
    const size = length !== null && /^\d+$/.test(length) ? Number(length) : null;
    const modified = tag(block, 'getlastmodified');
    out.push({ href: path, isFolder: /<(?:[\w-]+:)?collection\s*\/?>/i.test(block), size, lastModified: modified ? (Date.parse(modified) || 0) : 0, etag: tag(block, 'getetag') });
  }
  return out;
}

/**
 * A NAS folder's folders and photos, from its PROPFIND answer. `basePath` is the URL path of the connected folder (the
 * top InFlight shows) and `at` the folder listed, relative to it. The folder itself and anything outside it are skipped.
 */
export function parseDavListing(xml: string, basePath: string, at: string): CloudListing {
  const base = `/${basePath.split('/').filter(Boolean).join('/')}`.replace(/^\/$/, '');
  const here = normalisePath(at);
  const folders: CloudFolder[] = [];
  const photos: CloudPhoto[] = [];
  let others = 0;
  for (const entry of parseDavEntries(xml)) {
    const full = `/${entry.href.split('/').filter(Boolean).join('/')}`;
    if (base && full !== base && !full.startsWith(`${base}/`)) continue;
    const path = normalisePath(full.slice(base.length));
    if (path === here || parentOf(path) !== here) continue;
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (!name || name.startsWith('.') || name === '@eaDir' || name === '#recycle') continue;
    if (entry.isFolder) folders.push({ name, path });
    else if (isPhotoName(name) && entry.size !== null) photos.push({ name, path, size: entry.size, lastModified: entry.lastModified });
    else others += 1;
  }
  return { folders: folders.sort(byName), photos: photos.sort(byName), others, next: null };
}

/** A NAS file's PROPFIND (Depth 0) answer as a stat, or null when it is a folder or not there. */
export function parseDavStat(xml: string, path: string): CloudStat | null {
  // Depth 0 answers with the file alone; a server that adds more is matched by the file's name.
  const name = normalisePath(path).split('/').pop() ?? '';
  const entries = parseDavEntries(xml);
  const entry = entries.length === 1 ? entries[0] : entries.find((e) => !e.isFolder && e.href.replace(/\/+$/, '').endsWith(`/${name}`));
  if (!entry || entry.isFolder || entry.size === null) return null;
  return { size: entry.size, lastModified: entry.lastModified, version: normalisePath(path) };
}

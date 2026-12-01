/**
 * Photos in a person's own Dropbox or OneDrive, opened where they are (V3 Add). Pure: no network, no browser.
 *
 * V2's cloud connections (cloudDrive.ts) only see InFlight's own app folder, so they can never list a person's photos.
 * These are separate, read-only sign-ins: Dropbox needs its own "Full Dropbox" app with read scopes only
 * (VITE_DROPBOX_PHOTOS_APP_KEY, since a Dropbox app's access type cannot be changed), and OneDrive asks the same Microsoft
 * app for Files.Read. Neither can write, move or delete anything. Kestrel keeps a link (`dropbox:/Photos/a.NEF`) and its
 * own previews; the original is read from the service when it is needed and stays where it is.
 */
import { CLOUD_DRIVES, type CloudDriveConfig } from './cloudDrive';
import { PHOTO_EXTENSIONS } from './rawFormats';

export type PhotoSourceKind = 'dropbox' | 'onedrive';
export const PHOTO_SOURCE_KINDS: readonly PhotoSourceKind[] = ['dropbox', 'onedrive'];
export const isPhotoSourceKind = (kind: string): kind is PhotoSourceKind => kind === 'dropbox' || kind === 'onedrive';

export const PHOTO_SOURCES: Record<PhotoSourceKind, CloudDriveConfig> = {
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
};

/** Where tokens for each source are kept (V2's token store, keyed by connection id). */
export const photoSourceConnectionId = (kind: PhotoSourceKind) => `v3-photos-${kind}`;

/** A file or folder in the service, by its path from the top of the account ("/" is the top). */
export interface CloudFolder { name: string; path: string }
export interface CloudPhoto { name: string; path: string; size: number; lastModified: number }
export interface CloudListing { folders: CloudFolder[]; photos: CloudPhoto[]; /** Files here that are not photos InFlight opens. */ others: number; next: string | null }

/** What the service says is at a path now: compared with the recorded size and time before any read. */
export interface CloudStat { size: number; lastModified: number; /** Dropbox `rev` or OneDrive item id: reads ask for exactly this version. */ version: string }

const LINK = /^(dropbox|onedrive):(\/.*)$/;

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

/**
 * V3 Add: sign in to Dropbox or OneDrive and look through folders, or pick photos in Google Drive's own Picker
 * (googleDrivePicker.ts), and open photos where they are (read only). The pure parts are in src/core/cloudPhotoSource.ts. Sign-in is V2's (oauthSession.ts: the desktop app's loopback listener, or
 * the web pop-up), and tokens are kept in V2's token store on this device. Nothing is ever written, moved or deleted in
 * the service: the scopes asked for are read only, and only listing, metadata and download calls are made.
 */
import { isConfigured } from '../core/cloudDrive';
import {
  cloudLink, driveFileId, dropboxArg, GOOGLE_DRIVE_WEB_CLIENT_ENV, isDriveFileId, normalisePath, oneDriveItemUrl, parseCloudLink,
  parseDriveStat, parseDropboxListing, parseDropboxStat, parseOneDriveListing, parseOneDriveStat, photoSourceConnectionId, PHOTO_SOURCES,
  type CloudListing, type CloudPhoto, type CloudStat, type OAuthSourceKind, type PhotoSourceKind,
} from '../core/cloudPhotoSource';
import type { V3LinkedFile } from '../v3/contract';
import { sameFileNow, type V3FileLocation } from '../v3/engine/locations';
import { isDesktopApp, isMobileShell } from './desktopShell';
import { desktopGooglePick, DESKTOP_SECRET_ENV, googleDriveConfigured, PickerClosed, webGooglePick, webGoogleToken } from './googleDrivePicker';
import { forgetNas, nasList, nasRead, nasReady, nasStat } from './nasSource';
import { photoSourcesChanged, photoSourcesVersion, SourceError, subscribePhotoSources } from './photoSourceShared';
import { accessTokenWith, buildSetting, forgetTokens, hasTokens, rememberTokens, signInWith } from './oauthSession';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Why a source cannot be used here, or null when it can (signed in or not). */
export type SourceBlock = 'unregistered' | 'phoneApp';

/** Google Drive's web build uses a Web client (no secret, no refresh); the desktop app its Desktop client and secret. */
const clientId = (kind: OAuthSourceKind) =>
  buildSetting(kind === 'googledrive' && !isDesktopApp() ? GOOGLE_DRIVE_WEB_CLIENT_ENV : PHOTO_SOURCES[kind].clientIdEnv);
/** Google documents a Desktop client's secret as not confidential; it ships in the desktop app only. */
const clientSecret = (kind: OAuthSourceKind) => (kind === 'googledrive' && isDesktopApp() ? buildSetting(DESKTOP_SECRET_ENV) : undefined);

export function photoSourceBlock(kind: PhotoSourceKind): SourceBlock | null {
  // A NAS needs no registration with anyone: only its address, user and password (Settings › Drives).
  if (kind === 'nas') return null;
  if (kind === 'googledrive' ? !googleDriveConfigured() : !isConfigured(clientId(kind))) return 'unregistered';
  // The phone shells have no loopback listener or pop-up yet (as V2): their Files app lists these services instead.
  if (isMobileShell()) return 'phoneApp';
  return null;
}

export const isSignedIn = (kind: PhotoSourceKind) => (kind === 'nas' ? nasReady() : hasTokens(photoSourceConnectionId(kind)));

/** Where a source stands on this device: blocked here, or signed in or out. */
export type PhotoSourceState = SourceBlock | 'signedOut' | 'signedIn';
export const photoSourceState = (kind: PhotoSourceKind): PhotoSourceState => photoSourceBlock(kind) ?? (isSignedIn(kind) ? 'signedIn' : 'signedOut');

export { photoSourcesVersion, subscribePhotoSources, SourceError };
const changed = photoSourcesChanged;

/** Opens the service's own sign-in (the system browser on the desktop app, a pop-up on the web). Call from a click. */
export async function signInToPhotoSource(kind: PhotoSourceKind): Promise<void> {
  // A NAS is connected with its form in Settings › Drives (nasSource.ts connectNas), not a sign-in window.
  if (kind === 'nas') throw new SourceError('signIn', 'Connect the NAS in Settings › Drives.');
  // Google Drive on the web: InFlight's picker page signs in and hands back a token for reading (about an hour).
  const tokens = kind === 'googledrive' && !isDesktopApp()
    ? await webGoogleToken()
    : await signInWith(PHOTO_SOURCES[kind], clientId(kind) ?? '', clientSecret(kind));
  rememberTokens(photoSourceConnectionId(kind), tokens);
  changed();
}

/** Forgets the sign-in on this device. Photos already added stay; reading their originals then asks to sign in again. */
export function signOutOfPhotoSource(kind: PhotoSourceKind): void {
  if (kind === 'nas') { void forgetNas(); return; }
  forgetTokens(photoSourceConnectionId(kind));
  changed();
}

/** The desktop app's own HTTP client has no cross-origin limits; the browser's fetch is used on the web. */
const plainFetch: FetchLike = async (input, init) => (isDesktopApp() ? ((await import('@tauri-apps/plugin-http')).fetch as FetchLike)(input, init) : fetch(input, init));


function sender(kind: OAuthSourceKind, fetchImpl: FetchLike) {
  return async (url: string, init: RequestInit = {}): Promise<Response> => {
    let token: string;
    try { token = await accessTokenWith(photoSourceConnectionId(kind), PHOTO_SOURCES[kind], clientId(kind) ?? '', clientSecret(kind)); } catch (error) {
      throw new SourceError(error instanceof Error && /Could not reach/.test(error.message) ? 'offline' : 'signIn');
    }
    let response: Response;
    try { response = await fetchImpl(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` } }); }
    catch { throw new SourceError('offline'); }
    if (response.status === 401) throw new SourceError('signIn');
    if (response.status === 429 || response.status === 503) throw new SourceError('busy');
    return response;
  };
}

const DRIVE_FILES = 'https://www.googleapis.com/drive/v3/files';

const failed = (response: Response) => new SourceError(response.status === 404 || response.status === 409 ? 'notFound' : 'failed', `HTTP ${response.status}`);

/** At most this many entries are listed from one folder (a calm list; more is said as a count). */
const MAX_LISTED = 5_000;

/** One folder's folders and photos (not the folders inside it). "/" is the top of the account. */
export async function listCloudFolder(kind: PhotoSourceKind, path: string, fetchImpl: FetchLike = plainFetch): Promise<CloudListing> {
  if (kind === 'nas') return nasList(path, fetchImpl);
  if (kind === 'googledrive') throw new SourceError('failed', 'Google Drive photos are picked in Google\'s Picker, not listed.');
  const send = sender(kind, fetchImpl);
  const at = normalisePath(path);
  const all: CloudListing = { folders: [], photos: [], others: 0, next: null };
  const merge = (page: CloudListing) => { all.folders.push(...page.folders); all.photos.push(...page.photos); all.others += page.others; return page.next; };
  if (kind === 'dropbox') {
    const rpc = (endpoint: string, body: unknown) => send(`https://api.dropboxapi.com/2/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let response = await rpc('files/list_folder', { path: at === '/' ? '' : at, recursive: false, limit: 1000 });
    if (!response.ok) throw failed(response);
    let next = merge(parseDropboxListing(await response.json()));
    while (next && all.folders.length + all.photos.length < MAX_LISTED) {
      response = await rpc('files/list_folder/continue', { cursor: next });
      if (!response.ok) throw failed(response);
      next = merge(parseDropboxListing(await response.json()));
    }
  } else {
    let url: string | null = `${oneDriveItemUrl(at, 'children')}?$top=500&$select=name,size,file,folder,lastModifiedDateTime,fileSystemInfo`;
    while (url && all.folders.length + all.photos.length < MAX_LISTED) {
      const response = await send(url);
      if (!response.ok) throw failed(response);
      url = merge(parseOneDriveListing(await response.json(), at));
    }
  }
  const sort = <T extends { name: string }>(list: T[]) => list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  return { folders: sort(all.folders), photos: sort(all.photos), others: all.others, next: null };
}

/** What is at this path in the service now, or null when nothing (or not a file) is there. */
export async function statCloud(kind: PhotoSourceKind, path: string, fetchImpl: FetchLike = plainFetch): Promise<CloudStat | null> {
  if (kind === 'nas') return nasStat(path, fetchImpl);
  const send = sender(kind, fetchImpl);
  if (kind === 'googledrive' && !isDriveFileId(driveFileId(path))) return null;
  const response = kind === 'dropbox'
    ? await send('https://api.dropboxapi.com/2/files/get_metadata', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: normalisePath(path) }) })
    : kind === 'googledrive'
      ? await send(`${DRIVE_FILES}/${encodeURIComponent(driveFileId(path))}?fields=id,size,modifiedTime,mimeType,trashed&supportsAllDrives=true`)
      : await send(`${oneDriveItemUrl(path)}?$select=id,size,file,lastModifiedDateTime,fileSystemInfo`);
  if (response.status === 404 || response.status === 409) return null;
  if (!response.ok) throw failed(response);
  const json = await response.json();
  return kind === 'dropbox' ? parseDropboxStat(json) : kind === 'googledrive' ? parseDriveStat(json) : parseOneDriveStat(json);
}

/** The bytes of exactly this version (Dropbox rev, OneDrive item), all of it or the first `bytes`. */
async function download(kind: PhotoSourceKind, version: CloudStat['version'], bytes: number | null, fetchImpl: FetchLike): Promise<Uint8Array> {
  // A NAS file's version is its path; the size and time were checked just before (cloudLinkedFile).
  if (kind === 'nas') return nasRead(version, bytes, fetchImpl);
  const send = sender(kind, fetchImpl);
  const range: Record<string, string> = bytes === null ? {} : { Range: `bytes=0-${Math.max(0, bytes - 1)}` };
  const response = kind === 'dropbox'
    ? await send('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { 'Dropbox-API-Arg': dropboxArg({ path: `rev:${version}` }), ...range } })
    : kind === 'googledrive'
      ? await send(`${DRIVE_FILES}/${encodeURIComponent(version)}?alt=media&supportsAllDrives=true`, { headers: range })
      : await send(`https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(version)}/content`, { headers: range });
  if (!response.ok) throw failed(response);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * A photo in the service, as the engine opens it: linked, and read only when needed. Before every read the service is
 * asked what is at the path now; a different size or time is refused (never the wrong file), and the read asks for that
 * exact version so a file replaced mid-read is not mixed in.
 */
export function cloudLinkedFile(kind: PhotoSourceKind, photo: CloudPhoto | V3FileLocation, fetchImpl: FetchLike = plainFetch): V3LinkedFile & { location: V3FileLocation } {
  const cloudPath = 'path' in photo && parseCloudLink(photo.path) ? parseCloudLink(photo.path)!.path : photo.path;
  const location: V3FileLocation = { path: cloudLink(kind, cloudPath), name: photo.name, size: photo.size, lastModified: photo.lastModified };
  const current = async () => {
    const now = await statCloud(kind, cloudPath, fetchImpl);
    if (!now || !sameFileNow(location, now)) throw new SourceError('changed', 'The photo in the service differs from the one that was added.');
    return now;
  };
  return {
    ...location, location,
    async read() {
      const now = await current();
      const bytes = await download(kind, now.version, null, fetchImpl);
      if (bytes.byteLength !== location.size) throw new SourceError('changed', 'The photo changed while it was read.');
      return new File([bytes as BlobPart], location.name, { lastModified: location.lastModified });
    },
    async head(bytes) {
      const now = await current();
      const head = await download(kind, now.version, Math.min(bytes, location.size), fetchImpl);
      // A service that ignores Range sends the whole file: only the start is wanted.
      return head.byteLength > bytes ? head.slice(0, bytes) : head;
    },
  };
}

/** A link a project kept, back as a linked file, or null when it is not a cloud link. */
export function cloudLinkedFileFor(location: V3FileLocation): (V3LinkedFile & { location: V3FileLocation }) | null {
  const link = parseCloudLink(location.path);
  return link ? cloudLinkedFile(link.kind, location) : null;
}

/** What is at each kept cloud link now (null where nothing, not signed in, or no connection). */
export async function statCloudLinks(paths: readonly string[]): Promise<({ size: number; lastModified: number } | null)[]> {
  return Promise.all(paths.map(async (path) => {
    const link = parseCloudLink(path);
    if (!link || !isSignedIn(link.kind)) return null;
    try { return await statCloud(link.kind, link.path); } catch { return null; }
  }));
}

/**
 * Add › Open Google Drive: Google's own Picker (googleDrivePicker.ts), then each picked photo as a linked file, its size
 * and time read from Drive. Returns [] when the person closes the Picker. Call from a click.
 */
export async function pickFromGoogleDrive(fetchImpl: FetchLike = plainFetch): Promise<(V3LinkedFile & { location: V3FileLocation })[]> {
  let picked: { id: string; name: string | null }[];
  try {
    if (isDesktopApp()) {
      picked = (await desktopGooglePick()).map((id) => ({ id, name: null }));
    } else {
      const answer = await webGooglePick();
      if (answer.token) { rememberTokens(photoSourceConnectionId('googledrive'), answer.token); changed(); }
      picked = answer.photos.map((photo) => ({ id: photo.id, name: photo.name }));
    }
  } catch (error) {
    if (error instanceof PickerClosed) return [];
    throw new SourceError(error instanceof Error && error.message === 'blocked' ? 'failed' : 'signIn', error instanceof Error ? error.message : 'failed');
  }
  const send = sender('googledrive', fetchImpl);
  const files: (V3LinkedFile & { location: V3FileLocation })[] = [];
  for (const { id, name } of picked) {
    const response = await send(`${DRIVE_FILES}/${encodeURIComponent(id)}?fields=id,name,size,modifiedTime,mimeType,trashed&supportsAllDrives=true`);
    if (!response.ok) continue;
    const json = await response.json() as { name?: string };
    const stat = parseDriveStat(json);
    const fileName = name ?? (typeof json.name === 'string' ? json.name : null);
    if (!stat || !fileName) continue;
    files.push(cloudLinkedFile('googledrive', { name: fileName, path: `/${id}`, size: stat.size, lastModified: stat.lastModified }, fetchImpl));
  }
  return files;
}

/** A current access token for a source's read sign-in (Google Drive's drive.file also covers files InFlight creates). */
export async function sourceAccessToken(kind: OAuthSourceKind): Promise<string> {
  try { return await accessTokenWith(photoSourceConnectionId(kind), PHOTO_SOURCES[kind], clientId(kind) ?? '', clientSecret(kind)); }
  catch (error) { throw new SourceError(error instanceof Error && /Could not reach/.test(error.message) ? 'offline' : 'signIn'); }
}

/**
 * V3 Add › Open NAS: a NAS (Synology, QNAP, Nextcloud, any WebDAV server) as a read-only photo source. Connected once in
 * Settings › Drives with its WebDAV address, a user and a password; then Add lists its folders in the same browser as
 * Dropbox and OneDrive, and photos open where they are (`nas:/Shoots/a.NEF`). Only PROPFIND (list, details) and GET (read)
 * are ever sent: nothing on the NAS is written, moved or deleted.
 *
 * Where things are kept: the address and user on this device; the password in the system keychain in the desktop app
 * (secretStore.ts), and only for this tab in a browser, which the settings say. Plain http is allowed only on the home or
 * office network and Tailscale (V2's rule, `checkWebDavSettings`). In a browser the NAS must also allow this page (CORS)
 * and an https page cannot reach a plain-http NAS; the desktop app needs neither, and the words say so.
 */
import { normalisePath, parseDavListing, parseDavStat, type CloudListing, type CloudStat } from '../core/cloudPhotoSource';
import { isLocalHost } from '../core/storageConnectors';
import { isDesktopApp } from './desktopShell';
import { photoSourcesChanged, SourceError } from './photoSourceShared';
import { hasSystemKeychain, secretStore } from './secretStore';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface NasPlace { url: string; username: string }

const PLACE_KEY = 'inflight.v3.nas';
const SECRET = 'nas.webdav.password' as const;
/** A browser keeps the password for this tab only: secretStore's session copy, read here without waiting. */
const SESSION_KEY = `kestrel.secret.${SECRET}`;

let password: string | null = null;

export function nasPlace(): NasPlace | null {
  try {
    const value = JSON.parse(localStorage.getItem(PLACE_KEY) ?? 'null') as Partial<NasPlace> | null;
    return value && typeof value.url === 'string' && typeof value.username === 'string' ? { url: value.url, username: value.username } : null;
  } catch { return null; }
}

/** Connected and usable now: a saved place, and its password in the keychain (desktop) or this tab (browser). */
export function nasReady(): boolean {
  if (!nasPlace()) return false;
  if (password !== null || hasSystemKeychain()) return true;
  try { return !!sessionStorage.getItem(SESSION_KEY); } catch { return false; }
}

/** Where the password will be kept, for the words beside the form. */
export const nasPasswordPlace = (): 'keychain' | 'session' => (hasSystemKeychain() ? 'keychain' : 'session');

async function currentPassword(): Promise<string> {
  if (password !== null) return password;
  const kept = await secretStore().get(SECRET).catch(() => null);
  if (!kept) throw new SourceError('signIn', 'Connect the NAS again in Settings › Drives.');
  password = kept;
  return kept;
}

const plainFetch: FetchLike = async (input, init) => (isDesktopApp() ? ((await import('@tauri-apps/plugin-http')).fetch as FetchLike)(input, init) : fetch(input, init));
const basic = (username: string, secret: string) => `Basic ${btoa(unescape(encodeURIComponent(`${username}:${secret}`)))}`;

function baseUrl(place: NasPlace): URL {
  return new URL(place.url.endsWith('/') ? place.url : `${place.url}/`);
}
/** The address of a path under the connected folder, each part escaped. */
export function nasUrl(place: NasPlace, path: string): string {
  // "." and ".." are dropped, so no path can climb out of the connected folder.
  const parts = normalisePath(path).split('/').filter((part) => part && part !== '.' && part !== '..').map(encodeURIComponent).join('/');
  return new URL(parts, baseUrl(place)).toString();
}

const PROPS = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/><d:getetag/></d:prop></d:propfind>';

async function send(place: NasPlace, secret: string, method: 'PROPFIND' | 'GET', url: string, headers: Record<string, string>, fetchImpl: FetchLike): Promise<Response> {
  let response: Response;
  try {
    response = await fetchImpl(url, { method, headers: { Authorization: basic(place.username, secret), ...headers }, ...(method === 'PROPFIND' ? { body: PROPS } : {}) });
  } catch { throw new SourceError('offline'); }
  if (response.status === 401 || response.status === 403) throw new SourceError('signIn');
  if (response.status === 429 || response.status === 503) throw new SourceError('busy');
  return response;
}

async function propfind(path: string, depth: '0' | '1', fetchImpl: FetchLike): Promise<Response> {
  const place = nasPlace();
  if (!place) throw new SourceError('signIn');
  return send(place, await currentPassword(), 'PROPFIND', nasUrl(place, path), { Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' }, fetchImpl);
}

/** What is wrong with the form before anything is sent (word keys). Plain http only on the local network or Tailscale. */
export function nasFormProblems(place: NasPlace, secret: string): NasProblem[] {
  const problems: NasProblem[] = [];
  try {
    const url = new URL(place.url.trim());
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost(url.hostname))) problems.push('nasErrInsecure');
  } catch { problems.push('nasErrAddress'); }
  if (!place.username.trim()) problems.push('nasErrUser');
  if (!secret) problems.push('nasErrPassword');
  return problems;
}

export type NasProblem = 'nasErrAddress' | 'nasErrInsecure' | 'nasErrUser' | 'nasErrPassword' | 'nasErrLogin' | 'nasErrReach'
  | 'nasErrReachBrowser' | 'nasErrFolder' | 'nasErrNotDav' | 'nasErrOther';

/** Try the address, user and password; save them only if the NAS answers. Returns what is wrong (word keys), or []. */
export async function connectNas(place: NasPlace, secret: string, fetchImpl: FetchLike = plainFetch): Promise<NasProblem[]> {
  const clean = { url: place.url.trim(), username: place.username.trim() };
  const problems = nasFormProblems(clean, secret);
  if (problems.length > 0) return problems;
  let response: Response;
  try { response = await send(clean, secret, 'PROPFIND', baseUrl(clean).toString(), { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }, fetchImpl); }
  catch (error) {
    if (error instanceof SourceError && error.reason === 'signIn') return ['nasErrLogin'];
    return [isDesktopApp() ? 'nasErrReach' : 'nasErrReachBrowser'];
  }
  if (response.status === 404) return ['nasErrFolder'];
  if (response.status === 405 || response.status === 501) return ['nasErrNotDav'];
  if (!response.ok && response.status !== 207) return ['nasErrOther'];
  try { localStorage.setItem(PLACE_KEY, JSON.stringify(clean)); } catch { /* this session only */ }
  await secretStore().set(SECRET, secret).catch(() => undefined);
  password = secret;
  photoSourcesChanged();
  return [];
}

/** Forget the NAS on this device (address, user and password). Photos already added stay. */
export async function forgetNas(): Promise<void> {
  try { localStorage.removeItem(PLACE_KEY); } catch { /* nothing kept */ }
  password = null;
  await secretStore().delete(SECRET).catch(() => undefined);
  photoSourcesChanged();
}

const failed = (response: Response) => new SourceError(response.status === 404 ? 'notFound' : 'failed', `HTTP ${response.status}`);

export async function nasList(path: string, fetchImpl: FetchLike = plainFetch): Promise<CloudListing> {
  const response = await propfind(path, '1', fetchImpl);
  if (!response.ok && response.status !== 207) throw failed(response);
  return parseDavListing(await response.text(), baseUrl(nasPlace()!).pathname, path);
}

export async function nasStat(path: string, fetchImpl: FetchLike = plainFetch): Promise<CloudStat | null> {
  const response = await propfind(path, '0', fetchImpl);
  if (response.status === 404) return null;
  if (!response.ok && response.status !== 207) throw failed(response);
  return parseDavStat(await response.text(), path);
}

/** The bytes of the file at this path, all of it or the first `bytes`. */
export async function nasRead(path: string, bytes: number | null, fetchImpl: FetchLike = plainFetch): Promise<Uint8Array> {
  const place = nasPlace();
  if (!place) throw new SourceError('signIn');
  const range: Record<string, string> = bytes === null ? {} : { Range: `bytes=0-${Math.max(0, bytes - 1)}` };
  const response = await send(place, await currentPassword(), 'GET', nasUrl(place, path), range, fetchImpl);
  if (!response.ok) throw failed(response);
  return new Uint8Array(await response.arrayBuffer());
}

/** For tests: forget the password held in memory. */
export function resetNasForTests(): void { password = null; }

/**
 * One request to the connected NAS with its login, for Copy to (driveWriter.ts): MKCOL, PROPFIND, PUT with
 * If-None-Match: * (never an overwrite) and GET for the read-back. Reading for Add stays PROPFIND and GET only.
 */
export async function nasRequest(method: 'MKCOL' | 'PROPFIND' | 'PUT' | 'GET', path: string, init: { headers?: Record<string, string>; body?: Blob } = {}, fetchImpl: FetchLike = plainFetch): Promise<Response> {
  const place = nasPlace();
  if (!place) throw new SourceError('signIn');
  const secret = await currentPassword();
  let response: Response;
  try {
    response = await fetchImpl(nasUrl(place, path) + (method === 'MKCOL' ? '/' : ''), {
      method, headers: { Authorization: basic(place.username, secret), ...init.headers }, ...(init.body ? { body: init.body } : {}),
    });
  } catch { throw new SourceError('offline'); }
  if (response.status === 401 || response.status === 403) throw new SourceError('signIn');
  return response;
}

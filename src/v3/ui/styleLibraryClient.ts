/**
 * The Styles Library from the app (owner, 1 Dec 2026): read the reviewed list, keep a copy for offline use, and share
 * one of your own styles after you agreed to (src/core/sharedStyles.ts says exactly what is sent).
 *
 * Offline first: the list is kept on this device after each successful read, so the Library still shows its styles
 * with no network and says when it could not reach the service. Nothing here runs until the person opens the Library
 * section of Styles; nothing is ever sent without the Share step's own agreement.
 *
 * The service is the control plane (VITE_KESTREL_CONTROL_PLANE_URL). VITE_KESTREL_STYLE_LIBRARY_URL can point the
 * Library alone somewhere else (the browser tests answer it themselves); with neither, the Library is not offered.
 */
import { parseControlPlaneUrl } from '../../core/licenceOnline';
import { parseLibraryList, serialiseLibraryList, shareRequest, type LibraryList } from '../../core/sharedStyles';
import type { Style } from '../../core/styles';
import { defaultTransport, type ShareTransport } from './editLearningShare';

const CACHE_KEY = 'kestrel.v3.styles.library';
const env = import.meta.env as Record<string, string | undefined> | undefined;
const BASE = parseControlPlaneUrl(env?.VITE_KESTREL_STYLE_LIBRARY_URL) ?? parseControlPlaneUrl(env?.VITE_KESTREL_CONTROL_PLANE_URL);

/** This build knows where the Library is (without it, the Library section says it is not part of this build). */
export const libraryConfigured = () => BASE !== null;

const read = (): string | null => { try { return localStorage.getItem(CACHE_KEY); } catch { return null; } };
const write = (text: string) => { try { localStorage.setItem(CACHE_KEY, text); } catch { /* storage off: this session only */ } };

/** The copy kept on this device, or null. */
export const cachedLibrary = (): LibraryList | null => { const t = read(); return t ? parseLibraryList(t) : null; };

export type LibraryRead =
  | { state: 'fresh'; list: LibraryList }
  /** Could not reach the service (offline, or it did not answer): the kept copy, when there is one. */
  | { state: 'offline'; list: LibraryList | null }
  /** The service answered but has no Library (not switched on there). */
  | { state: 'unavailable' }
  /** This build has no Library address. */
  | { state: 'not-configured' };

/** Read the reviewed list. Never throws: every failure is a calm state the panel can say in words. */
export async function readLibrary(fetcher: typeof fetch = (input, init) => fetch(input, init)): Promise<LibraryRead> {
  if (!BASE) return { state: 'not-configured' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { state: 'offline', list: cachedLibrary() };
  try {
    const response = await fetcher(`${BASE}/v1/styles/library`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) return { state: 'offline', list: cachedLibrary() };
    const list = parseLibraryList(await response.json().catch(() => null));
    if (!list) return { state: 'offline', list: cachedLibrary() };
    if (!list.available) return { state: 'unavailable' };
    write(serialiseLibraryList(list));
    return { state: 'fresh', list };
  } catch {
    return { state: 'offline', list: cachedLibrary() };
  }
}

export type ShareResult = 'sent' | 'signed-out' | 'offline' | 'unavailable' | 'full' | 'busy' | 'refused' | 'failed';

/** Share one style (the person already agreed on the Share step). Never throws. `id` is the Library's, to withdraw it. */
export async function shareToLibrary(style: Style, transport: ShareTransport = libraryTransport()): Promise<{ result: ShareResult; id?: string }> {
  const body = shareRequest(style);
  if (!body) return { result: 'refused' };
  if (!BASE) return { result: 'unavailable' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { result: 'offline' };
  try {
    const token = await transport.session();
    if (!token) return { result: 'signed-out' };
    const answer = await transport.post('/v1/styles/library', token, body);
    const id = (answer.body as { id?: unknown } | null)?.id;
    if (answer.status === 200) return { result: 'sent', ...(typeof id === 'string' && /^[a-f0-9]{24}$/.test(id) ? { id } : {}) };
    if (answer.status === 503) return { result: 'unavailable' };
    if (answer.status === 409) return { result: 'full' };
    if (answer.status === 429) return { result: 'busy' };
    if (answer.status === 400) return { result: 'refused' };
    return { result: 'failed' };
  } catch {
    return { result: 'offline' };
  }
}

export type WithdrawResult = 'withdrawn' | 'signed-out' | 'offline' | 'failed';

/** Withdraw a style you shared: the Library deletes it (a style already gone counts as withdrawn). Never throws. */
export async function withdrawFromLibrary(libraryId: string, transport: ShareTransport = libraryTransport()): Promise<WithdrawResult> {
  if (!BASE || !/^[a-f0-9]{24}$/.test(libraryId)) return 'failed';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  try {
    const token = await transport.session();
    if (!token) return 'signed-out';
    const answer = await transport.post('/v1/me/styles/library/withdraw', token, { id: libraryId });
    return answer.status === 200 || answer.status === 404 ? 'withdrawn' : 'failed';
  } catch {
    return 'offline';
  }
}

// ------------------------------------------------------------------ which of my styles I shared (this device only)

const SHARED_KEY = 'kestrel.v3.styles.shared';
/** My style's id → the Library's id for it, so it can be withdrawn later. */
export function sharedIds(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SHARED_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && /^[a-f0-9]{24}$/.test(e[1])));
  } catch { return {}; }
}
export function setSharedId(mineId: string, libraryId: string | null) {
  const next = sharedIds();
  if (libraryId) next[mineId] = libraryId; else delete next[mineId];
  try { localStorage.setItem(SHARED_KEY, JSON.stringify(next)); } catch { /* this session only */ }
}

/** The sign-in session of the control plane, posting to the Library's address. */
function libraryTransport(): ShareTransport {
  return {
    session: () => defaultTransport.session(),
    async post(path, token, body) {
      const response = await fetch(`${BASE}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
      });
      return { status: response.status, body: await response.json().catch(() => null) };
    },
  };
}

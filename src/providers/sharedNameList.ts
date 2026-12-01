/**
 * The shared camera and lens name list (Settings › Auto Correct), downloaded from InFlight's Firestore document
 * `nameLists/shared` and kept on this device (src/core/nameLibrary.ts).
 *
 * - Download only. The request is a plain GET with no identifier, cookies or referrer: nothing about the person's
 *   cameras, lenses or photos is ever sent. Builds without an address (VITE_KESTREL_NAME_LIST_URL) make no request.
 * - At most once a day on its own, only when online; "Check for updates" asks now.
 * - A newer list replaces the kept one; an older or broken one is ignored. The person's own changes are kept elsewhere
 *   (src/v2/ui/utils/nameRules.ts) and are never touched by a download.
 * - Works offline with the last list downloaded, or the built-in names when none ever was.
 */
import { isNewerList, parseFirestoreNameList, parseNameList, parseSeenNames, rememberNames, type SeenName, type SharedNameList } from '../core/nameLibrary';

export const SHARED_NAMES_KEY = 'inflight.nameList.shared.v1';
export const SEEN_NAMES_KEY = 'inflight.nameList.seen.v1';
export const SHARED_NAMES_EVENT = 'inflight:shared-names';
export const SHARED_NAMES_REFRESH_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 8_000;

export type CheckResult = 'updated' | 'same' | 'offline' | 'not-set-up' | 'failed';

interface Kept { fetchedAtMs: number; list: unknown }

const store = (): Storage | null => { try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; } };

/** The list's address in this build: an https address (or a local one for tests), else none. */
export function nameListUrl(raw: string | undefined = import.meta.env?.VITE_KESTREL_NAME_LIST_URL): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol === 'https:' || (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost'))) return url.toString();
  } catch { /* not an address */ }
  return null;
}

function readKept(): Kept | null {
  try {
    const kept = JSON.parse(store()?.getItem(SHARED_NAMES_KEY) ?? 'null') as Kept | null;
    return kept && typeof kept.fetchedAtMs === 'number' ? kept : null;
  } catch { return null; }
}

/** The last list downloaded to this device, checked again; null when there is none. */
export function keptNameList(): SharedNameList | null {
  return parseNameList(readKept()?.list);
}

function announce() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SHARED_NAMES_EVENT));
}

export interface CheckOptions {
  /** Ask now ("Check for updates"), even if the kept copy is less than a day old. */
  now?: boolean;
  url?: string | null;
  fetch?: typeof fetch;
  online?: () => boolean;
  clock?: () => number;
}

/** Downloads the shared list when due (or now), keeping it only when it is newer. Never throws. */
export async function checkSharedNames(options: CheckOptions = {}): Promise<CheckResult> {
  const url = options.url === undefined ? nameListUrl() : options.url;
  if (!url) return 'not-set-up';
  const online = options.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  if (!online()) return 'offline';
  const clock = options.clock ?? Date.now;
  const kept = readKept();
  if (!options.now && kept && clock() - kept.fetchedAtMs < SHARED_NAMES_REFRESH_MS) return 'same';
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
  try {
    const response = await doFetch(url, {
      method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller?.signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return 'failed';
    const list = parseFirestoreNameList(await response.json());
    if (!list) return 'failed';
    const current = keptNameList();
    const newer = isNewerList(list, current);
    try { store()?.setItem(SHARED_NAMES_KEY, JSON.stringify({ fetchedAtMs: clock(), list: newer ? list : current } satisfies Kept)); } catch { /* used for now, not kept */ }
    if (!newer) return 'same';
    announce();
    return 'updated';
  } catch {
    return 'failed';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// --- Names seen in the person's photos (kept on this device only, never sent) -----------------------------------------

export function seenNames(): SeenName[] {
  try { return parseSeenNames(JSON.parse(store()?.getItem(SEEN_NAMES_KEY) ?? '[]')); } catch { return []; }
}

/** Adds names found in photos to the ones remembered here. Returns true when any was new. */
export function rememberSeenNames(found: readonly SeenName[]): boolean {
  if (found.length === 0) return false;
  const kept = seenNames();
  const next = rememberNames(kept, found);
  if (next === kept) return false;
  try { store()?.setItem(SEEN_NAMES_KEY, JSON.stringify(next)); } catch { /* shown for now, not kept */ }
  announce();
  return true;
}

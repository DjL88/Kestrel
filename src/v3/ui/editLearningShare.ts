/**
 * "Help improve automatic edits" (off by default): with the person signed in and their consent given, the edit history
 * records (numbers and fixed words, see src/core/editLearning.ts) go to the control plane's `POST /v1/learning/auto-edit`
 * in batches of 50. Changed records wait in a small queue of device keys (localStorage), so sharing works after being
 * offline. Withdrawing calls the consent route with `false`, which deletes everything shared, and empties the queue.
 * Nothing here runs unless the switch is on; nothing is ever sent about a photo itself.
 */
import { parseControlPlaneUrl } from '../../core/licenceOnline';
import type { EditRecord } from '../../core/editLearning';
import { historyEntry, learningSwitches, setLearningSwitches, type HistoryEntry } from './editHistory';

const QUEUE_KEY = 'inflight.v3.learning.queue';
export const BATCH_MAX = 50;
const SEND_EVERY_MS = 2 * 60_000;

/** What one record looks like on the wire: the record, its random ref, and nothing else. */
export interface WireRecord {
  ref: string; action: EditRecord['action']; proposal: EditRecord['proposal']; final: EditRecord['final']; tuning: EditRecord['proposal'] | null;
  camera: EditRecord['camera']; lens: string | null; iso: number | null; shutter: string | null; subjectKind: string | null; scene: string | null; backdrop: string;
  strength: number; appVersion: string;
}

export function toWire(entry: HistoryEntry): WireRecord {
  const r = entry.record;
  return {
    ref: entry.ref, action: r.action, proposal: r.proposal, final: r.final, tuning: r.tuning ?? null, camera: r.camera, lens: r.lens,
    iso: r.iso, shutter: r.shutter, subjectKind: r.subjectKind, scene: r.scene, backdrop: r.backdrop, strength: r.strength, appVersion: r.appVersion,
  };
}

// ------------------------------------------------------------------ the queue (device keys only)

const local = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
let queue: string[] | null = null;
function readQueue(): string[] {
  if (queue) return queue;
  try {
    const raw = JSON.parse(local()?.getItem(QUEUE_KEY) ?? '[]') as unknown;
    queue = Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string' && /^[0-9a-f]{16}$/.test(k)).slice(-5000) : [];
  } catch { queue = []; }
  return queue;
}
function saveQueue(next: string[]) {
  queue = next;
  try { local()?.setItem(QUEUE_KEY, JSON.stringify(next)); } catch { /* this window only */ }
}
export const queuedCount = () => readQueue().length;

/** A record changed: share it next time (only when sharing is on). */
export function queueShare(key: string) {
  if (!learningSwitches().shareEdits) return;
  const q = readQueue().filter((k) => k !== key);
  q.push(key);
  saveQueue(q);
}

// ------------------------------------------------------------------ talking to the control plane

export interface ShareTransport {
  /** A short-lived session for the signed-in account, or null when nobody is signed in or there is no server. */
  session(): Promise<string | null>;
  post(path: string, token: string, body: unknown): Promise<{ status: number; body: unknown }>;
}

const CONTROL_PLANE = parseControlPlaneUrl(import.meta.env?.VITE_KESTREL_CONTROL_PLANE_URL);
/** This build talks to a control plane at all (without one, sharing is never offered). */
export const sharingAvailable = () => CONTROL_PLANE !== null;

let statusAsked: Promise<boolean> | null = null;
/**
 * Whether the service says sharing is switched on (`GET /v1/learning/status`: storage approved and the owner's switch on).
 * Asked once per visit; offline, refused or anything unexpected counts as not available, so the option stays hidden.
 * Offline it is not asked at all (nothing is tried that cannot work), and it is asked when Settings next opens online.
 */
export function sharingSwitchedOn(
  fetcher: typeof fetch = (input, init) => fetch(input, init),
  online = typeof navigator === 'undefined' || navigator.onLine !== false,
): Promise<boolean> {
  if (!online || !CONTROL_PLANE) return Promise.resolve(false);
  statusAsked ??= fetcher(`${CONTROL_PLANE}/v1/learning/status`, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
    .then(async (response) => response.ok && (await response.json().catch(() => null) as { available?: unknown } | null)?.available === true)
    .catch(() => { statusAsked = null; return false; });
  return statusAsked;
}

/** The app's own transport: the Firebase sign-in swapped for a control-plane session (never stored). */
export const defaultTransport: ShareTransport = {
  async session() {
    if (!CONTROL_PLANE) return null;
    const { firebaseAuth } = await import('../../providers/firebaseAuth');
    const idToken = await firebaseAuth.idToken().catch(() => null);
    if (!idToken) return null;
    const response = await fetch(`${CONTROL_PLANE}/v1/auth/firebase`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential: idToken }),
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    const body = await response.json().catch(() => null) as { accessToken?: unknown } | null;
    return response.ok && typeof body?.accessToken === 'string' ? body.accessToken : null;
  },
  async post(path, token, body) {
    const response = await fetch(`${CONTROL_PLANE}${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  },
};

export type ShareOutcome = 'sent' | 'nothing' | 'offline' | 'signed-out' | 'refused' | 'failed';

/** Turn sharing on or off. On: the account's consent first, then everything kept so far is queued. Off: delete what was shared. */
export async function setSharing(on: boolean, allKeys: readonly string[], transport: ShareTransport = defaultTransport): Promise<'ok' | 'signed-out' | 'unavailable' | 'failed'> {
  try {
    const token = await transport.session();
    if (!token) return 'signed-out';
    const answer = await transport.post('/v1/me/learning-consent', token, { consent: on });
    if (answer.status === 503) return 'unavailable';
    if (answer.status !== 200) return 'failed';
    setLearningSwitches({ shareEdits: on });
    saveQueue(on ? [...allKeys] : []);
    return 'ok';
  } catch {
    return 'failed';
  }
}

/** Send what is queued, a batch at a time. Records sent are taken off the queue; anything refused stays for later. */
export async function sendQueued(transport: ShareTransport = defaultTransport, online = typeof navigator === 'undefined' || navigator.onLine !== false): Promise<ShareOutcome> {
  if (!learningSwitches().shareEdits) return 'nothing';
  const keys = readQueue();
  if (!keys.length) return 'nothing';
  if (!online) return 'offline';
  try {
    const token = await transport.session();
    if (!token) return 'signed-out';
    let rest = [...keys];
    while (rest.length) {
      const batch = rest.slice(0, BATCH_MAX);
      const records = batch.map((key) => historyEntry(key)).filter((e): e is HistoryEntry => e !== null).map(toWire);
      if (records.length) {
        const answer = await transport.post('/v1/learning/auto-edit', token, { records });
        if (answer.status === 403 || answer.status === 503) return 'refused';
        if (answer.status !== 200) return 'failed';
      }
      rest = rest.slice(batch.length);
      saveQueue(readQueue().filter((k) => !batch.includes(k)));
    }
    return 'sent';
  } catch {
    return 'failed';
  }
}

/** While the app is open: send now and then every two minutes, and when the device comes back online. */
export function startSharing(transport: ShareTransport = defaultTransport): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const go = () => { void sendQueued(transport); };
  const timer = setInterval(go, SEND_EVERY_MS);
  window.addEventListener('online', go);
  go();
  return () => { clearInterval(timer); window.removeEventListener('online', go); };
}

/** For tests. */
export const resetShareQueueForTests = () => { queue = null; };

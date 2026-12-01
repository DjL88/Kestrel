/**
 * The app's side of "Your drives and projects on your other devices" (Pro; server: services/control-plane/src/routesSync.ts).
 * Off until the person switches it on in Settings › Account, and only while signed in. What may be kept is decided by
 * src/core/accountSync.ts on both sides; this file only sends and fetches.
 *
 * Offline first: changes wait in a small outbox on this device (which projects changed, and whether the drives did; the
 * records themselves are built when sending) and go when the app is online and signed in. Nothing is ever sent while the
 * switch is off. "Stop syncing and delete" removes the copy kept with the account and leaves this device untouched.
 */
import { parseControlPlaneUrl } from '../core/licenceOnline';
import { SYNC_LIMITS, type SyncPhoto, type SyncProject, type SyncSetup } from '../core/accountSync';

export interface SyncTransport {
  /** A short-lived session for the signed-in account, or null when nobody is signed in or there is no server. */
  session(): Promise<string | null>;
  request(method: 'GET' | 'POST', path: string, token: string, body?: unknown): Promise<{ status: number; body: unknown }>;
}

const CONTROL_PLANE = parseControlPlaneUrl(import.meta.env?.VITE_KESTREL_CONTROL_PLANE_URL);
export const syncPossible = () => CONTROL_PLANE !== null;

export const defaultSyncTransport: SyncTransport = {
  async session() {
    if (!CONTROL_PLANE) return null;
    // The same Firebase-to-session swap as Learning from your edits; never stored.
    const { defaultTransport } = await import('../v3/ui/editLearningShare');
    return defaultTransport.session();
  },
  async request(method, path, token, body) {
    const response = await fetch(`${CONTROL_PLANE}${path}`, {
      method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  },
};

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const ON_KEY = 'inflight.v3.sync.on';
const OUTBOX_KEY = 'inflight.v3.sync.outbox';
const LAST_KEY = 'inflight.v3.sync.last';

export function syncOn(store: Store | null = local()): boolean { try { return store?.getItem(ON_KEY) === '1'; } catch { return false; } }
export function setSyncOn(on: boolean, store: Store | null = local()): void {
  try { if (on) store?.setItem(ON_KEY, '1'); else { store?.removeItem(ON_KEY); store?.removeItem(OUTBOX_KEY); } } catch { /* this session only */ }
}
export function lastSynced(store: Store | null = local()): number | null {
  try { const v = Number(store?.getItem(LAST_KEY)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}

export interface Outbox { setup: boolean; projects: string[] }
export function readOutbox(store: Store | null = local()): Outbox {
  try {
    const v = JSON.parse(store?.getItem(OUTBOX_KEY) ?? 'null') as Partial<Outbox> | null;
    return { setup: v?.setup === true, projects: Array.isArray(v?.projects) ? v!.projects.filter((id): id is string => typeof id === 'string').slice(0, 500) : [] };
  } catch { return { setup: false, projects: [] }; }
}
function writeOutbox(box: Outbox, store: Store | null = local()) { try { store?.setItem(OUTBOX_KEY, JSON.stringify(box)); } catch { /* sent next time the app runs */ } }

/** Mark something to send. Does nothing while the switch is off. */
export function queueSync(change: { setup?: boolean; projects?: readonly string[] }, store: Store | null = local()): void {
  if (!syncOn(store)) return;
  const box = readOutbox(store);
  writeOutbox({ setup: box.setup || change.setup === true, projects: [...new Set([...box.projects, ...(change.projects ?? [])])] }, store);
}

/** Where the account stands: available and Pro, Pro needed, not offered by this server, signed out, or offline. */
export type SyncStanding = 'ready' | 'notPro' | 'unavailable' | 'signedOut' | 'offline';
export interface Pulled { setup: SyncSetup | null; projects: SyncProject[] }

const standing = (status: number): SyncStanding | null =>
  status === 200 ? 'ready' : status === 403 ? 'notPro' : status === 401 ? 'signedOut' : status === 503 || status === 404 ? 'unavailable' : null;

/** Ask the account where it stands, and what is kept (when it is ready). Safe to call with the switch off: nothing is sent. */
export async function pullSync(transport: SyncTransport = defaultSyncTransport, online = navigator.onLine !== false): Promise<{ standing: SyncStanding; pulled: Pulled | null }> {
  if (!CONTROL_PLANE && transport === defaultSyncTransport) return { standing: 'unavailable', pulled: null };
  if (!online) return { standing: 'offline', pulled: null };
  try {
    const token = await transport.session();
    if (!token) return { standing: 'signedOut', pulled: null };
    const answer = await transport.request('GET', '/v1/sync', token);
    const s = standing(answer.status) ?? 'unavailable';
    return { standing: s, pulled: s === 'ready' ? (answer.body as Pulled) : null };
  } catch { return { standing: 'offline', pulled: null }; }
}

/**
 * Send what waits in the outbox. `build` makes each record now (the drives connected here; a project's title, counts
 * and photo locations), or null when the project is gone. Anything not sent stays for next time.
 */
export async function flushSync(
  build: {
    setup(): SyncSetup | Omit<SyncSetup, 'updatedAtMs'>;
    project(id: string): Promise<SyncProject | null>;
    /** The project's photo choices changed since last sent, and what to remember once they are kept. */
    photos?(id: string): Promise<{ photos: SyncPhoto[]; commit(): Promise<void> | void }>;
  },
  transport: SyncTransport = defaultSyncTransport,
  online = navigator.onLine !== false,
  store: Store | null = local(),
  now = Date.now(),
): Promise<'sent' | 'nothing' | 'offline' | SyncStanding | 'failed'> {
  if (!syncOn(store)) return 'nothing';
  const box = readOutbox(store);
  if (!box.setup && !box.projects.length) return 'nothing';
  if (!online) return 'offline';
  try {
    const token = await transport.session();
    if (!token) return 'signedOut';
    if (box.setup) {
      const answer = await transport.request('POST', '/v1/sync/setup', token, build.setup());
      if (answer.status !== 200) return standing(answer.status) ?? 'failed';
      box.setup = false;
      writeOutbox(box, store);
    }
    for (const id of [...box.projects]) {
      const project = await build.project(id);
      if (project) {
        const answer = await transport.request('POST', `/v1/sync/projects/${encodeURIComponent(id)}`, token, project);
        if (answer.status !== 200 && answer.status !== 400) return standing(answer.status) ?? 'failed';
        const changed = answer.status === 200 && build.photos ? await build.photos(id) : null;
        if (changed && changed.photos.length) {
          for (let at = 0; at < changed.photos.length; at += SYNC_LIMITS.photosPerRequest) {
            const sent = await transport.request('POST', `/v1/sync/projects/${encodeURIComponent(id)}/photos`, token, { photos: changed.photos.slice(at, at + SYNC_LIMITS.photosPerRequest) });
            if (sent.status !== 200) return standing(sent.status) ?? 'failed';
          }
          await changed.commit();
        }
      } else {
        const answer = await transport.request('POST', `/v1/sync/projects/${encodeURIComponent(id)}/delete`, token);
        if (answer.status !== 200) return standing(answer.status) ?? 'failed';
      }
      box.projects = box.projects.filter((p) => p !== id);
      writeOutbox(box, store);
    }
    try { store?.setItem(LAST_KEY, String(now)); } catch { /* shown as not yet */ }
    return 'sent';
  } catch { return 'offline'; }
}

/** "Stop syncing and delete": the copy kept with the account goes, this device keeps everything, and the switch goes off. */
export async function stopSyncAndDelete(transport: SyncTransport = defaultSyncTransport, store: Store | null = local()): Promise<'ok' | 'signedOut' | 'failed'> {
  try {
    const token = await transport.session();
    if (!token) return 'signedOut';
    const answer = await transport.request('POST', '/v1/sync/delete', token);
    if (answer.status !== 200) return 'failed';
    setSyncOn(false, store);
    try { store?.removeItem(LAST_KEY); } catch { /* nothing kept */ }
    return 'ok';
  } catch { return 'failed'; }
}

/** One project's photo choices changed on other devices after `since` (0 for all), or null when they could not be fetched. */
export async function pullPhotos(projectId: string, since: number, transport: SyncTransport = defaultSyncTransport): Promise<SyncPhoto[] | null> {
  try {
    const token = await transport.session();
    if (!token) return null;
    const answer = await transport.request('GET', `/v1/sync/projects/${encodeURIComponent(projectId)}/photos?since=${Math.max(0, Math.floor(since))}`, token);
    return answer.status === 200 ? ((answer.body as { photos?: SyncPhoto[] } | null)?.photos ?? []) : null;
  } catch { return null; }
}

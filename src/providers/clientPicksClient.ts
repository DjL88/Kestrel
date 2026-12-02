/**
 * Send to a client for picks, the app's calls (server: services/control-plane/src/routesMeGalleries.ts). Only previews go
 * (made on this device; originals never leave it), and only after the person agreed for exactly these photos. Uses the
 * same Firebase-to-session swap as Learning from your edits; nothing is stored here.
 */
import { parseControlPlaneUrl } from '../core/licenceOnline';
import type { GalleryFeedbackEvent } from '../core/galleryFeedback';
import { sha256Hex } from '../core/sha256';

const CONTROL_PLANE = parseControlPlaneUrl(import.meta.env?.VITE_KESTREL_CONTROL_PLANE_URL);

export interface PicksTransport {
  /** A short-lived session for the signed-in account, or null when nobody is signed in or there is no server. */
  session(): Promise<string | null>;
  request(method: 'GET' | 'POST', path: string, token: string, body?: unknown): Promise<{ status: number; body: unknown }>;
}
type SyncTransport = PicksTransport;

export const defaultPicksTransport: SyncTransport = {
  async session() {
    if (!CONTROL_PLANE) return null;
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

export type PicksStanding = 'hidden' | 'notPro' | 'ready' | 'offline';

/** Whether to offer it here: hidden with no server, signed out or switched off; Pro needed; or ready. */
export async function clientPicksStanding(transport: SyncTransport = defaultPicksTransport, online = navigator.onLine !== false): Promise<PicksStanding> {
  if (!CONTROL_PLANE && transport === defaultPicksTransport) return 'hidden';
  if (!online) return 'offline';
  try {
    const token = await transport.session();
    if (!token) return 'hidden';
    const answer = await transport.request('GET', '/v1/me/galleries/status', token);
    const body = answer.body as { available?: boolean; pro?: boolean } | null;
    if (answer.status !== 200 || !body?.available) return 'hidden';
    return body.pro ? 'ready' : 'notPro';
  } catch { return 'offline'; }
}

export interface ClientPhoto { id: string; preview: Blob; thumb: Blob | null }
export interface SentLink { galleryId: string; linkToken: string; expiresAtMs: number; published: number }
export interface LinkSummary { galleryId: string; name: string; expiresAtMs: number; photos: number; published: number; photoIds?: string[] }

export class PicksError extends Error {
  constructor(readonly reason: 'signedOut' | 'notPro' | 'off' | 'storage' | 'offline' | 'failed') { super(reason); }
}
const reasonOf = (status: number): PicksError['reason'] => (status === 401 ? 'signedOut' : status === 403 ? 'notPro' : status === 503 ? 'off' : status === 402 ? 'storage' : 'failed');

type Put = (url: string, blob: Blob) => Promise<boolean>;
const defaultPut: Put = async (url, blob) => (await fetch(url, { method: 'PUT', body: blob, headers: { 'content-type': 'image/jpeg', 'x-goog-content-length-range': `0,${blob.size}` }, credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => null))?.ok === true;

/**
 * Make the link, then upload each photo's small filmstrip picture and preview and mark it sent. A photo that fails is
 * reported and the rest carry on; the link shows only what was sent.
 */
export async function sendToClient(
  request: { name: string; days: number; allowFavourites: boolean; allowApproval: boolean; password?: string },
  photos: AsyncIterable<ClientPhoto> | Iterable<ClientPhoto>,
  ids: readonly string[],
  onProgress: (done: number, total: number) => void,
  transport: SyncTransport = defaultPicksTransport,
  put: Put = defaultPut,
): Promise<SentLink & { failed: string[] }> {
  const token = await transport.session().catch(() => null);
  if (!token) throw new PicksError('signedOut');
  let made: { status: number; body: unknown };
  try { made = await transport.request('POST', '/v1/me/galleries', token, { name: request.name, photoIds: ids, days: request.days, allowFavourites: request.allowFavourites, allowApproval: request.allowApproval, ...(request.password ? { password: request.password } : {}) }); }
  catch { throw new PicksError('offline'); }
  if (made.status !== 200) throw new PicksError(reasonOf(made.status));
  const link = made.body as { galleryId: string; linkToken: string; expiresAtMs: number };
  const g = encodeURIComponent(link.galleryId);
  let published = 0;
  const failed: string[] = [];
  let done = 0;
  for await (const photo of photos) {
    try {
      const at = `/v1/me/galleries/${g}/photos/${encodeURIComponent(photo.id)}`;
      if (photo.thumb) {
        const signed = await transport.request('POST', `${at}/upload-url`, token, { sha256: await sha256Hex(new Uint8Array(await photo.thumb.arrayBuffer())), bytes: photo.thumb.size, variant: 'thumb' });
        if (signed.status === 402) throw new PicksError('storage');
        if (signed.status !== 200 || !(await put(String((signed.body as { uploadUrl: string }).uploadUrl), photo.thumb))) throw new PicksError('failed');
      }
      const signed = await transport.request('POST', `${at}/upload-url`, token, { sha256: await sha256Hex(new Uint8Array(await photo.preview.arrayBuffer())), bytes: photo.preview.size });
      if (signed.status === 402) throw new PicksError('storage');
      if (signed.status !== 200 || !(await put(String((signed.body as { uploadUrl: string }).uploadUrl), photo.preview))) throw new PicksError('failed');
      const committed = await transport.request('POST', `${at}/commit`, token);
      if (committed.status !== 200) throw new PicksError('failed');
      published += 1;
    } catch (error) {
      if (error instanceof PicksError && error.reason === 'storage') throw error;
      failed.push(photo.id);
    }
    done += 1;
    onProgress(done, ids.length);
  }
  return { ...link, published, failed };
}

export async function listLinks(transport: SyncTransport = defaultPicksTransport): Promise<LinkSummary[]> {
  const token = await transport.session().catch(() => null);
  if (!token) return [];
  const answer = await transport.request('GET', '/v1/me/galleries', token).catch(() => null);
  return answer?.status === 200 ? ((answer.body as { galleries?: LinkSummary[] } | null)?.galleries ?? []) : [];
}

export async function closeLink(galleryId: string, transport: SyncTransport = defaultPicksTransport): Promise<boolean> {
  const token = await transport.session().catch(() => null);
  if (!token) return false;
  const answer = await transport.request('POST', `/v1/me/galleries/${encodeURIComponent(galleryId)}/revoke`, token).catch(() => null);
  return answer?.status === 200;
}

/**
 * The client's feedback for these links (a shoot's own, remembered on this device): one list call to see which still
 * exist, then each one's events. Links the server no longer knows are returned in `gone` so they can be forgotten.
 */
export async function clientFeedback(galleryIds: readonly string[], transport: PicksTransport = defaultPicksTransport, online = navigator.onLine !== false): Promise<{ links: { galleryId: string; photoIds: string[]; events: GalleryFeedbackEvent[] }[]; gone: string[] } | null> {
  if (!galleryIds.length || !online) return null;
  const token = await transport.session().catch(() => null);
  if (!token) return null;
  const listed = await transport.request('GET', '/v1/me/galleries', token).catch(() => null);
  if (listed?.status !== 200) return null;
  const known = new Map(((listed.body as { galleries?: LinkSummary[] } | null)?.galleries ?? []).map((g) => [g.galleryId, g.photoIds ?? []]));
  const links: { galleryId: string; photoIds: string[]; events: GalleryFeedbackEvent[] }[] = [];
  for (const galleryId of galleryIds) {
    if (!known.has(galleryId)) continue;
    const answer = await transport.request('GET', `/v1/me/galleries/${encodeURIComponent(galleryId)}/feedback`, token).catch(() => null);
    if (answer?.status === 200) links.push({ galleryId, photoIds: known.get(galleryId)!, events: (answer.body as { events?: GalleryFeedbackEvent[] } | null)?.events ?? [] });
  }
  return { links, gone: galleryIds.filter((id) => !known.has(id)) };
}

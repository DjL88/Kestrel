/**
 * The client's picks back in Choose (owner-approved, 1 Dec 2026). Pure, tested (clientPicksChoose.test.ts).
 *
 * - Which links were sent from which shoot is remembered on this device only (never sent anywhere), so Choose asks for
 *   feedback only for the open shoot's own links, and asks nothing at all for a shoot that sent none.
 * - The client's favourites and approvals are matched back to this shoot's photos by the same hashed id the link used
 *   (clientPicks.ts: name, size and capture time). A photo not in this shoot simply matches nothing.
 * - Nothing here changes the photographer's own picks: Choose offers "Add them to my picks", which is a press.
 */
import { summariseGalleryFeedback, type GalleryFeedbackEvent } from '../../core/galleryFeedback';
import type { V3Photo } from '../contract';
import { clientPhotoId } from './clientPicks';

const KEY = 'inflight.v3.clientLinks';
const MAX_PER_SHOOT = 10;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

function read(store: Store | null): Record<string, string[]> {
  try {
    const value = JSON.parse(store?.getItem(KEY) ?? '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(value ?? {}).filter(([, ids]) => Array.isArray(ids)).map(([k, ids]) => [k, (ids as unknown[]).filter((id): id is string => typeof id === 'string')]));
  } catch { return {}; }
}

/** Remember that this link was sent from this shoot (the newest first, ten at most). */
export function rememberLink(projectId: string, galleryId: string, store: Store | null = local()): void {
  const all = read(store);
  all[projectId] = [galleryId, ...(all[projectId] ?? []).filter((id) => id !== galleryId)].slice(0, MAX_PER_SHOOT);
  try { store?.setItem(KEY, JSON.stringify(all)); } catch { /* not remembered: Choose shows nothing for it */ }
}

/** The links sent from this shoot, newest first. */
export const linksFor = (projectId: string | null, store: Store | null = local()): string[] => (projectId ? read(store)[projectId] ?? [] : []);

/** Forget a link (closed, or no longer known to the server). */
export function forgetLink(galleryId: string, store: Store | null = local()): void {
  const all = read(store);
  for (const key of Object.keys(all)) all[key] = all[key].filter((id) => id !== galleryId);
  try { store?.setItem(KEY, JSON.stringify(all)); } catch { /* harmless */ }
}

export interface ClientPicked {
  /** This shoot's photo ids the client favourited or approved. */
  ids: Set<string>;
  favourites: number;
  approvals: number;
  /** Photos the client asked to change (said, never acted on). */
  changeRequests: number;
}

/** One link's feedback, as the server returns it, with the photo ids the link holds. */
export interface LinkFeedback { photoIds: readonly string[]; events: readonly GalleryFeedbackEvent[] }

/** The client's picks across this shoot's links, matched to this shoot's photos. */
export function clientPicked(photos: readonly Pick<V3Photo, 'id' | 'name' | 'size' | 'exif'>[], links: readonly LinkFeedback[]): ClientPicked {
  const byClientId = new Map(photos.map((photo) => [clientPhotoId(photo), photo.id]));
  const ids = new Set<string>();
  const favourited = new Set<string>();
  const approved = new Set<string>();
  const changes = new Set<string>();
  for (const link of links) {
    for (const p of summariseGalleryFeedback(link.events, link.photoIds).photos) {
      const id = byClientId.get(p.photoId);
      if (!id) continue;
      if (p.favourites > 0) { favourited.add(id); ids.add(id); }
      if (p.approvals > 0) { approved.add(id); ids.add(id); }
      if (p.changeRequests > 0) changes.add(id);
    }
  }
  return { ids, favourites: favourited.size, approvals: approved.size, changeRequests: changes.size };
}

/** The client's picks not yet in the photographer's own picks: what "Add them to my picks" would add. */
export const notYetPicked = (photos: readonly Pick<V3Photo, 'id' | 'picked'>[], picked: ClientPicked): string[] =>
  photos.filter((photo) => picked.ids.has(photo.id) && !photo.picked).map((photo) => photo.id);

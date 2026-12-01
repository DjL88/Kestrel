/**
 * Send to a client for picks (owner-approved, 1 Dec 2026): pure rules, tested (clientPicks.test.ts). The server half is
 * services/control-plane/src/routesMeGalleries.ts; the client opens the existing /gallery page.
 *
 * - A photo's id in a link is a SHA-256 of its name, size and capture time: stable for the same file across sessions
 *   (so the client's picks find it again), and never the file's name.
 * - Previews only: at most 2,048 px on the long edge, no camera details or location, up to 200 photos a link.
 */
import { sha256Plain } from '../../core/sha256';
import type { V3Photo } from '../contract';

export const CLIENT_PREVIEW_EDGE = 2048;
export const CLIENT_THUMB_EDGE = 400;
export const CLIENT_MAX_PHOTOS = 200;
export const CLIENT_DAYS = [7, 30, 90] as const;
export type ClientDays = typeof CLIENT_DAYS[number];

export const clientPhotoId = (photo: Pick<V3Photo, 'name' | 'size' | 'exif'>) =>
  sha256Plain(new TextEncoder().encode(`${photo.name}|${photo.size}|${photo.exif.takenAt ?? ''}`));

/** The link the client opens: the site's /gallery page, the secret after `#` (never sent to a server by the browser). */
export function clientLink(site: string, linkToken: string): string {
  return `${site.replace(/\/+$/, '')}/gallery#t=${encodeURIComponent(linkToken)}`;
}

/** Which photos go: the ones chosen, in order, at most 200 (the rest are said, never dropped silently). */
export function photosToSend<T extends { id: string }>(chosen: readonly T[]): { send: T[]; left: number } {
  return { send: chosen.slice(0, CLIENT_MAX_PHOTOS), left: Math.max(0, chosen.length - CLIENT_MAX_PHOTOS) };
}

/** The size of the small filmstrip picture for a preview of `width` × `height`. */
export function thumbSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, CLIENT_THUMB_EDGE / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

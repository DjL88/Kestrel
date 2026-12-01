/**
 * "Your drives and projects on your other devices" (owner, 1 Dec 2026; a Pro feature, off until plans go live). Pure:
 * the one place that says what may be kept with an account, how it is cleaned, and how two devices' edits merge. Used by
 * the control plane (services/control-plane/src/accountSync.ts) and, later, the app's sync client.
 *
 * Kept: which drives are connected (provider, display name, chosen folder; a NAS's address and user name), the Copy to
 * destinations, and each project's title, counts and photo locations (a drive link, or a path on a named device), plus
 * per photo (keyed by the file's fingerprint) its stars, pick or reject, subject name and slider recipe.
 *
 * Never kept: passwords, sign-in tokens, keys, photos, previews, covers, or pixels of any kind (masks drawn from a photo
 * included). Everything is whitelisted field by field; anything else is dropped, so a secret can never ride along.
 */
import type { CopyDestination, CopyKind } from './copyDestination';

export const SYNC_LIMITS = {
  drives: 12,
  copyTo: 12,
  projects: 200,
  locationsPerProject: 5_000,
  photosPerRequest: 400,
  /** A slider recipe, as JSON. Masks drawn from pixels are refused by the size and string rules below. */
  recipeBytes: 8_000,
  text: 200,
} as const;

export type SyncDriveKind = 'googledrive' | 'dropbox' | 'onedrive' | 'nas';
export interface SyncDrive { kind: SyncDriveKind; label: string; folder: string | null; nas: { url: string; username: string } | null }
export interface SyncSetup { drives: SyncDrive[]; copyTo: CopyDestination[]; updatedAtMs: number }
/** Where one photo of a project lives: a drive link (`dropbox:/…`), or a path on another device (shown as "on <device>"). */
export interface SyncLocation { link: string; name: string; size: number; lastModified: number; device: string | null }
export interface SyncProject {
  id: string; title: string; createdAt: number; lastUpdatedAt: number; photoCount: number; picks: number; edited: number;
  locations: SyncLocation[]; updatedAtMs: number;
}
export type SyncPick = 'pick' | 'reject' | null;
export const SYNC_PHOTO_FIELDS = ['stars', 'pick', 'subject', 'recipe'] as const;
export type SyncPhotoField = typeof SYNC_PHOTO_FIELDS[number];
export interface SyncPhoto {
  /** The file's fingerprint (the engine's key), never its name or path. */
  key: string;
  stars: number | null;
  pick: SyncPick;
  subject: string | null;
  recipe: Record<string, number | boolean | string> | null;
  /** When each field last changed, so two devices merge field by field: the later change wins. */
  at: Partial<Record<SyncPhotoField, number>>;
}

const text = (value: unknown, max: number = SYNC_LIMITS.text): string | null =>
  typeof value === 'string' && value.trim() ? value.normalize('NFC').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max) : null;
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const KEY = /^[A-Za-z0-9_:.+/=-]{8,200}$/;
const DRIVE_KINDS: readonly SyncDriveKind[] = ['googledrive', 'dropbox', 'onedrive', 'nas'];
const COPY_KINDS: readonly CopyKind[] = ['folder', 'nas', 'googledrive', 'dropbox', 'onedrive'];

/** An address with no user name, password, query or fragment in it (those never belong in a kept record). */
function cleanUrl(value: unknown): string | null {
  const raw = text(value, 500);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.username = ''; url.password = ''; url.search = ''; url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch { return null; }
}

export function sanitiseDrive(value: unknown): SyncDrive | null {
  const d = value as Record<string, unknown> | null;
  if (!d || !DRIVE_KINDS.includes(d.kind as SyncDriveKind)) return null;
  const kind = d.kind as SyncDriveKind;
  const label = text(d.label) ?? kind;
  if (kind === 'nas') {
    const nas = d.nas as Record<string, unknown> | null;
    const url = cleanUrl(nas?.url);
    const username = text(nas?.username, 120);
    return url && username ? { kind, label, folder: text(d.folder, 1_000), nas: { url, username } } : null;
  }
  return { kind, label, folder: text(d.folder, 1_000), nas: null };
}

export function sanitiseCopyTo(value: unknown): CopyDestination | null {
  const c = value as Record<string, unknown> | null;
  if (!c || !COPY_KINDS.includes(c.kind as CopyKind)) return null;
  const root = text(c.root, 1_000);
  if (!root) return null;
  const via = c.via === 'mount' || c.via === 'webdav' ? c.via : undefined;
  return { kind: c.kind as CopyKind, label: text(c.label) ?? String(c.kind), root, template: text(c.template, 300) ?? '', ...(via ? { via } : {}) };
}

export function sanitiseSetup(value: unknown, now: number): SyncSetup {
  const s = value as Record<string, unknown> | null;
  const list = <T>(raw: unknown, clean: (v: unknown) => T | null, max: number) => (Array.isArray(raw) ? raw.map(clean).filter((v): v is T => v !== null).slice(0, max) : []);
  return { drives: list(s?.drives, sanitiseDrive, SYNC_LIMITS.drives), copyTo: list(s?.copyTo, sanitiseCopyTo, SYNC_LIMITS.copyTo), updatedAtMs: time(s?.updatedAtMs) || now };
}

const LINK = /^(dropbox|onedrive|googledrive|nas):\/./;
export function sanitiseLocation(value: unknown): SyncLocation | null {
  const l = value as Record<string, unknown> | null;
  const link = text(l?.link, 1_000);
  const name = text(l?.name, 255);
  if (!link || !name) return null;
  // A browser's file handle (webfs:) only means something in that browser: it is never kept.
  const onDrive = LINK.test(link);
  const onDevice = !onDrive && (/^[A-Za-z]:[\\/]/.test(link) || link.startsWith('/'));
  if (!onDrive && !onDevice) return null;
  return { link, name, size: count(l?.size), lastModified: time(l?.lastModified), device: onDevice ? (text(l?.device, 80) ?? 'another device') : null };
}

export function sanitiseProject(value: unknown, now: number): SyncProject | null {
  const p = value as Record<string, unknown> | null;
  const id = typeof p?.id === 'string' && ID.test(p.id) ? p.id : null;
  if (!id) return null;
  const locations = Array.isArray(p!.locations) ? p!.locations.map(sanitiseLocation).filter((l): l is SyncLocation => l !== null).slice(0, SYNC_LIMITS.locationsPerProject) : [];
  return {
    id, title: text(p!.title, 120) ?? '', createdAt: time(p!.createdAt), lastUpdatedAt: time(p!.lastUpdatedAt),
    photoCount: count(p!.photoCount), picks: count(p!.picks), edited: count(p!.edited), locations, updatedAtMs: time(p!.updatedAtMs) || now,
  };
}

/** A recipe of plain slider values only: numbers, switches and short words. Anything larger (a mask, a picture) is refused. */
export function sanitiseRecipe(value: unknown): SyncPhoto['recipe'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, number | boolean | string> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(key)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (typeof v === 'boolean') out[key] = v;
    else if (typeof v === 'string' && v.length <= 60 && !/^data:/i.test(v)) out[key] = v;
  }
  return JSON.stringify(out).length <= SYNC_LIMITS.recipeBytes ? out : null;
}

export function sanitisePhoto(value: unknown): SyncPhoto | null {
  const p = value as Record<string, unknown> | null;
  if (!p || typeof p.key !== 'string' || !KEY.test(p.key)) return null;
  const at: SyncPhoto['at'] = {};
  const rawAt = (p.at ?? {}) as Record<string, unknown>;
  for (const field of SYNC_PHOTO_FIELDS) { const t = time(rawAt[field]); if (t) at[field] = t; }
  const stars = typeof p.stars === 'number' && Number.isInteger(p.stars) && p.stars >= 0 && p.stars <= 5 ? p.stars : null;
  const pick: SyncPick = p.pick === 'pick' || p.pick === 'reject' ? p.pick : null;
  return { key: p.key, stars, pick, subject: text(p.subject, 120), recipe: sanitiseRecipe(p.recipe), at };
}

/**
 * Two devices' views of one photo, merged field by field: the later change wins; a tie keeps what was already kept.
 * Nothing is dropped silently: the losing recipe is still in the device's own edit history.
 */
export function mergePhoto(kept: SyncPhoto | null, incoming: SyncPhoto): SyncPhoto {
  if (!kept) return incoming;
  const merged: SyncPhoto = { ...kept, at: { ...kept.at } };
  for (const field of SYNC_PHOTO_FIELDS) {
    const theirs = incoming.at[field] ?? 0;
    if (theirs > (kept.at[field] ?? 0)) {
      (merged as unknown as Record<string, unknown>)[field] = incoming[field];
      merged.at[field] = theirs;
    }
  }
  return merged;
}

/** The newest change to a photo, for "what changed since" reads. */
export const photoChangedAt = (photo: SyncPhoto) => Math.max(0, ...Object.values(photo.at).map((t) => t ?? 0));

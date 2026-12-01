/**
 * Per-photo choices for "Drives and projects on your other devices" (Pro): stars, pick or reject, the subject name and
 * the plain slider changes, between the engine's own record (engine/persistence.ts, keyed `name|size|time`) and what is
 * kept with the account (src/core/accountSync.ts). Pure, tested (accountSyncPhotos.test.ts).
 *
 * - The key sent is a SHA-256 of the engine's key: never the file's name.
 * - The engine does not time each choice, so this device remembers what it last sent (and when each field changed); a
 *   field is marked changed now only when it differs from that. Another device's field is applied only when it changed
 *   later than this device's own, so a newer choice here is never overwritten.
 * - Only plain slider numbers go (no masks, curves or anything drawn from pixels): src/core/accountSync.ts checks again.
 */
import { sha256Plain } from '../../core/sha256';
import { sanitiseRecipe, SYNC_PHOTO_FIELDS, type SyncPhoto, type SyncPhotoField } from '../../core/accountSync';
import type { PersistedPhoto } from '../engine/helpers';

export type SyncFields = Pick<SyncPhoto, 'stars' | 'pick' | 'subject' | 'recipe'>;
/** What this device last sent (or applied) for one photo, and when each field changed. */
export interface SentPhoto { fields: SyncFields; at: Partial<Record<SyncPhotoField, number>> }

export const syncKeyOf = (engineKey: string) => sha256Plain(new TextEncoder().encode(engineKey));

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The engine's record as the fields kept with the account. */
export function toSyncFields(p: PersistedPhoto): SyncFields {
  const plain: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(p.manual ?? {})) if (typeof value === 'number' && Number.isFinite(value)) plain[key] = value;
  if (Number.isFinite(p.strength) && p.strength !== 1) plain.strength = p.strength;
  const recipe = sanitiseRecipe(plain);
  return {
    stars: Number.isInteger(p.rating) && p.rating >= 1 && p.rating <= 5 ? p.rating : null,
    pick: p.picked ? 'pick' : p.decision === 'reject' ? 'reject' : null,
    subject: p.subjectName?.trim() ? p.subjectName.trim().slice(0, 120) : null,
    recipe: recipe && Object.keys(recipe).length ? recipe : null,
  };
}

/** What to send for one photo now (null when nothing changed since last sent), and the record to remember. */
export function photoToSend(key: string, fields: SyncFields, sent: SentPhoto | undefined, now: number): { photo: SyncPhoto; remember: SentPhoto } | null {
  const at: SentPhoto['at'] = { ...(sent?.at ?? {}) };
  let changed = false;
  for (const field of SYNC_PHOTO_FIELDS) {
    if (!sent || !same(sent.fields[field], fields[field])) {
      // A field never set (null) and never sent has nothing to say yet.
      if (!sent && fields[field] === null) continue;
      at[field] = now;
      changed = true;
    }
  }
  if (!changed) return null;
  return { photo: { key, ...fields, at }, remember: { fields, at } };
}

/**
 * Another device's choices applied to this device's record: only the fields that changed there after they last changed
 * here. Returns the new record (null when nothing changes) and what to remember as sent.
 */
export function applyRemotePhoto(local: PersistedPhoto | null, remote: SyncPhoto, sent: SentPhoto | undefined): { record: PersistedPhoto | null; remember: SentPhoto } {
  const base: PersistedPhoto = local ?? { decision: null, rating: 0, picked: false, recipe: null, strength: 1 };
  const next: PersistedPhoto = { ...base, manual: base.manual ? { ...base.manual } : undefined };
  const fields: SyncFields = sent ? { ...sent.fields } : toSyncFields(base);
  const at: SentPhoto['at'] = { ...(sent?.at ?? {}) };
  let changed = false;
  for (const field of SYNC_PHOTO_FIELDS) {
    const theirs = remote.at[field] ?? 0;
    if (theirs <= (at[field] ?? 0)) continue;
    at[field] = theirs;
    (fields as Record<string, unknown>)[field] = remote[field];
    changed = true;
    if (field === 'stars') next.rating = remote.stars ?? 0;
    if (field === 'pick') { next.picked = remote.pick === 'pick'; next.decision = remote.pick === 'pick' ? 'keep' : remote.pick === 'reject' ? 'reject' : null; }
    if (field === 'subject') { if (remote.subject) next.subjectName = remote.subject; else delete next.subjectName; }
    if (field === 'recipe') {
      const { strength, ...rest } = (remote.recipe ?? {}) as Record<string, unknown>;
      const manual: Record<string, number> = {};
      for (const [key, value] of Object.entries(rest)) if (typeof value === 'number' && Number.isFinite(value)) manual[key] = value;
      // Only plain numbers come back: this device's own curves, masks and heal spots stay as they are.
      const kept = Object.fromEntries(Object.entries(base.manual ?? {}).filter(([, v]) => typeof v !== 'number'));
      next.manual = { ...kept, ...manual } as PersistedPhoto['manual'];
      if (!Object.keys(next.manual ?? {}).length) delete next.manual;
      next.strength = typeof strength === 'number' && Number.isFinite(strength) ? strength : 1;
    }
  }
  if (!next.manual) delete next.manual;
  return { record: changed ? next : null, remember: { fields, at } };
}

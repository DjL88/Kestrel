/**
 * The Styles Library (owner, 1 Dec 2026): styles people chose to share, listed for everyone only after a review.
 *
 * What a shared style is: a name (shown to others), up to four genre words from a fixed list, and slider numbers (global
 * deltas, an optional gentle curve, optional area steps for subject, background and sky). Nothing else is accepted: no
 * photo, no file name, no EXIF or camera, no project and no account name. The schema is strict, so any extra field is
 * refused rather than dropped. The limits mirror the app's own (src/core/styles.ts STYLE_DELTA_LIMITS, cleanCurve, and
 * src/core/styleAreas.ts STYLE_AREA_LIMITS); styleLibrary.test.ts checks they agree.
 *
 * Who shared it is kept only as a pseudonym (sha256 of the account id), so the person can list and withdraw their own
 * shares and account deletion removes them; others never see it. A share needs the person signed in and `consent: true`
 * in the request itself (the app asks first, in words). Nothing is listed until an administrator approves it.
 *
 * Off by default: the routes answer 503 unless this server was given a store (KCP_STYLE_LIBRARY_ENABLED=1, wiring.ts),
 * which needs the owner's approval before any deploy.
 */
import { z } from 'zod';
import { sha256Hex } from './crypto.ts';

export const styleLibrarySubjectFor = (accountId: string) => sha256Hex(`style-library:${accountId}`);

/** src/core/styles.ts STYLE_GENRES ('birds' + styleLibrary.ts STYLE_SUBJECTS). */
export const LIBRARY_GENRES = [
  'birds', 'birds-in-flight', 'perched-birds', 'mammals', 'macro', 'landscape', 'golden-hour', 'portrait', 'street',
  'architecture', 'night-astro', 'sport', 'aircraft-motorsport', 'food', 'product',
] as const;

/** src/core/styles.ts STYLE_DELTA_LIMITS. */
export const LIBRARY_DELTA_LIMITS = {
  exposure: 1, brightness: 1, contrast: 1.2, highlights: 1.2, shadows: 1.2, whites: 1.2, blacks: 1.2,
  warmth: 0.5, tint: 0.5, colour: 1.2, vibrance: 1.2, texture: 1.2, clarity: 1.2, dehaze: 0.5,
} as const;

/** src/core/styleAreas.ts STYLE_AREA_LIMITS. */
export const LIBRARY_AREA_LIMITS = {
  exposure: 0.6, contrast: 0.6, highlights: 0.6, shadows: 0.6, warmth: 0.3, colour: 0.6, vibrance: 0.6, texture: 0.8, clarity: 0.8,
} as const;

export const LIBRARY_AREAS = ['subject', 'background', 'sky'] as const;

const bounded = (limits: Record<string, number>) =>
  z.object(Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, z.number().finite().min(-v).max(v).optional()]))).strict();

/** Letters, digits, spaces and plain punctuation, 1–40 characters: a name, never markup or a hidden line. */
export const LIBRARY_NAME = /^[\p{L}\p{N} .,'’&()+\-/!?:]{1,40}$/u;

export const SharedStyle = z.object({
  name: z.string().trim().regex(LIBRARY_NAME),
  genres: z.array(z.enum(LIBRARY_GENRES)).max(4),
  delta: bounded(LIBRARY_DELTA_LIMITS),
  curve: z.array(z.tuple([z.number().finite().min(0).max(1), z.number().finite().min(0).max(1)])).min(2).max(8).optional(),
  areas: z.array(z.object({ area: z.enum(LIBRARY_AREAS), edit: bounded(LIBRARY_AREA_LIMITS) }).strict()).max(3).optional(),
}).strict();
export type SharedStyleInput = z.infer<typeof SharedStyle>;

export const ShareStyleRequest = z.object({ consent: z.literal(true), style: SharedStyle }).strict();
export const WithdrawStyleRequest = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }).strict();
export const ReviewStyleRequest = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/), approve: z.boolean() }).strict();

export type LibraryStatus = 'pending' | 'approved' | 'declined';

export interface LibraryEntry {
  id: string;
  /** The sharer's pseudonym (styleLibrarySubjectFor). Never returned by the public list. */
  subject: string;
  status: LibraryStatus;
  /** The day it was shared and the day it was reviewed (no finer time is kept). */
  sharedDay: string;
  reviewedDay?: string;
  style: SharedStyleInput;
}

/** What everyone sees: the style and the day it was approved, nothing about who shared it. */
export const publicEntry = (e: LibraryEntry) => ({ id: e.id, day: e.reviewedDay ?? e.sharedDay, ...e.style });

/** How many styles one person may have waiting or listed at once, and the most the public list returns. */
export const LIBRARY_PER_PERSON = 20;
export const LIBRARY_LIST_MAX = 200;

/** The library's storage. A missing curve or areas field is simply absent (Firestore refuses undefined). */
export interface StyleLibraryStore {
  add(entry: LibraryEntry): Promise<void>;
  bySubject(subject: string): Promise<LibraryEntry[]>;
  byStatus(status: LibraryStatus, limit: number): Promise<LibraryEntry[]>;
  get(id: string): Promise<LibraryEntry | null>;
  review(id: string, status: Exclude<LibraryStatus, 'pending'>, day: string): Promise<boolean>;
  /** Removes one of the subject's own entries; false when it is not theirs or not there. */
  remove(subject: string, id: string): Promise<boolean>;
  /** Removes everything the subject shared (account deletion). Returns how many. */
  removeAll(subject: string): Promise<number>;
}

export class MemoryStyleLibrary implements StyleLibraryStore {
  private entries = new Map<string, LibraryEntry>();
  async add(entry: LibraryEntry) { this.entries.set(entry.id, structuredClone(entry)); }
  async bySubject(subject: string) { return [...this.entries.values()].filter((e) => e.subject === subject).map((e) => structuredClone(e)); }
  async byStatus(status: LibraryStatus, limit: number) {
    return [...this.entries.values()].filter((e) => e.status === status).slice(0, limit).map((e) => structuredClone(e));
  }
  async get(id: string) { const e = this.entries.get(id); return e ? structuredClone(e) : null; }
  async review(id: string, status: Exclude<LibraryStatus, 'pending'>, day: string) {
    const e = this.entries.get(id);
    if (!e) return false;
    e.status = status; e.reviewedDay = day;
    return true;
  }
  async remove(subject: string, id: string) {
    const e = this.entries.get(id);
    if (!e || e.subject !== subject) return false;
    this.entries.delete(id);
    return true;
  }
  async removeAll(subject: string) {
    let n = 0;
    for (const [id, e] of this.entries) if (e.subject === subject) { this.entries.delete(id); n += 1; }
    return n;
  }
}

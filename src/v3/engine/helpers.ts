/**
 * Pure helpers for the V3 engine: file kinds, keys, the undo history, snapshot counts, sizes and file names.
 * No DOM, no workers, no storage: everything here is unit-tested under Node (`helpers.test.ts`).
 */
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { recipeAtStrength } from '../../core/autoDevelop';
import { HEIF_EXTENSIONS, RAW_FORMATS, looksLikeHeif } from '../../core/rawFormats';
import type { V3Box, V3Decision, V3Kind, V3Photo, V3Snapshot } from '../contract';

// ------------------------------------------------------------------ file kinds

const RAW_EXT = new Set(RAW_FORMATS.map((format) => format.ext));
const HEIF_EXT = new Set(HEIF_EXTENSIONS);

export function extensionOf(name: string): string {
  return /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
}

/** The kind a name says, before the bytes are read. */
export function kindFromName(name: string): V3Kind {
  const ext = extensionOf(name);
  if (RAW_EXT.has(ext)) return 'raw';
  if (HEIF_EXT.has(ext)) return 'heic';
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'jfif') return 'jpeg';
  if (ext === 'png') return 'png';
  if (ext === 'webp') return 'webp';
  if (ext === 'avif') return 'avif';
  return 'unsupported';
}

/** The kind the first bytes say, or null when they say nothing InFlight knows. At least 32 bytes help. */
export function kindFromHead(head: Uint8Array): V3Kind | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'png';
  const text = (at: number, length = 4) => (head.length >= at + length ? String.fromCharCode(...head.subarray(at, at + length)) : '');
  if (text(0) === 'RIFF' && text(8) === 'WEBP') return 'webp';
  if (text(4) === 'ftyp') {
    const brand = text(8);
    if (brand === 'avif' || brand === 'avis') return 'avif';
    if (looksLikeHeif(head)) return 'heic';
    if (brand === 'crx ') return 'raw';
    return null;
  }
  // TIFF-based RAWs (NEF, ARW, CR2, DNG, ...) and Fujifilm RAF, Olympus ORF, Panasonic RW2.
  if (text(0, 2) === 'II' || text(0, 2) === 'MM') return 'raw';
  if (text(0, 8) === 'FUJIFILM') return 'raw';
  return null;
}

/**
 * The kind of a file from its name and its first bytes. The bytes win where they are certain (a HEIC named .jpg by a
 * transfer tool is a HEIC); a RAW name with a TIFF-style header stays a RAW; an unknown name with unknown bytes is
 * unsupported, never guessed.
 */
export function detectKind(name: string, head: Uint8Array | null): V3Kind {
  const byName = kindFromName(name);
  const byHead = head ? kindFromHead(head) : null;
  if (byName === 'raw') {
    // A RAW extension whose bytes are plainly an ordinary picture is that picture (rare, but never mislabel it).
    if (byHead === 'jpeg' || byHead === 'png' || byHead === 'webp' || byHead === 'heic' || byHead === 'avif') return byHead;
    return 'raw';
  }
  if (byHead && byHead !== 'raw') return byHead;
  if (byHead === 'raw') return byName === 'unsupported' ? 'unsupported' : byName;
  return byName;
}

/** Whether the browser could ever show this kind (HEIC depends on the browser and is tried). */
export const isReadableKind = (kind: V3Kind) => kind !== 'unsupported';

// ------------------------------------------------------------------ keys and sizes

/** The persistence key of a file: name, size and last-modified time. The same file added again finds its decisions. */
export function photoKey(file: { name: string; size: number; lastModified: number }): string {
  return `${file.name}|${file.size}|${file.lastModified}`;
}

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Measure workers: one fewer than the cores, between 2 and 6. */
export function poolSize(hardwareConcurrency: number | undefined): number {
  const cores = Number.isFinite(hardwareConcurrency) && (hardwareConcurrency as number) > 0 ? (hardwareConcurrency as number) : 3;
  return clamp(Math.floor(cores) - 1, 2, 6);
}

/** A size with its long edge at most `maxEdge`, keeping the shape; never enlarged. */
export function fitLongEdge(width: number, height: number, maxEdge: number | null): { width: number; height: number } {
  if (!maxEdge || maxEdge <= 0 || Math.max(width, height) <= maxEdge) return { width, height };
  const scale = maxEdge / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Camera focus area ({x, y, width, height}) as a V3 box, or null when it is not a plausible box inside the frame. */
export function focusBoxFrom(area: { x: number; y: number; width: number; height: number } | null | undefined): V3Box | null {
  if (!area) return null;
  const { x, y, width: w, height: h } = area;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > 1.0001 || y + h > 1.0001) return null;
  return { x, y, w, h };
}

// ------------------------------------------------------------------ export names

/** `name-inflight.jpg` or `.tif`; a second file with the same base name gets `-2`, `-3`, ... (never overwrites). */
export function exportFileName(name: string, format: 'jpeg' | 'tiff16', used: Set<string>): string {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[\\/:*?"<>|]+/g, '_') || 'photo';
  const ext = format === 'jpeg' ? 'jpg' : 'tif';
  let candidate = `${base}-inflight.${ext}`;
  for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${base}-inflight-${n}.${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

// ------------------------------------------------------------------ undo history

/**
 * One step of a photo's edit: the recipe, the strength of the automatic edit it came from, and the person's own hand
 * changes on top (kept apart so Strength scales only the automatic part and never throws the hand changes away).
 */
export interface EditStep { recipe: PhotoEdit; strength: number; manual?: Partial<PhotoEdit> }

/** Hand changes after one more patch: the patch's keys replace earlier ones; an undefined value removes the key. */
export function mergeManual(manual: Partial<PhotoEdit> | undefined, patch: Partial<PhotoEdit>): Partial<PhotoEdit> {
  const next: Record<string, unknown> = { ...(manual ?? {}) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next as Partial<PhotoEdit>;
}

/** The recipe at a strength of the automatic edit, with the person's hand changes laid on top unchanged. */
export function recipeWithStrength(auto: PhotoEdit, strength: number, manual: Partial<PhotoEdit> | undefined): PhotoEdit {
  return patchRecipe(recipeAtStrength(auto, clamp(strength, 0, 1)), manual ?? {});
}

/**
 * A per-photo undo history. `push` with the same `coalesce` key within `windowMs` of the last push replaces the top
 * instead of adding a step, so dragging a slider is one Undo, not hundreds.
 */
export class UndoHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  private lastKey: string | null = null;
  private lastAt = -Infinity;

  constructor(private current: T, private readonly limit = 100, private readonly windowMs = 700) {}

  get present(): T { return this.current; }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  push(next: T, coalesce?: string, now = Date.now()): void {
    const merge = coalesce !== undefined && coalesce === this.lastKey && now - this.lastAt <= this.windowMs && this.past.length > 0;
    if (!merge) {
      this.past.push(this.current);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.current = next;
    this.future = [];
    this.lastKey = coalesce ?? null;
    this.lastAt = now;
  }

  undo(): T | null {
    const previous = this.past.pop();
    if (previous === undefined) return null;
    this.future.push(this.current);
    this.current = previous;
    this.lastKey = null;
    return previous;
  }

  redo(): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(this.current);
    this.current = next;
    this.lastKey = null;
    return next;
  }
}

// ------------------------------------------------------------------ snapshot counts

export function countsOf(photos: readonly V3Photo[]): V3Snapshot['counts'] {
  const counts = { total: photos.length, measured: 0, arriving: 0, unreadable: 0, picks: 0, edited: 0 };
  for (const photo of photos) {
    if (photo.stage === 'measured') counts.measured += 1;
    else if (photo.stage === 'arriving') counts.arriving += 1;
    else counts.unreadable += 1;
    if (photo.picked) counts.picks += 1;
    if (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot') counts.edited += 1;
  }
  return counts;
}

// ------------------------------------------------------------------ persistence values

/** What is kept between sessions for one file (never the file itself). */
export interface PersistedPhoto {
  decision: V3Decision;
  rating: number;
  picked: boolean;
  recipe: PhotoEdit | null;
  strength: number;
  /** The person's hand changes on top of the automatic edit (absent when there are none). */
  manual?: Partial<PhotoEdit>;
}

/** Hand changes read back: only plain keys with finite numbers survive. */
function sanitiseManual(value: unknown): Partial<PhotoEdit> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, number> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (/^[A-Za-z]+$/.test(key) && typeof v === 'number' && Number.isFinite(v)) out[key] = v;
  }
  return Object.keys(out).length ? (out as Partial<PhotoEdit>) : null;
}

/** A stored value read back, checked field by field; anything malformed is dropped rather than trusted. */
export function sanitisePersisted(value: unknown): PersistedPhoto | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const decision: V3Decision = v.decision === 'keep' || v.decision === 'reject' ? v.decision : null;
  const rating = typeof v.rating === 'number' && Number.isInteger(v.rating) && v.rating >= 0 && v.rating <= 5 ? v.rating : 0;
  const picked = v.picked === true;
  const recipe = v.recipe && typeof v.recipe === 'object' && !Array.isArray(v.recipe) && isRecipeShape(v.recipe as Record<string, unknown>)
    ? (v.recipe as PhotoEdit) : null;
  const strength = typeof v.strength === 'number' && Number.isFinite(v.strength) ? clamp(v.strength, 0, 1) : 1;
  const manual = recipe ? sanitiseManual(v.manual) : null;
  return { decision, rating, picked, recipe, strength, ...(manual ? { manual } : {}) };
}

function isRecipeShape(recipe: Record<string, unknown>): boolean {
  return (['exposure', 'warmth', 'colour'] as const).every((key) => typeof recipe[key] === 'number' && Number.isFinite(recipe[key]));
}

/** A fresh copy of the original look. */
export const originalLook = (): PhotoEdit => ({ ...DEFAULT_EDIT });

/** Apply a hand change to a recipe: a new object, the patch's keys replacing the recipe's. */
export function patchRecipe(recipe: PhotoEdit, patch: Partial<PhotoEdit>): PhotoEdit {
  const next: PhotoEdit = { ...recipe };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete (next as unknown as Record<string, unknown>)[key];
    else (next as unknown as Record<string, unknown>)[key] = value;
  }
  return next;
}

/** A coalescing key for a hand change: the same set of keys changed again soon is one Undo step. */
export const patchKey = (patch: Partial<PhotoEdit>) => `patch:${Object.keys(patch).sort().join(',')}`;

/** Edit order for "edit my picks": best score first, import order breaking ties. */
export function editOrder(photos: readonly Pick<V3Photo, 'id' | 'measures'>[], order: (id: string) => number): string[] {
  return [...photos]
    .sort((a, b) => (b.measures?.score ?? -1) - (a.measures?.score ?? -1) || order(a.id) - order(b.id))
    .map((photo) => photo.id);
}

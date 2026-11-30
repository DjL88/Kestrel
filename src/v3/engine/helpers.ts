/**
 * Pure helpers for the V3 engine: file kinds, keys, the undo history, snapshot counts, sizes and file names.
 * No DOM, no workers, no storage: everything here is unit-tested under Node (`helpers.test.ts`).
 */
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { recipeAtStrength } from '../../core/autoDevelop';
import { HEIF_EXTENSIONS, RAW_FORMATS, looksLikeHeif } from '../../core/rawFormats';
import { cropRectangle, MIN_CROP_SIZE, type PhotoFraming } from '../../core/photoFraming';
import { master16Blocker } from '../../core/master16';
import type { V3AutoPart, V3Box, V3Decision, V3Exif, V3Kind, V3Photo, V3Snapshot } from '../contract';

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
export interface EditStep {
  recipe: PhotoEdit;
  strength: number;
  manual?: Partial<PhotoEdit>;
  /** Auto parts switched off (absent = all on). Strength never brings them back. */
  off?: V3AutoPart[];
  /** The base frame; absent or null = the whole picture. */
  framing?: PhotoFraming | null;
}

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
  /** Auto parts switched off (absent when none). */
  off?: V3AutoPart[];
  /** The base frame (absent = the whole picture). */
  framing?: PhotoFraming;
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
  const off = recipe && Array.isArray(v.off) ? switchParts([], v.off.filter((p): p is V3AutoPart => AUTO_PARTS.includes(p as V3AutoPart)), false) : [];
  const framing = recipe ? sanitiseFraming(v.framing) : null;
  return {
    decision, rating, picked, recipe, strength, ...(manual ? { manual } : {}), ...(off.length ? { off } : {}),
    ...(framing && !isWholeFrame(framing) ? { framing } : {}),
  };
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

// ------------------------------------------------------------------ auto parts (switchable pieces of the automatic edit)

/**
 * The automatic edit's eight parts and what each covers. A local adapter: P2's pure `src/core/autoParts.ts` is meant to
 * own this split (with an i18n reason per part); until it lands the engine uses this one, which follows spec section 4.
 */
export const AUTO_PARTS: readonly V3AutoPart[] = ['lift', 'highlights', 'cast', 'points', 'finish', 'noise', 'background', 'subject'];

const PART_FIELDS: Readonly<Record<V3AutoPart, readonly string[]>> = {
  lift: ['exposure', 'shadows', 'brightness'],
  highlights: ['highlights', 'rolloff'],
  cast: ['warmth', 'tint', 'whiteBalance'],
  points: ['blacks', 'whites'],
  finish: ['contrast', 'vibrance', 'colour', 'clarity', 'texture', 'sharpen', 'dehaze'],
  noise: ['denoiseOwn', 'denoise', 'denoiseLuminance', 'denoiseZones'],
  background: [],
  subject: [],
};
/** Auto's own mask ids (src/core/autoDevelop.ts): the background-denoise pair and the subject lift. */
const PART_MASKS: Readonly<Record<V3AutoPart, readonly string[]>> = {
  lift: [], highlights: [], cast: [], points: [], finish: [], noise: [],
  background: ['auto-denoise', 'auto-denoise-background'],
  subject: ['auto-subject'],
};

const isNeutralValue = (key: string, value: unknown) => value === undefined
  || (typeof value === 'number' && value === ((DEFAULT_EDIT as unknown as Record<string, number>)[key] ?? 0));

/** The parts this automatic recipe actually uses, in the fixed order. */
export function autoPartsIn(auto: PhotoEdit): V3AutoPart[] {
  const record = auto as unknown as Record<string, unknown>;
  const masks = new Set((auto.masks ?? []).map((mask) => mask.id));
  return AUTO_PARTS.filter((part) => PART_FIELDS[part].some((key) => !isNeutralValue(key, record[key]))
    || PART_MASKS[part].some((id) => masks.has(id)));
}

/** The automatic recipe without the parts switched off: their fields back to neutral, their masks removed. */
export function withoutParts(auto: PhotoEdit, off: readonly V3AutoPart[] | undefined): PhotoEdit {
  if (!off?.length) return auto;
  const next = { ...auto } as unknown as Record<string, unknown>;
  const neutral = DEFAULT_EDIT as unknown as Record<string, unknown>;
  const dropMasks = new Set<string>();
  for (const part of off) {
    for (const key of PART_FIELDS[part] ?? []) {
      if (key in neutral) next[key] = neutral[key]; else delete next[key];
    }
    for (const id of PART_MASKS[part] ?? []) dropMasks.add(id);
  }
  const result = next as unknown as PhotoEdit;
  if (dropMasks.size && result.masks) {
    const masks = result.masks.filter((mask) => !dropMasks.has(mask.id));
    if (masks.length) result.masks = masks; else delete result.masks;
  }
  return result;
}

/**
 * The display recipe: Auto's switched-on parts at `strength`, then the person's hand changes on top. A part switched off
 * stays off at every strength; hand changes are never scaled. Auto's masks of a switched-off part are removed even when
 * the hand changes carry the mask list.
 */
export function recipeWithParts(auto: PhotoEdit, strength: number, manual: Partial<PhotoEdit> | undefined, off: readonly V3AutoPart[] | undefined): PhotoEdit {
  const recipe = recipeWithStrength(withoutParts(auto, off), strength, manual);
  if (!off?.length || !recipe.masks) return recipe;
  const drop = new Set(off.flatMap((part) => PART_MASKS[part] ?? []));
  const masks = recipe.masks.filter((mask) => !drop.has(mask.id));
  if (masks.length === recipe.masks.length) return recipe;
  const out = { ...recipe };
  if (masks.length) out.masks = masks; else delete out.masks;
  return out;
}

/** The switched-off set after switching `parts` on or off: in the fixed order, no repeats. */
export function switchParts(off: readonly V3AutoPart[] | undefined, parts: readonly V3AutoPart[], on: boolean): V3AutoPart[] {
  const set = new Set(off ?? []);
  for (const part of parts) {
    if (!AUTO_PARTS.includes(part)) continue;
    if (on) set.delete(part); else set.add(part);
  }
  return AUTO_PARTS.filter((part) => set.has(part));
}

/** A framing read back from storage or a caller: plain finite numbers only, else null (the whole picture). */
export function sanitiseFraming(value: unknown): PhotoFraming | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  if (!(v.ratio === null || (num(v.ratio) && v.ratio > 0))) return null;
  if (!Number.isInteger(v.turns) || !num(v.straighten) || !num(v.x) || !num(v.y)) return null;
  if (v.size !== undefined && !(num(v.size) && v.size > 0)) return null;
  const framing: PhotoFraming = {
    ratio: v.ratio as number | null, turns: (((v.turns as number) % 4) + 4) % 4, straighten: clamp(v.straighten, -45, 45),
    x: clamp(v.x, 0, 1), y: clamp(v.y, 0, 1),
  };
  if (num(v.size)) framing.size = clamp(v.size, MIN_CROP_SIZE, 1);
  if (v.free === true) framing.free = true;
  return master16Blocker(undefined, framing) ? null : framing;
}

/**
 * A box of the whole picture in the coordinates of the framed picture (a plain crop), clipped; null when it falls outside
 * or when the frame turns or straightens the picture (then the formats frame without it, and say so).
 */
export function boxInFrame(box: V3Box | null, framing: PhotoFraming | null | undefined, width: number, height: number): V3Box | null {
  if (!box || !framing || isWholeFrame(framing)) return box;
  if (framing.turns !== 0 || framing.straighten !== 0 || !(width > 0) || !(height > 0)) return null;
  const crop = cropRectangle(width, height, framing);
  const x0 = Math.max(0, (box.x * width - crop.x) / crop.width), y0 = Math.max(0, (box.y * height - crop.y) / crop.height);
  const x1 = Math.min(1, ((box.x + box.w) * width - crop.x) / crop.width), y1 = Math.min(1, ((box.y + box.h) * height - crop.y) / crop.height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** True when a framing changes nothing (the whole picture, upright, not straightened). */
export function isWholeFrame(framing: PhotoFraming | null | undefined): boolean {
  return !framing || (framing.ratio === null && framing.turns === 0 && framing.straighten === 0 && (framing.size ?? 1) >= 1);
}

// ------------------------------------------------------------------ "Your choice": the person's and the camera's marks

/**
 * A photo the person chose: kept, starred here, or carrying a camera rating of one star or more (read from the file,
 * never written back). It goes into "Edit my best" first but never changes the measured tier. A camera reject mark is
 * information only: it is not a choice and never sets a decision.
 */
export function isYourChoice(photo: Pick<V3Photo, 'decision' | 'rating' | 'exif'>): boolean {
  if (photo.decision === 'reject') return false;
  return photo.decision === 'keep' || photo.rating > 0 || (photo.exif.cameraRating ?? 0) > 0 || photo.exif.cameraFlag === 'protected';
}

/** The rating the pick order uses: the person's own stars win; otherwise the camera's, when the file carries one. */
export function choiceRating(photo: Pick<V3Photo, 'rating' | 'exif'>): number {
  if (photo.rating > 0) return photo.rating;
  const camera = photo.exif.cameraRating;
  return typeof camera === 'number' && Number.isInteger(camera) && camera >= 1 && camera <= 5 ? camera : 0;
}

/** Camera rating fields for V3Exif from what the EXIF reader found (`readEmbeddedRating`'s result); unknown stays absent. */
export function cameraMarks(meta: { rating?: number; rejectedByMetadata?: boolean }): Pick<V3Exif, 'cameraRating' | 'cameraFlag'> {
  if (meta.rejectedByMetadata === true) return { cameraFlag: 'rejected' };
  if (typeof meta.rating === 'number' && Number.isInteger(meta.rating) && meta.rating >= 0 && meta.rating <= 5) return { cameraRating: meta.rating };
  return {};
}

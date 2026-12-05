/**
 * Pure helpers for the V3 engine: file kinds, keys, the undo history, snapshot counts, sizes and file names.
 * No DOM, no workers, no storage: everything here is unit-tested under Node (`helpers.test.ts`).
 */
import { cleanPerspective, hasPerspective } from '../../core/perspective';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { recipeAtStrength } from '../../core/autoDevelop';
import {
  AUTO_DENOISE_BACKGROUND_MASK, AUTO_DENOISE_MASK, AUTO_PARTS as CORE_AUTO_PARTS, AUTO_SEPARATION_MASK, AUTO_SUBJECT_MASK, cleanOffParts, isAutoPartId,
  recipeWithoutParts, setPartOff, splitAutoParts,
} from '../../core/autoParts';
import { HEIF_EXTENSIONS, RAW_FORMATS, looksLikeHeif } from '../../core/rawFormats';
import { cropRectangle, MIN_CROP_SIZE, type PhotoFraming } from '../../core/photoFraming';
import { master16Blocker } from '../../core/master16';
import { coreBudget, measureWorkers } from '../../core/v3LaneBudget';
import { validCurve, validMixer } from '../../core/curveMixer';
import { cleanSubjectName } from '../../core/subjectName';
import { sanitiseCollections, sanitiseKeywords } from '../../core/keywordsCollections';
import { validHeal } from '../../core/heal';
import { cleanLutRef } from '../../core/cubeLut';
import { validMasks, type Mask, type SubjectGrid } from '../../core/maskTypes';
import type { V3AutoPart, V3AutoResult, V3Box, V3Decision, V3Exif, V3Kind, V3Photo, V3Snapshot } from '../contract';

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

/**
 * Measure workers while an import runs alone: the core budget's import lane (src/core/v3LaneBudget.ts). The engine sizes
 * its pool from the live budget; this is for tools that measure as the app would (scripts/calibrate).
 */
export function poolSize(hardwareConcurrency: number | undefined): number {
  return measureWorkers(coreBudget({ cores: hardwareConcurrency, activity: { importing: true, editing: false, exporting: false } }));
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
  /** How the pick is prepared: true = by hand (opened as shot), false = with Auto (absent until first prepared). */
  byHand?: boolean;
  /** An original's second versions, by number (absent when it has none); each is kept under `<key>#copy<n>`. */
  copies?: number[];
  /** The subject name the person gave (absent when they gave none; the species suggestion is never stored here). */
  subjectName?: string;
  /** The person's keywords and manual collections (absent when none). */
  keywords?: string[];
  collections?: string[];
  /**
   * What Auto found when the pick was prepared (its recipe, steps, verdict, subject and denoise), kept so a reopened pick
   * is ready at once and is only drawn again when opened, never analysed again by itself. Absent until prepared.
   */
  auto?: V3AutoResult;
}

const AUTO_VERDICTS = new Set(['improved', 'looks-good', 'left-as-shot']);
const finiteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A kept Auto result read back, checked like everything else from storage; anything unexpected means none. */
export function sanitiseAuto(value: unknown): V3AutoResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!v.recipe || typeof v.recipe !== 'object' || Array.isArray(v.recipe) || !isRecipeShape(v.recipe as Record<string, unknown>)) return null;
  if (typeof v.verdict !== 'string' || !AUTO_VERDICTS.has(v.verdict)) return null;
  if (!Array.isArray(v.steps) || !v.steps.every((s) => s && typeof s === 'object' && typeof (s as { key?: unknown }).key === 'string'
    && ((s as { value?: unknown }).value === undefined || finiteNumber((s as { value?: unknown }).value)))) return null;
  if (v.reason !== null && typeof v.reason !== 'string') return null;
  const d = v.denoise as Record<string, unknown> | undefined;
  if (!d || !finiteNumber(d.global) || !finiteNumber(d.background) || !finiteNumber(d.subject)) return null;
  const s = v.subject as Record<string, unknown> | null | undefined;
  if (s !== null && s !== undefined) {
    const grid = s.grid as Record<string, unknown> | undefined;
    const box = s.box as Record<string, unknown> | undefined;
    if (!grid || !finiteNumber(grid.w) || !finiteNumber(grid.h) || typeof grid.data !== 'string') return null;
    if (!box || !['x', 'y', 'w', 'h'].every((k) => finiteNumber(box[k]))) return null;
  }
  return structuredClone(value) as V3AutoResult;
}

/** The hand changes the V3 tools write that are not plain numbers, each with the core check the renderers use. */
const MANUAL_SHAPES: Readonly<Record<string, (value: unknown) => boolean>> = {
  curve: validCurve, mixer: validMixer, masks: validMasks, heal: validHeal, lut: (v: unknown) => cleanLutRef(v) !== undefined,
};

/**
 * Hand changes read back: plain keys with finite numbers, plus a curve, mixer, masks or heal spots that pass their
 * shape check (copied, so storage never shares objects with the recipe). Anything else is dropped, never trusted.
 */
function sanitiseManual(value: unknown): Partial<PhotoEdit> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (!/^[A-Za-z]+$/.test(key)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (Object.hasOwn(MANUAL_SHAPES, key) && MANUAL_SHAPES[key](v)) out[key] = structuredClone(v);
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
  const copies = Array.isArray(v.copies)
    ? [...new Set(v.copies.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 2 && n <= 99))].sort((x, y) => x - y)
    : [];
  const subjectName = cleanSubjectName(typeof v.subjectName === 'string' ? v.subjectName : null);
  const keywords = sanitiseKeywords(v.keywords);
  const collections = sanitiseCollections(v.collections);
  return {
    decision, rating, picked, recipe, strength, ...(manual ? { manual } : {}), ...(off.length ? { off } : {}),
    ...(framing && !isWholeFrame(framing) ? { framing } : {}), ...(copies.length ? { copies } : {}),
    ...(typeof v.byHand === 'boolean' ? { byHand: v.byHand } : {}),
    ...(subjectName ? { subjectName } : {}),
    ...(keywords.length ? { keywords } : {}), ...(collections.length ? { collections } : {}),
    ...(recipe && sanitiseAuto(v.auto) ? { auto: sanitiseAuto(v.auto)! } : {}),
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
 * The automatic edit's eight parts. The split (which fields and masks each part owns, and the background pair as one
 * part) is P2's pure `src/core/autoParts.ts`, following spec section 4; the engine only adds its own recipe order.
 */
export const AUTO_PARTS: readonly V3AutoPart[] = CORE_AUTO_PARTS;

/** Auto's own mask ids of each part, so a hand-carried mask list loses them too. */
const PART_MASKS: Readonly<Record<V3AutoPart, readonly string[]>> = {
  lift: [], highlights: [], cast: [], points: [], finish: [], noise: [],
  background: [AUTO_DENOISE_MASK, AUTO_DENOISE_BACKGROUND_MASK],
  subject: [AUTO_SUBJECT_MASK],
  separation: [AUTO_SEPARATION_MASK],
};

/** The parts this automatic recipe actually uses, in the fixed order. */
export function autoPartsIn(auto: PhotoEdit): V3AutoPart[] {
  return splitAutoParts(auto).parts.map((part) => part.id);
}

/** The automatic recipe without the parts switched off: their fields back to neutral, their masks removed. */
export function withoutParts(auto: PhotoEdit, off: readonly V3AutoPart[] | undefined): PhotoEdit {
  if (!off?.length) return auto;
  return recipeWithoutParts(auto, off);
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
  let next = cleanOffParts(off);
  for (const part of parts) if (isAutoPartId(part)) next = setPartOff(next, part, on);
  return next;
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
  const keystone = cleanPerspective(v.perspective);
  if (keystone) framing.perspective = keystone;
  if (v.free === true) framing.free = true;
  return master16Blocker(undefined, framing) ? null : framing;
}

/**
 * A box of the whole picture in the coordinates of the framed picture (a plain crop), clipped; null when it falls outside
 * or when the frame turns or straightens the picture (then the formats frame without it, and say so).
 */
export function boxInFrame(box: V3Box | null, framing: PhotoFraming | null | undefined, width: number, height: number): V3Box | null {
  if (!box || !framing || isWholeFrame(framing)) return box;
  if (framing.turns !== 0 || framing.straighten !== 0 || hasPerspective(framing.perspective) || !(width > 0) || !(height > 0)) return null;
  const crop = cropRectangle(width, height, framing);
  const x0 = Math.max(0, (box.x * width - crop.x) / crop.width), y0 = Math.max(0, (box.y * height - crop.y) / crop.height);
  const x1 = Math.min(1, ((box.x + box.w) * width - crop.x) / crop.width), y1 = Math.min(1, ((box.y + box.h) * height - crop.y) / crop.height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** True when a framing changes nothing (the whole picture, upright, not straightened). */
export function isWholeFrame(framing: PhotoFraming | null | undefined): boolean {
  return !framing || (framing.ratio === null && framing.turns === 0 && framing.straighten === 0 && !hasPerspective(framing.perspective) && (framing.size ?? 1) >= 1);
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

/**
 * The best-measured frame of each group (highest score, earlier on a tie). The Best tier comes from this alone: the
 * person's stars, keeps and set-asides order a group for them but never change which frame is measured Best.
 */
export function measuredTopIds(items: readonly { id: string; groupId: string; score: number; order: number }[]): Set<string> {
  const top = new Map<string, { id: string; score: number; order: number }>();
  for (const item of items) {
    if (!Number.isFinite(item.score)) continue;
    const now = top.get(item.groupId);
    if (!now || item.score > now.score || (item.score === now.score && item.order < now.order)) top.set(item.groupId, item);
  }
  return new Set([...top.values()].map((item) => item.id));
}

/**
 * How long a WebAssembly RAW develop may run before it is stopped: 240 s up to 40 MB, then longer for larger files, at
 * most 10 min. A 60 MB lossless 45 MP NEF took 100 to 240 s on the lead's laptop, so a fixed 240 s left a busy machine
 * on the camera's embedded preview (owner, 30 Nov). The limit counts from when the decoder starts the file.
 */
export function developTimeoutMs(bytes: number): number {
  const base = 240_000;
  if (!Number.isFinite(bytes) || bytes <= 40 * 1024 * 1024) return base;
  return Math.min(600_000, Math.round(base * (bytes / (40 * 1024 * 1024))));
}

// ------------------------------------------------------------------ a subject outline that arrived after the edit

/** Auto's own masks that follow the automatic subject (the subject lift, the background-denoise pair and the separation). */
export const AUTO_SUBJECT_MASK_IDS: readonly string[] = [AUTO_SUBJECT_MASK, AUTO_DENOISE_MASK, AUTO_DENOISE_BACKGROUND_MASK, AUTO_SEPARATION_MASK];

const followsSubject = (mask: Mask): mask is Extract<Mask, { kind: 'subject' }> => mask.kind === 'subject' && AUTO_SUBJECT_MASK_IDS.includes(mask.id);
/** Painted on by hand (brush strokes refine it): never replaced. */
const handTouched = (mask: Extract<Mask, { kind: 'subject' }>) => (mask.strokes?.length ?? 0) > 0;

/** Does this recipe use Auto's subject masks (so swapping the subject would change the picture)? */
export function usesAutoSubject(recipe: Pick<PhotoEdit, 'masks'> | null | undefined): boolean {
  return Boolean(recipe?.masks?.some(followsSubject));
}

/** The grid of Auto's subject masks in this recipe (they share one), or null. */
export function autoSubjectGridOf(recipe: Pick<PhotoEdit, 'masks'> | null | undefined): string | null {
  const mask = recipe?.masks?.find(followsSubject);
  return mask && mask.kind === 'subject' ? mask.grid.data : null;
}

/**
 * The mask list with Auto's subject masks redrawn on a new subject (`grid`, `confidence`), each keeping its own edit,
 * invert and feather. A mask painted on by hand, and every mask of the person's own, is left exactly as it is. The same
 * array is returned when nothing changed.
 */
export function withAutoSubjectGrid<T extends Pick<PhotoEdit, 'masks'>>(recipe: T, grid: SubjectGrid, confidence: 'high' | 'medium' | 'low'): T {
  if (!recipe.masks?.length) return recipe;
  let changed = false;
  const masks = recipe.masks.map((mask) => {
    if (!followsSubject(mask) || handTouched(mask)) return mask;
    changed = true;
    const { detail: _detail, ...rest } = mask;
    return { ...rest, grid: { ...grid }, confidence };
  });
  return changed ? { ...recipe, masks } : recipe;
}

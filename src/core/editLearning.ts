/**
 * Edit learning (owner, 30 Nov 2026: "a record of original vs final … logging the camera make and model … to fine tune
 * our automatic edit suggestions and tailor to the individual user").
 *
 * Pure rules, no storage and no network (the personal model that learns from these is src/core/editStyle.ts):
 *   - `editRecord`: one record per photo whose edit started from Auto: Auto's proposal, the final values, what the person
 *     did (accepted, edited, rejected), the camera make and model, lens, ISO and shutter as buckets, the subject kind and
 *     scene kind the pipeline already shows, Auto's strength, the app version and the day. Numbers and fixed words only:
 *     no pixels, file names, paths, GPS, serial numbers, free text or times finer than a day.
 *   - `biasPatch`: a per-slider change laid on (or taken off) a recipe, inside each slider's range.
 * Nothing here touches an original: a record is kept beside the recipe and the bias is one ordinary recipe change.
 */
import type { PhotoEdit } from './photoEdits';
import { STYLE_KEYS } from './editStyle';
import { SUBJECT_KINDS, isSubjectKind, type SubjectKind } from './subjectKinds';

/** The Auto sliders learnt from: the global tone and colour Auto writes and a person most often corrects. */
export const LEARNED_SLIDERS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'warmth', 'tint', 'vibrance'] as const;
export type LearnedSlider = (typeof LEARNED_SLIDERS)[number];
export type SliderValues = Partial<Record<LearnedSlider, number>>;

/** Each slider's range in the V3 Fine-tune section (src/v3/ui/sliders.ts), so a tuned value is always one a person could set. */
export const SLIDER_RANGE: Readonly<Record<LearnedSlider, readonly [number, number]>> = {
  exposure: [-5, 5], contrast: [-2, 2], highlights: [-2, 2], shadows: [-2, 2], whites: [-2, 2], blacks: [-2, 2],
  warmth: [-1, 1], tint: [-1, 1], vibrance: [-2, 2],
};

/** The most a fine-tune proposal (tools/learning) may move each slider: small, so a default nudges Auto, never replaces it. */
export const BIAS_LIMITS: Readonly<Record<LearnedSlider, number>> = {
  exposure: 0.8, contrast: 0.4, highlights: 0.5, shadows: 0.5, whites: 0.3, blacks: 0.3, warmth: 0.2, tint: 0.15, vibrance: 0.4,
};

/** Below this a median correction is noise, not a habit (tools/learning). */
export const BIAS_DEADBAND: Readonly<Record<LearnedSlider, number>> = {
  exposure: 0.08, contrast: 0.05, highlights: 0.05, shadows: 0.05, whites: 0.04, blacks: 0.04, warmth: 0.03, tint: 0.03, vibrance: 0.05,
};

export const EDIT_ACTIONS = ['accepted', 'edited', 'rejected'] as const;
export type EditAction = (typeof EDIT_ACTIONS)[number];

/** ISO buckets: each is the top of its range (a photo at ISO 1,000 is in 1600). */
export const ISO_BUCKETS = [100, 200, 400, 800, 1600, 3200, 6400, 12800, 25600, 51200, 102400] as const;
export type IsoBucket = (typeof ISO_BUCKETS)[number];
/** Shutter buckets, fastest first. */
export const SHUTTER_BUCKETS = ['faster-1/2000', '1/2000-1/500', '1/500-1/125', '1/125-1/30', '1/30-1/4', 'slower-1/4'] as const;
export type ShutterBucket = (typeof SHUTTER_BUCKETS)[number];
/** Scene kinds: the subject kinds that describe a whole scene rather than a subject. */
export const SCENE_KINDS = ['landscape', 'seascape', 'sky', 'night-sky', 'building', 'scene'] as const satisfies readonly SubjectKind[];
export type SceneKind = (typeof SCENE_KINDS)[number];

/**
 * What is behind the subject, from the pipeline's own labels (src/core/subjectLabels.ts), never a guess: 'open-sky' when
 * the labels say sky and nothing on the ground; 'other' when they name ground, water, plants, buildings or vehicles;
 * 'unknown' otherwise (no labels pack, or the labels say neither). There is no flight or perch label, so a bird against
 * open sky is NOT claimed to be flying: it is the honest stand-in for the birds-in-flight genre.
 */
export const BACKDROPS = ['open-sky', 'other', 'unknown'] as const;
export type Backdrop = (typeof BACKDROPS)[number];
const GROUND_LABELS: ReadonlySet<string> = new Set(['landscape', 'seascape', 'plant', 'flower', 'building', 'vehicle', 'boat', 'train', 'night-sky']);

export function backdropOf(labels: readonly string[] | null | undefined): Backdrop {
  if (!labels?.length) return 'unknown';
  if (labels.some((label) => GROUND_LABELS.has(label))) return 'other';
  return labels.includes('sky') ? 'open-sky' : 'unknown';
}

export interface EditRecordCamera { make: string; model: string }

/** One photo's record, version 1. Every field is a number, a fixed word, or a cleaned camera/lens name. */
export interface EditRecord {
  v: 1;
  /** YYYY-MM-DD, the day the record was last written (never a finer time). */
  day: string;
  appVersion: string;
  camera: EditRecordCamera | null;
  lens: string | null;
  iso: IsoBucket | null;
  shutter: ShutterBucket | null;
  subjectKind: SubjectKind | null;
  scene: SceneKind | null;
  /** What is behind the subject (see `backdropOf`). */
  backdrop: Backdrop;
  /** Auto's strength behind the final recipe, 0..1. */
  strength: number;
  action: EditAction;
  /** Auto's own proposal (before any personal tuning). */
  proposal: SliderValues;
  /** What the photo ended with. */
  final: SliderValues;
  /** The personal tuning laid on top of Auto for this photo, when there was one. */
  tuning?: SliderValues;
}

const round = (value: number, places = 3) => { const f = 10 ** places; return Math.round(value * f) / f; };
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

/** The learned sliders of a recipe (absent = 0, the neutral value of each). */
export function sliderValues(recipe: Partial<PhotoEdit> | null | undefined): SliderValues {
  const out: SliderValues = {};
  for (const field of LEARNED_SLIDERS) {
    const value = recipe?.[field];
    const [lo, hi] = SLIDER_RANGE[field];
    out[field] = finite(value) ? round(clamp(value, lo, hi)) : 0;
  }
  return out;
}

// ------------------------------------------------------------------ camera, lens and exposure

/** Makers' EXIF names to the short name people use. Anything else keeps its own first word, tidied. */
const MAKERS: readonly [RegExp, string][] = [
  [/^nikon/i, 'Nikon'], [/^canon/i, 'Canon'], [/^sony/i, 'Sony'], [/^fuji/i, 'Fujifilm'],
  [/^(olympus|om digital)/i, 'OM System'], [/^panasonic/i, 'Panasonic'], [/^leica/i, 'Leica'], [/^apple/i, 'Apple'],
  [/^google/i, 'Google'], [/^samsung/i, 'Samsung'], [/^(pentax|ricoh)/i, 'Ricoh'], [/^hasselblad/i, 'Hasselblad'],
  [/^dji/i, 'DJI'], [/^sigma/i, 'Sigma'], [/^gopro/i, 'GoPro'], [/^phase ?one/i, 'Phase One'], [/^xiaomi/i, 'Xiaomi'],
];
/** Letters, digits, spaces and . + - / ( ) only: a serial number or owner name never fits the fields this reads. */
const tidy = (value: unknown, max: number) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[^A-Za-z0-9 .+\-/()]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim()
  : '';

/** "NIKON CORPORATION" + "NIKON Z 8" → { make: 'Nikon', model: 'Z 8' }; null when the file names neither. */
export function normaliseCamera(make: unknown, model: unknown): EditRecordCamera | null {
  const rawMake = tidy(make, 40);
  const rawModel = tidy(model, 60);
  const first = rawMake.split(' ')[0] ?? '';
  const known = MAKERS.find(([pattern]) => pattern.test(rawMake)) ?? (rawMake ? undefined : MAKERS.find(([pattern]) => pattern.test(rawModel)));
  const makeName = known ? known[1] : first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : '';
  // Drop the maker's name from the front of the model ("NIKON Z 8", "Canon EOS R5").
  const words = rawModel.split(' ');
  const lead = words[0] ?? '';
  const isMaker = words.length > 1 && ((known && known[0].test(lead)) || (first && lead.toLowerCase() === first.toLowerCase()));
  const cleanModel = (isMaker ? words.slice(1).join(' ') : rawModel).slice(0, 40).trim();
  if (!makeName && !cleanModel) return null;
  return { make: makeName.slice(0, 24) || 'Unknown', model: cleanModel || 'Unknown' };
}

/** "Nikon Z 8". */
export const cameraLabel = (camera: EditRecordCamera | null) => camera ? `${camera.make} ${camera.model}` : null;

/** A lens name tidied the same way (no serial numbers fit), or null. */
export function normaliseLens(lens: unknown): string | null {
  const value = tidy(lens, 60);
  return value && !/^(unknown|----|0+)$/i.test(value) ? value : null;
}

export function isoBucket(iso: unknown): IsoBucket | null {
  if (!finite(iso) || iso <= 0) return null;
  return ISO_BUCKETS.find((top) => iso <= top) ?? ISO_BUCKETS[ISO_BUCKETS.length - 1];
}

/** Exposure time in seconds to its bucket. */
export function shutterBucket(seconds: unknown): ShutterBucket | null {
  if (!finite(seconds) || seconds <= 0) return null;
  if (seconds < 1 / 2000) return 'faster-1/2000';
  if (seconds < 1 / 500) return '1/2000-1/500';
  if (seconds < 1 / 125) return '1/500-1/125';
  if (seconds < 1 / 30) return '1/125-1/30';
  if (seconds < 1 / 4) return '1/30-1/4';
  return 'slower-1/4';
}

/** The scene kind among the pipeline's labels (already shown in Choose), or null. */
export function sceneOf(labels: readonly string[] | null | undefined): SceneKind | null {
  for (const label of labels ?? []) if ((SCENE_KINDS as readonly string[]).includes(label)) return label as SceneKind;
  return null;
}

// ------------------------------------------------------------------ the record

/** YYYY-MM-DD in UTC: never finer than a day. */
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const ACCEPT_TOLERANCE = 0.02;

/**
 * What the person did with what Auto showed them: 'rejected' when Auto was taken away (strength 0, every part off, or
 * every learned slider back at 0 while Auto had moved some), 'accepted' when the final values are what was shown
 * (Auto's proposal plus any tuning), else 'edited'.
 */
export function editAction(proposal: SliderValues, final: SliderValues, strength: number, tuning: SliderValues = {}, allPartsOff = false): EditAction {
  const moved = LEARNED_SLIDERS.some((f) => Math.abs(proposal[f] ?? 0) > ACCEPT_TOLERANCE);
  const allZero = LEARNED_SLIDERS.every((f) => Math.abs(final[f] ?? 0) <= ACCEPT_TOLERANCE);
  if (strength <= 0.004 || allPartsOff || (moved && allZero)) return 'rejected';
  const shown = (f: LearnedSlider) => (proposal[f] ?? 0) + (tuning[f] ?? 0);
  return LEARNED_SLIDERS.every((f) => Math.abs((final[f] ?? 0) - shown(f)) <= ACCEPT_TOLERANCE) ? 'accepted' : 'edited';
}

export interface EditRecordInput {
  autoRecipe: Partial<PhotoEdit>;
  finalRecipe: Partial<PhotoEdit> | null;
  strength: number;
  allPartsOff?: boolean;
  exif: { make?: unknown; model?: unknown; lens?: unknown; iso?: unknown; exposureTime?: unknown };
  subjectKind?: string | null;
  labels?: readonly string[] | null;
  tuning?: SliderValues | null;
  appVersion: string;
  nowMs: number;
}

export function editRecord(input: EditRecordInput): EditRecord {
  const proposal = sliderValues(input.autoRecipe);
  const final = sliderValues(input.finalRecipe);
  const strength = finite(input.strength) ? round(clamp(input.strength, 0, 1), 2) : 1;
  const tuning = input.tuning && Object.keys(input.tuning).length ? cleanValues(input.tuning) : undefined;
  return {
    v: 1, day: dayOf(input.nowMs), appVersion: /^\d+\.\d+\.\d+$/.test(input.appVersion) ? input.appVersion : '0.0.0',
    camera: normaliseCamera(input.exif.make, input.exif.model), lens: normaliseLens(input.exif.lens),
    iso: isoBucket(input.exif.iso), shutter: shutterBucket(input.exif.exposureTime),
    subjectKind: isSubjectKind(input.subjectKind) ? input.subjectKind : null, scene: sceneOf(input.labels), backdrop: backdropOf(input.labels),
    strength, action: editAction(proposal, final, strength, tuning, input.allPartsOff),
    proposal, final, ...(tuning ? { tuning } : {}),
  };
}

function cleanValues(raw: unknown): SliderValues {
  const out: SliderValues = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const field of LEARNED_SLIDERS) {
    const value = (raw as Record<string, unknown>)[field];
    if (finite(value)) out[field] = round(clamp(value, ...SLIDER_RANGE[field]));
  }
  return out;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CAMERA_PART = /^[A-Za-z0-9 .+\-/()]{1,40}$/;

/** A stored or imported record read back strictly: anything unexpected is dropped, a broken record is null. */
export function sanitiseEditRecord(raw: unknown): EditRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.day !== 'string' || !DAY.test(r.day)) return null;
  if (!(EDIT_ACTIONS as readonly string[]).includes(r.action as string)) return null;
  const cam = r.camera as Record<string, unknown> | null;
  const camera = cam && typeof cam === 'object' && typeof cam.make === 'string' && typeof cam.model === 'string'
    && CAMERA_PART.test(cam.make) && CAMERA_PART.test(cam.model) ? { make: cam.make, model: cam.model } : null;
  const tuning = cleanValues(r.tuning);
  return {
    v: 1, day: r.day, appVersion: typeof r.appVersion === 'string' && /^\d+\.\d+\.\d+$/.test(r.appVersion) ? r.appVersion : '0.0.0',
    camera, lens: typeof r.lens === 'string' ? normaliseLens(r.lens) : null,
    iso: (ISO_BUCKETS as readonly unknown[]).includes(r.iso) ? r.iso as IsoBucket : null,
    shutter: (SHUTTER_BUCKETS as readonly unknown[]).includes(r.shutter) ? r.shutter as ShutterBucket : null,
    subjectKind: isSubjectKind(r.subjectKind) ? r.subjectKind : null,
    scene: (SCENE_KINDS as readonly unknown[]).includes(r.scene) ? r.scene as SceneKind : null,
    backdrop: (BACKDROPS as readonly unknown[]).includes(r.backdrop) ? r.backdrop as Backdrop : 'unknown',
    strength: finite(r.strength) ? clamp(r.strength, 0, 1) : 1, action: r.action as EditAction,
    proposal: cleanValues(r.proposal), final: cleanValues(r.final), ...(Object.keys(tuning).length ? { tuning } : {}),
  };
}

// ------------------------------------------------------------------ tuning patches
// The personal model itself is src/core/editStyle.ts (one learner for V2, V3 and the library calibration); these helpers
// only turn a leaned recipe into an undoable patch and back.

/** The bias laid on top of a recipe, as a recipe patch kept inside each slider's range. Empty when it would change nothing. */
export function biasPatch(recipe: Partial<PhotoEdit> | null | undefined, bias: SliderValues, sign: 1 | -1 = 1): Partial<PhotoEdit> {
  const patch: Partial<Record<LearnedSlider, number>> = {};
  for (const field of LEARNED_SLIDERS) {
    const delta = bias[field];
    if (!finite(delta) || delta === 0) continue;
    const now = finite(recipe?.[field]) ? recipe![field] as number : 0;
    const next = round(clamp(now + sign * delta, ...SLIDER_RANGE[field]));
    if (Math.abs(next - now) > 1e-9) patch[field] = next;
  }
  return patch as Partial<PhotoEdit>;
}

/** True when the recipe's global sliders are still exactly Auto's (nothing changed by hand or by tuning yet). */
export function untouchedAuto(recipe: Partial<PhotoEdit> | null | undefined, auto: Partial<PhotoEdit> | null | undefined): boolean {
  if (!recipe || !auto) return false;
  const value = (edit: Partial<PhotoEdit>, key: string) => { const v = (edit as Record<string, unknown>)[key]; return finite(v) ? v : 0; };
  return [...new Set<string>([...LEARNED_SLIDERS, ...STYLE_KEYS])].every((key) => Math.abs(value(recipe, key) - value(auto, key)) < 1e-6);
}

/** Every subject kind and scene word a record may carry (for the server's and the tool's allowlists). */
export const RECORD_VOCABULARY = { subjectKinds: SUBJECT_KINDS, scenes: SCENE_KINDS, backdrops: BACKDROPS, isoBuckets: ISO_BUCKETS, shutterBuckets: SHUTTER_BUCKETS, actions: EDIT_ACTIONS, sliders: LEARNED_SLIDERS };

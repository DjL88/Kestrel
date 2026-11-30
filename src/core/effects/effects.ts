/**
 * The Effects registry: one-click creative effects for the Edit place. Each entry has an id, an i18n name key, default
 * parameters (so one tap works), at most two sliders plus an optional handle, whether it needs a subject mask, and how
 * far it reaches (for strip rendering). applyEffect never guesses: when an effect needs a mask and the subject mask is
 * missing, empty or low confidence, it returns a reason key instead.
 *
 * A recipe is { id, params, version }: small, serialisable, deterministic, so Undo and reopen give the same picture.
 */
import {
  type EffectImage, type EffectMask, type EffectOutcome, type FrameWindow, clamp, maskCentre, maskCoverage, resizeMask, runInStrips,
  shrinkRgb16, wholeFrame,
} from './common';
import {
  CLASSIC_BW_DEFAULTS, type ClassicBwParams, FILM_DEFAULTS, type FilmParams, SOFT_GLOW_DEFAULTS, type SoftGlowParams,
  VIGNETTE_DEFAULTS, type VignetteParams, classicBw, film, isBwPreset, softGlow, softGlowReach, vignette,
} from './classicLooks';
import { COLOUR_POP_DEFAULTS, type ColourPopParams, colourPop, colourPopReach, resolveColourPick } from './colourPop';
import { MINIATURE_DEFAULTS, type MiniatureParams, miniature, miniatureReach } from './miniature';
import { MOTION_BEHIND_DEFAULTS, type MotionBehindParams, motionBehind } from './motionBehind';
import { MOTION_TRAIL_DEFAULTS, type MotionTrailParams, motionTrail, motionTrailReach } from './motionTrail';
import { ZOOM_BURST_DEFAULTS, type ZoomBurstParams, zoomBurst } from './zoomBurst';

export interface EffectParamsById {
  colourPop: ColourPopParams;
  motionBehind: MotionBehindParams;
  motionTrail: MotionTrailParams;
  zoomBurst: ZoomBurstParams;
  miniature: MiniatureParams;
  classicBw: ClassicBwParams;
  film: FilmParams;
  softGlow: SoftGlowParams;
  vignette: VignetteParams;
}
export type EffectId = keyof EffectParamsById;
export const EFFECT_IDS: readonly EffectId[] = ['colourPop', 'motionBehind', 'motionTrail', 'zoomBurst', 'miniature', 'classicBw', 'film', 'softGlow', 'vignette'];

export interface EffectRecipe<K extends EffectId = EffectId> { id: K; params: EffectParamsById[K]; version: 1 }

export interface EffectSlider { key: string; min: number; max: number; step: number }
export type EffectHandle = 'angle' | 'centre' | 'band' | 'pick' | null;

/** Reason keys (i18n) applyEffect can return instead of a picture. */
export const EFFECT_REASONS = {
  maskMissing: 'effects.needsMask.missing',
  maskEmpty: 'effects.needsMask.empty',
  maskLowConfidence: 'effects.needsMask.lowConfidence',
  pickIsGrey: 'effects.colourPop.pickIsGrey',
  pickMissing: 'effects.colourPop.pickMissing',
  unknown: 'effects.unknown',
} as const;

/** Masks covering less of the frame than this are treated as no subject. */
export const MIN_SUBJECT_COVERAGE = 0.003;

export interface EffectDefinition<K extends EffectId = EffectId> {
  id: K;
  nameKey: string;
  /** Every effect here is a creative edit and is labelled so; none claims to correct or reveal anything. */
  labelKey: 'effects.label.creativeEdit';
  defaults: EffectParamsById[K];
  sliders: readonly EffectSlider[];
  handle: EffectHandle;
  needsMask: (params: EffectParamsById[K]) => boolean;
  /** Extra rows a strip needs above and below; null when the effect must see the whole frame. */
  halo: (params: EffectParamsById[K], frame: FrameWindow) => number | null;
  /** Resolve whole-frame inputs (picked colour, subject centre) before strips; may refuse with a reason key. */
  prepare?: (image: EffectImage, mask: EffectMask | null, params: EffectParamsById[K]) => { params: EffectParamsById[K] } | { reason: string };
  run: (image: EffectImage, mask: EffectMask | null, params: EffectParamsById[K], frame: FrameWindow) => EffectImage;
}

const slider = (key: string, min: number, max: number, step = 1): EffectSlider => ({ key, min, max, step });
const always = () => true;
const never = () => false;
const LABEL = 'effects.label.creativeEdit' as const;

export const EFFECTS: { [K in EffectId]: EffectDefinition<K> } = {
  colourPop: {
    id: 'colourPop', nameKey: 'effects.colourPop.name', labelKey: LABEL, defaults: COLOUR_POP_DEFAULTS,
    sliders: [slider('strength', 0, 100), slider('softEdge', 0, 100)], handle: 'pick',
    needsMask: (p) => p.mode === 'subject',
    halo: (p, f) => colourPopReach(p, f),
    prepare: (image, _mask, p) => {
      if (p.mode !== 'colour') return { params: p };
      if (!p.pick) return { reason: EFFECT_REASONS.pickMissing };
      const target = resolveColourPick(image, p.pick);
      return target ? { params: { ...p, target } } : { reason: EFFECT_REASONS.pickIsGrey };
    },
    run: (image, mask, p, f) => colourPop(image, mask, p, f),
  },
  motionBehind: {
    id: 'motionBehind', nameKey: 'effects.motionBehind.name', labelKey: LABEL, defaults: MOTION_BEHIND_DEFAULTS,
    sliders: [slider('length', 0.5, 15, 0.1), slider('softEdge', 0, 100)], handle: 'angle',
    needsMask: always, halo: () => null, // the background fill sees the whole frame
    run: (image, mask, p, f) => motionBehind(image, mask!, p, f),
  },
  motionTrail: {
    id: 'motionTrail', nameKey: 'effects.motionTrail.name', labelKey: LABEL, defaults: MOTION_TRAIL_DEFAULTS,
    sliders: [slider('length', 2, 40, 0.5), slider('strength', 0, 100)], handle: 'angle',
    needsMask: always, halo: (p, f) => motionTrailReach(p, f),
    run: (image, mask, p, f) => motionTrail(image, mask!, p, f),
  },
  zoomBurst: {
    id: 'zoomBurst', nameKey: 'effects.zoomBurst.name', labelKey: LABEL, defaults: ZOOM_BURST_DEFAULTS,
    sliders: [slider('amount', 0, 100), slider('softEdge', 0, 100)], handle: 'centre',
    needsMask: always, halo: () => null,
    prepare: (_image, mask, p) => ({ params: p.centre || !mask ? p : { ...p, centre: maskCentre(mask) ?? { x: 0.5, y: 0.5 } } }),
    run: (image, mask, p, f) => zoomBurst(image, mask!, p, f),
  },
  miniature: {
    id: 'miniature', nameKey: 'effects.miniature.name', labelKey: LABEL, defaults: MINIATURE_DEFAULTS,
    sliders: [slider('bandSize', 2, 80), slider('blur', 0, 100)], handle: 'band',
    needsMask: never, halo: (p, f) => miniatureReach(p, f),
    run: (image, _m, p, f) => miniature(image, p, f),
  },
  classicBw: {
    id: 'classicBw', nameKey: 'effects.classicBw.name', labelKey: LABEL, defaults: CLASSIC_BW_DEFAULTS,
    sliders: [slider('contrast', -100, 100), slider('strength', 0, 100)], handle: null,
    needsMask: never, halo: () => 0,
    run: (image, _m, p) => classicBw(image, p),
  },
  film: {
    id: 'film', nameKey: 'effects.film.name', labelKey: LABEL, defaults: FILM_DEFAULTS,
    sliders: [slider('fade', 0, 100), slider('grain', 0, 100)], handle: null,
    needsMask: never, halo: () => 0,
    run: (image, _m, p, f) => film(image, p, f),
  },
  softGlow: {
    id: 'softGlow', nameKey: 'effects.softGlow.name', labelKey: LABEL, defaults: SOFT_GLOW_DEFAULTS,
    sliders: [slider('amount', 0, 100), slider('radius', 0.2, 5, 0.1)], handle: null,
    needsMask: never, halo: (p, f) => softGlowReach(p, f),
    run: (image, _m, p, f) => softGlow(image, p, f),
  },
  vignette: {
    id: 'vignette', nameKey: 'effects.vignette.name', labelKey: LABEL, defaults: VIGNETTE_DEFAULTS,
    sliders: [slider('amount', -100, 100), slider('midpoint', 0, 100)], handle: null,
    needsMask: never, halo: () => 0,
    run: (image, _m, p, f) => vignette(image, p, f),
  },
};

export const isEffectId = (v: unknown): v is EffectId => typeof v === 'string' && (EFFECT_IDS as readonly string[]).includes(v);

const num = (v: unknown, fallback: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
const point = (v: unknown): { x: number; y: number } | undefined => {
  if (typeof v !== 'object' || v === null) return undefined;
  const { x, y } = v as Record<string, unknown>;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? { x: clamp(x, 0, 1), y: clamp(y, 0, 1) } : undefined;
};

/**
 * Safe parameters from a stored or incoming recipe: known keys only, numbers clamped to their ranges, anything
 * missing or malformed falls back to the default. Never throws.
 */
export function normaliseParams<K extends EffectId>(id: K, raw: unknown): EffectParamsById[K] {
  const def = EFFECTS[id];
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const d = def.defaults as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { ...d };
  for (const s of def.sliders) out[s.key] = num(r[s.key], d[s.key] as number, s.min, s.max);
  switch (id) {
    case 'colourPop':
      out.mode = r.mode === 'colour' ? 'colour' : 'subject';
      out.preset = isBwPreset(r.preset) ? r.preset : d.preset;
      if (point(r.pick)) out.pick = point(r.pick);
      break;
    case 'motionBehind':
    case 'motionTrail':
      out.angle = num(r.angle, d.angle as number, -360, 360);
      if (id === 'motionTrail') out.copies = Math.round(num(r.copies, d.copies as number, 1, 8));
      break;
    case 'zoomBurst':
      if (point(r.centre)) out.centre = point(r.centre);
      break;
    case 'miniature':
      out.angle = num(r.angle, d.angle as number, -90, 90);
      out.centre = point(r.centre) ?? d.centre;
      break;
    case 'classicBw':
      out.preset = isBwPreset(r.preset) ? r.preset : d.preset;
      break;
    case 'film':
      out.grainSize = num(r.grainSize, d.grainSize as number, 0.5, 4);
      out.seed = Math.round(num(r.seed, d.seed as number, 0, 2 ** 31 - 1));
      break;
    default:
      break;
  }
  return out as unknown as EffectParamsById[K];
}

/** Why a mask can't be used, or null when it can. */
export function maskProblem(mask: EffectMask | null | undefined): string | null {
  if (!mask) return EFFECT_REASONS.maskMissing;
  if (mask.confidence === 'low') return EFFECT_REASONS.maskLowConfidence;
  if (maskCoverage(mask) < MIN_SUBJECT_COVERAGE) return EFFECT_REASONS.maskEmpty;
  return null;
}

interface Prepared<K extends EffectId> { def: EffectDefinition<K>; params: EffectParamsById[K]; mask: EffectMask | null }

function prepare<K extends EffectId>(id: K, image: EffectImage, mask: EffectMask | null, rawParams?: unknown): Prepared<K> | { reason: string } {
  if (!isEffectId(id)) return { reason: EFFECT_REASONS.unknown };
  const def = EFFECTS[id] as EffectDefinition<K>;
  let params = normaliseParams(id, rawParams ?? def.defaults);
  const sized = mask ? resizeMask(mask, image.width, image.height) : null;
  if (def.needsMask(params)) {
    const problem = maskProblem(sized);
    if (problem) return { reason: problem };
  }
  if (def.prepare) {
    const p = def.prepare(image, sized, params);
    if ('reason' in p) return p;
    params = p.params;
  }
  return { def, params, mask: sized };
}

/** Apply an effect to the whole picture. Pure: returns a new picture, or a reason key. */
export function applyEffect<K extends EffectId>(id: K, image: EffectImage, mask: EffectMask | null, params?: Partial<EffectParamsById[K]> | unknown): EffectOutcome {
  const p = prepare(id, image, mask, params);
  if ('reason' in p) return { ok: false, reason: p.reason };
  return { ok: true, image: p.def.run(image, p.mask, p.params, wholeFrame(image)) };
}

/**
 * Apply an effect a band of rows at a time (for full-size export with bounded memory). Effects that need the whole
 * frame (halo null) run whole. Strip-safe effects match applyEffect to within one level of 65535.
 */
export function applyEffectInStrips<K extends EffectId>(
  id: K, image: EffectImage, mask: EffectMask | null, params: Partial<EffectParamsById[K]> | unknown, rows = 256,
): EffectOutcome {
  const p = prepare(id, image, mask, params);
  if ('reason' in p) return { ok: false, reason: p.reason };
  const halo = p.def.halo(p.params, wholeFrame(image));
  if (halo === null || rows >= image.height) return { ok: true, image: p.def.run(image, p.mask, p.params, wholeFrame(image)) };
  return { ok: true, image: runInStrips(image, p.mask, rows, Math.ceil(halo) + 1, (s, m, f) => p.def.run(s, m, p.params, f)) };
}

/**
 * Fast preview: shrink the picture (and mask) so the long edge is at most maxEdge, then apply. Sizes are in per cent of
 * the long edge and positions in fractions of the frame, so the preview shows the same look as the export.
 */
export function applyEffectPreview<K extends EffectId>(
  id: K, image: EffectImage, mask: EffectMask | null, params?: Partial<EffectParamsById[K]> | unknown, maxEdge = 2048,
): EffectOutcome {
  const small = Math.max(image.width, image.height) > maxEdge ? shrinkRgb16(image, maxEdge) : image;
  return applyEffect(id, small, mask, params);
}

/** A recipe with clean parameters, for storing alongside the photo's edit (Undo, reopen). */
export function effectRecipe<K extends EffectId>(id: K, params?: unknown): EffectRecipe<K> {
  return { id, params: normaliseParams(id, params ?? EFFECTS[id].defaults), version: 1 };
}

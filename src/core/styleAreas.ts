/**
 * Style areas (owner, 1 Dec 2026): a style can carry steps for parts of the picture as well as its global sliders, the
 * way Lightroom presets carry masks. "Dramatic sky" darkens the sky and adds contrast there; "Subject pop" lifts the
 * subject a touch and darkens the background; "Soft background" softens the texture behind the subject.
 *
 * A step names an AREA, never a shape, so a style travels between photos: the area is found again on each photo.
 *  - subject: the photo's own trusted subject (the same subject Edit › Masks › Subject uses, v3Masks.subjectLayer).
 *  - background: that subject inverted (v3Masks.backgroundLayer).
 *  - sky: a gradient from the top of the frame limited to the bright tones (v3Masks' model-free sky). Nothing here
 *    recognises a sky, so the UI calls it approximate: "top of the frame, bright parts".
 * A subject or background step on a photo with no trusted subject (none found, or found at low confidence) is SKIPPED,
 * with the reason, never guessed; the rest of the style still goes on.
 *
 * The masks a style places carry the id prefix `style-area-`, so applying another style, changing Strength or removing
 * the style replaces exactly those and never touches the person's own masks or Auto's. They are ordinary recipe masks:
 * the 16-bit export, the GPU preview and the Masks tab draw them with no new code, and they count as layers there.
 *
 * Pure: no DOM. Unit-tested in styleAreas.test.ts.
 */
import { AUTO_MASK_IDS } from './autoParts';
import { MAX_MASKS, validMasks, type LocalEdit, type Mask } from './maskTypes';
import {
  backgroundLayer, gradientLayer, isRangeHelper, layerKind, limitToBrightness, subjectLayer, V3_MAX_LAYERS,
  type MaskBuild, type SubjectForMask,
} from './v3Masks';

export const STYLE_AREAS = ['subject', 'background', 'sky'] as const;
export type StyleArea = (typeof STYLE_AREAS)[number];

/** The local sliders a style area may move (no sharpening or denoise: those depend on the photo's noise). */
export const STYLE_AREA_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'warmth', 'colour', 'vibrance', 'texture', 'clarity'] as const;
export type StyleAreaKey = (typeof STYLE_AREA_KEYS)[number];
export type StyleAreaEdit = Partial<Record<StyleAreaKey, number>>;

/** How far a style area may move each local slider: a leaning, never a cut-out look. */
export const STYLE_AREA_LIMITS: Readonly<Record<StyleAreaKey, number>> = {
  exposure: 0.6, contrast: 0.6, highlights: 0.6, shadows: 0.6, warmth: 0.3, colour: 0.6, vibrance: 0.6, texture: 0.8, clarity: 0.8,
};

export interface StyleAreaStep { area: StyleArea; edit: StyleAreaEdit }

/** The id prefix of every mask a style places. */
export const STYLE_AREA_PREFIX = 'style-area-';
export const styleAreaMaskId = (area: StyleArea) => `${STYLE_AREA_PREFIX}${area}`;
/** True for a style's mask and for its brightness helper. */
export const isStyleAreaMask = (mask: Pick<Mask, 'id'>) => mask.id.startsWith(STYLE_AREA_PREFIX);

/** The sky: a gradient from the top to just past the middle, limited to the bright half of the tones. */
export const SKY_GRADIENT = { from: { x: 0.5, y: 0 }, to: { x: 0.5, y: 0.55 } } as const;
export const SKY_BRIGHTNESS = { low: 0.45, high: 1 } as const;

const round = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Known keys only, finite, clamped to the area limits, rounded, zeros dropped. */
export function cleanAreaEdit(value: unknown): StyleAreaEdit {
  const raw = isObj(value) ? value : {};
  const out: StyleAreaEdit = {};
  for (const key of STYLE_AREA_KEYS) {
    const n = raw[key];
    if (typeof n !== 'number' || !Number.isFinite(n)) continue;
    const v = round(clamp(n, -STYLE_AREA_LIMITS[key], STYLE_AREA_LIMITS[key]));
    if (v !== 0) out[key] = v;
  }
  return out;
}

/** At most one step per area, in STYLE_AREAS order; unknown areas and empty steps are left out. */
export function cleanAreaSteps(value: unknown): StyleAreaStep[] {
  if (!Array.isArray(value)) return [];
  const byArea = new Map<StyleArea, StyleAreaEdit>();
  for (const item of value) {
    if (!isObj(item) || !(STYLE_AREAS as readonly unknown[]).includes(item.area)) continue;
    const area = item.area as StyleArea;
    const edit = cleanAreaEdit(item.edit);
    if (!byArea.has(area) && Object.keys(edit).length) byArea.set(area, edit);
  }
  return STYLE_AREAS.flatMap((area) => (byArea.has(area) ? [{ area, edit: byArea.get(area)! }] : []));
}

/** A step's sliders at `strength` (0..1), rounded to the slider step, zeros dropped. */
export function scaledAreaEdit(edit: StyleAreaEdit, strength: number): LocalEdit {
  const s = clamp(Number.isFinite(strength) ? strength : 0, 0, 1);
  const out: LocalEdit = {};
  for (const key of STYLE_AREA_KEYS) {
    const v = round((edit[key] ?? 0) * s);
    if (v !== 0) out[key] = v;
  }
  return out;
}

/** Why an area step was not placed on this photo (said on screen, never silently dropped). */
export type AreaSkipReason = 'noSubject' | 'lowConfidence' | 'full' | 'invalid';

export interface AreaContext {
  /** The photo's subject, as the Masks tab gets it (the automatic subject), or null when none was found. */
  subject: SubjectForMask | null;
  /** The framing the subject was found for (maskTypes.framingKey). */
  framingKey: string;
}

export interface AreaPlan {
  /** The photo's whole mask list: the person's own and Auto's masks unchanged, the style's areas replaced. */
  masks: Mask[];
  placed: StyleArea[];
  skipped: { area: StyleArea; reason: AreaSkipReason }[];
}

/** The masks without any a style placed. */
export const withoutStyleAreas = (masks: readonly Mask[] | undefined): Mask[] => (masks ?? []).filter((m) => !isStyleAreaMask(m));

/** Layers counted against V3's six: everything but brightness helpers and Auto's own masks (adjustLogic.userLayers). */
const layerCount = (masks: readonly Mask[]) => masks.filter((m) => !isRangeHelper(m) && !AUTO_MASK_IDS.includes(m.id)).length;

function build(area: StyleArea, ctx: AreaContext): MaskBuild {
  const id = styleAreaMaskId(area);
  if (area === 'subject') return subjectLayer(id, ctx.subject, ctx.framingKey);
  if (area === 'background') return backgroundLayer(id, ctx.subject, ctx.framingKey);
  return gradientLayer(id, SKY_GRADIENT.from, SKY_GRADIENT.to);
}

/**
 * The mask list with a style's areas placed at `strength`: any earlier style areas are taken out first (so Strength
 * never compounds and another style never stacks on top), then each step is found again on this photo. Strength 0, or
 * no steps, gives the list back without style areas. Every list returned is valid (maskTypes.validMasks).
 */
export function planStyleAreas(masks: readonly Mask[] | undefined, steps: readonly StyleAreaStep[], strength: number, ctx: AreaContext): AreaPlan {
  let list = withoutStyleAreas(masks);
  const placed: StyleArea[] = [];
  const skipped: AreaPlan['skipped'] = [];
  for (const step of cleanAreaSteps(steps)) {
    const edit = scaledAreaEdit(step.edit, strength);
    if (!Object.keys(edit).length) continue;
    const built = build(step.area, ctx);
    if (!built.ok) { skipped.push({ area: step.area, reason: built.reason === 'lowConfidence' ? 'lowConfidence' : built.reason === 'noSubject' ? 'noSubject' : 'invalid' }); continue; }
    // The sky needs a helper mask as well as its own.
    const room = step.area === 'sky' ? 2 : 1;
    if (layerCount(list) >= V3_MAX_LAYERS || list.length + room > MAX_MASKS) { skipped.push({ area: step.area, reason: 'full' }); continue; }
    let next = [...list, { ...built.mask, edit }];
    if (step.area === 'sky') {
      next = limitToBrightness(next, built.mask.id, 'range', SKY_BRIGHTNESS);
      if (next.length !== list.length + 2) { skipped.push({ area: step.area, reason: 'invalid' }); continue; }
    }
    if (!validMasks(next)) { skipped.push({ area: step.area, reason: 'invalid' }); continue; }
    list = next;
    placed.push(step.area);
  }
  return { masks: list, placed, skipped };
}

/** The style areas on a photo now, read back as steps (their current values, which already include the strength). */
export function styleAreasOn(masks: readonly Mask[] | undefined): StyleAreaStep[] {
  return cleanAreaSteps((masks ?? []).filter((m) => isStyleAreaMask(m) && !isRangeHelper(m) && !m.hidden).map((m) => ({
    area: m.id.slice(STYLE_AREA_PREFIX.length), edit: m.edit,
  })));
}

/**
 * True while the photo's style areas are exactly what `steps` at `strength` would place, for the areas placed (an area
 * skipped on this photo, such as a subject step with no subject, does not count against it).
 */
export function areasStillApplied(masks: readonly Mask[] | undefined, steps: readonly StyleAreaStep[], strength: number): boolean {
  const wanted = new Map(cleanAreaSteps(steps).map((s) => [s.area, scaledAreaEdit(s.edit, strength)]));
  for (const mask of (masks ?? []).filter((m) => isStyleAreaMask(m) && !isRangeHelper(m))) {
    const expected = wanted.get(mask.id.slice(STYLE_AREA_PREFIX.length) as StyleArea);
    if (!expected || mask.hidden) return false;
    for (const key of new Set([...Object.keys(expected), ...Object.keys(mask.edit)])) {
      if (Math.abs(((expected as Record<string, number>)[key] ?? 0) - ((mask.edit as Record<string, number>)[key] ?? 0)) > 1e-3) return false;
    }
  }
  return true;
}

/**
 * The area steps to keep when the person saves this photo's look as their own style: the style areas on it, then the
 * person's own Subject and Background layers (Edit › Masks), first of each, shown and with a slider set. Shapes they
 * placed by hand (gradients, ovals, brushes, tapped areas) belong to this photo and are not kept.
 */
export function areaStepsFromRecipe(masks: readonly Mask[] | undefined): StyleAreaStep[] {
  const steps: { area: StyleArea; edit: unknown }[] = [...styleAreasOn(masks)];
  for (const mask of masks ?? []) {
    if (mask.hidden || isStyleAreaMask(mask) || isRangeHelper(mask) || AUTO_MASK_IDS.includes(mask.id) || mask.kind !== 'subject') continue;
    if ((mask.strokes?.length ?? 0) > 0) continue; // painted by hand: this photo's own
    const kind = layerKind(mask);
    if (kind === 'subject' || kind === 'background') steps.push({ area: kind, edit: mask.edit });
  }
  return cleanAreaSteps(steps);
}

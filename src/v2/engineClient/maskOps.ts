import { MASK_EDIT_KEYS, MAX_MASKS, MAX_MASK_PARTS, createBrushStroke, isCombined, isSimilarAreaMask, maskParts, type MaskEditKey, type Mask, type MaskLimit, type MaskPart } from '../../core/maskTypes';
import type { MaskGeometryField, MaskLayer } from '../ui/contract';
import { selectSimilarText } from '../../i18n/areas/selectSimilar';

/** The sliders a mask offers in V2. Each is a real local control; the range is the core's own (-2 to 2, sharpen from 0). */
export const MASK_SLIDERS = [
  { key: 'exposure', label: 'Exposure', min: -2, max: 2, step: 0.05 },
  { key: 'contrast', label: 'Contrast', min: -2, max: 2, step: 0.05 },
  { key: 'warmth', label: 'Warmth', min: -2, max: 2, step: 0.05 },
  { key: 'colour', label: 'Colour', min: -2, max: 2, step: 0.05 },
  { key: 'clarity', label: 'Clarity', min: -2, max: 2, step: 0.05 },
  { key: 'sharpen', label: 'Sharpen', min: 0, max: 2, step: 0.05 },
  { key: 'denoise', label: 'Colour denoise', min: 0, max: 2, step: 0.05 },
  { key: 'denoiseLuminance', label: 'Grain denoise', min: 0, max: 2, step: 0.05 },
] as const satisfies readonly { key: MaskEditKey; label: string; min: number; max: number; step: number }[];

const layerType = (mask: Mask): MaskLayer['type'] => (mask.kind === 'tonal' ? 'tonal' : mask.kind === 'subject' ? (mask.invert ? 'background' : 'subject') : mask.kind === 'brush' ? 'brush' : mask.kind === 'linear' ? 'gradient' : 'area');
const layerName = (mask: Mask): string => {
  if (mask.kind === 'subject' && mask.id.startsWith('auto-denoise-')) {
    const instance = /-instance-(\d+)-([a-zA-Z0-9]+)$/.exec(mask.id);
    if (instance && !mask.invert) return `Subject ${instance[1]} · ${instance[2][0].toUpperCase() + instance[2].slice(1)}`;
    return mask.invert ? 'Background · Denoise' : 'All subjects · Denoise';
  }
  if (mask.kind === 'radial' && mask.id.startsWith('auto-denoise-')) {
    const eye = /-eye-(\d+)$/.exec(mask.id);
    if (eye) return `Eye ${eye[1]} · Gentle denoise`;
  }
  // Select similar area (useTapSelect.ts): an area of similar colour and brightness, never called a subject. Inverted,
  // it is everything outside that area, and says so.
  if (isSimilarAreaMask(mask)) return mask.kind === 'subject' && mask.invert ? selectSimilarText.layerNameOutside : selectSimilarText.layerName;
  // The Eye mask (Masks › Eye): its id says whether the finder placed it or the person did (the panel words that).
  if (mask.kind === 'radial' && /^eye-(detected|placed)-/.test(mask.id)) return 'Eye';
  if (mask.kind === 'tonal') return { shadows: 'Shadows', highlights: 'Highlights', blacks: 'Blacks', whites: 'Whites', range: 'Brightness range' }[mask.band];
  return mask.kind === 'subject' ? (mask.invert ? 'Background' : 'Subject') : mask.kind === 'brush' ? 'Brush mask' : mask.kind === 'linear' ? 'Gradient' : 'Round area';
};

/** The masks stored on a photo, as the layers the interface lists. Nothing is invented: names and values come from the masks. */
export function masksToLayers(masks: readonly Mask[] | undefined): MaskLayer[] {
  return (masks ?? []).map((mask) => ({
    id: mask.id, name: layerName(mask), type: layerType(mask), visible: !mask.hidden,
    ...(isCombined(mask) ? { parts: maskParts(mask) } : {}),
    invert: mask.invert,
    feather: Math.round(mask.feather * 100), edit: { ...mask.edit, ...(mask.id.startsWith('auto-denoise-') && /-instance-\d+-[a-zA-Z0-9]+$/.test(mask.id) && mask.edit.denoise === undefined ? { denoise: (masks ?? []).find(group => group.id === mask.id.replace(/-instance-\d+-[a-zA-Z0-9]+$/, '') && !group.hidden)?.edit.denoise ?? 0 } : {}) } as Record<string, number>,
    ...(mask.kind === 'tonal' ? { tonal: { band: mask.band, low: mask.low, high: mask.high } } : {}),
    ...(mask.kind === 'brush' || mask.kind === 'subject' ? { strokes: mask.strokes.length } : {}),
    ...(mask.kind === 'radial' ? { geometry: { kind: 'radial' as const, cx: mask.cx, cy: mask.cy, rx: mask.rx, ry: mask.ry, angle: mask.angle ?? 0 } }
      : mask.kind === 'linear' ? { geometry: { kind: 'linear' as const, x1: mask.x1, y1: mask.y1, x2: mask.x2, y2: mask.y2 } } : {}),
  }));
}

export const canAddMask = (masks: readonly Mask[] | undefined) => (masks?.length ?? 0) < MAX_MASKS;
const change = (masks: readonly Mask[] | undefined, id: string, update: (mask: Mask) => Mask): Mask[] => (masks ?? []).map((mask) => (mask.id === id ? update(mask) : mask));

export const toggleMask = (masks: readonly Mask[] | undefined, id: string): Mask[] => change(masks, id, (mask) => (mask.hidden ? { ...mask, hidden: undefined } : { ...mask, hidden: true }));

/** Remove the selected mask. Masks that used it as a part lose that part and are hidden; the person can show them again. */
export const removeMask = (masks: readonly Mask[] | undefined, id: string): Mask[] =>
  (masks ?? []).filter((mask) => mask.id !== id).map((mask) => (maskParts(mask).some((part) => part.id === id)
    ? { ...withParts(mask, maskParts(mask).filter((part) => part.id !== id)), hidden: true } : mask));

/** Store the parts, and the first restricting one as the older `limit` so an older InFlight narrows rather than widens. */
function withParts(mask: Mask, parts: readonly MaskPart[]): Mask {
  const { limit: _limit, parts: _parts, ...rest } = mask;
  if (!parts.length) return rest as Mask;
  const restricting = parts.find((part) => part.mode !== 'add');
  return { ...rest, parts: parts.map((part) => ({ ...part })), ...(restricting ? { limit: { id: restricting.id, mode: restricting.mode as MaskLimit['mode'] } } : {}) } as Mask;
}

/** Set one slider on a mask. The value is held inside the control's range, and a slider at zero is removed so it reads as unset. */
export function setMaskEdit(masks: readonly Mask[] | undefined, id: string, key: string, value: number): Mask[] {
  const slider = MASK_SLIDERS.find((candidate) => candidate.key === key);
  if (!slider || !(MASK_EDIT_KEYS as readonly string[]).includes(key) || !Number.isFinite(value)) return [...(masks ?? [])];
  const clamped = Math.round(Math.min(slider.max, Math.max(slider.min, value)) * 100) / 100;
  return change(masks, id, (mask) => {
    const edit = { ...mask.edit };
    if (clamped === 0 && !(slider.key === 'denoise' && /-instance-\d+-[a-zA-Z0-9]+$/.test(mask.id) && mask.id.startsWith('auto-denoise-'))) delete edit[slider.key]; else edit[slider.key] = clamped;
    return { ...mask, edit };
  });
}

/** Edge softness from the panel's 0 to 100 scale to the mask's 0 to 1. */
export const setMaskFeather = (masks: readonly Mask[] | undefined, id: string, percent: number): Mask[] =>
  change(masks, id, (mask) => ({ ...mask, feather: Number.isFinite(percent) ? Math.min(1, Math.max(0, percent / 100)) : mask.feather }));

/** Edit a genuine mask shape in the framed photo's coordinate space.
 * Invalid values/kind mismatches have no effect; the saved recipe is the
 * same one used by preview, masks and exported pixels. */
export function setMaskGeometry(
  masks: readonly Mask[] | undefined, id: string, field: MaskGeometryField, value: number,
): Mask[] {
  if (!Number.isFinite(value)) return [...(masks ?? [])];
  return change(masks, id, (mask) => {
    if (mask.kind === 'radial') {
      if (!(['cx', 'cy', 'rx', 'ry', 'angle'] as string[]).includes(field)) return mask;
      const bounded = field === 'angle'
        ? Math.max(-180, Math.min(180, Math.round(value)))
        : field === 'rx' || field === 'ry'
          ? Math.max(0.01, Math.min(1, Math.round(value * 1000) / 1000))
          : Math.max(0, Math.min(1, Math.round(value * 1000) / 1000));
      return { ...mask, [field]: bounded };
    }
    if (mask.kind === 'linear') {
      if (!(['x1', 'y1', 'x2', 'y2'] as string[]).includes(field)) return mask;
      const bounded = Math.max(0, Math.min(1, Math.round(value * 1000) / 1000));
      const next = { ...mask, [field]: bounded };
      if (next.x1 === next.x2 && next.y1 === next.y2) return mask;
      return next;
    }
    return mask;
  });
}

/**
 * Combine other masks into this one, in order (add, subtract or intersect). The renderer uses only each other mask's own
 * shape, never its parts, so chains cannot recurse. An invalid list changes nothing.
 */
export function setMaskParts(masks: readonly Mask[] | undefined, id: string, parts: readonly MaskPart[]): Mask[] {
  const list = masks ?? [];
  const used = new Set<string>();
  const valid = parts.length <= MAX_MASK_PARTS && parts.every((part) => {
    const ok = part.id !== id && !used.has(part.id) && list.some((mask) => mask.id === part.id) &&
      (part.mode === 'add' || part.mode === 'subtract' || part.mode === 'intersect');
    used.add(part.id);
    return ok;
  });
  if (!valid) return [...list];
  return change(list, id, (mask) => withParts(mask, parts));
}

/** Set one end of a tonal mask's brightness range. Ends are held in 0 to 1 and at least 0.02 apart, so the range never collapses. */
export function setMaskTonalRange(masks: readonly Mask[] | undefined, id: string, end: 'low' | 'high', value: number): Mask[] {
  if (!Number.isFinite(value)) return [...(masks ?? [])];
  return change(masks, id, (mask) => {
    if (mask.kind !== 'tonal') return mask;
    const v = Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
    return end === 'low' ? { ...mask, low: Math.min(v, mask.high - 0.02) } : { ...mask, high: Math.max(v, mask.low + 0.02) };
  });
}

/** Invert the selection of a mask: what it selected is left alone and the rest is adjusted. Setting it twice restores it. */
export const setMaskInvert = (masks: readonly Mask[] | undefined, id: string, invert: boolean): Mask[] =>
  change(masks, id, (mask) => (mask.invert === !!invert ? mask : { ...mask, invert: !!invert }));

/** The most brush strokes one mask keeps, and the most coordinates (x, y pairs flattened) one stroke keeps. */
export const MAX_BRUSH_STROKES = 300;
export const MAX_STROKE_VALUES = 3000;

/** True for the masks a brush can paint on: brush masks, and subject or background masks (paint adds, erase removes). */
export const isPaintable = (mask: Pick<Mask, 'kind'> | undefined): boolean => mask?.kind === 'brush' || mask?.kind === 'subject';

/** One painted stroke: x, y pairs 0 to 1 across the framed photo, the radius in widths of the photo, and whether it erases. */
export interface PaintedStroke { points: number[]; radius: number; erase: boolean }

/**
 * Add one brush stroke to a brush, subject or background mask. Returns the masks unchanged (the same array) when the mask
 * cannot take paint, already holds MAX_BRUSH_STROKES, or the stroke has no usable point, so nothing is recorded in History.
 * Points are clamped to the photo and the stroke is cut at MAX_STROKE_VALUES. On an inverted mask the stroke is stored as its
 * opposite, so painting always adds to what the person sees selected.
 */
export function addMaskStroke(masks: readonly Mask[] | undefined, id: string, stroke: PaintedStroke): Mask[] {
  const list = (masks ?? []) as Mask[];
  const target = list.find((mask) => mask.id === id);
  if (!target || (target.kind !== 'brush' && target.kind !== 'subject') || target.strokes.length >= MAX_BRUSH_STROKES) return list;
  const points: number[] = [];
  for (let i = 0; i + 1 < stroke.points.length && points.length < MAX_STROKE_VALUES; i += 2) {
    const x = stroke.points[i], y = stroke.points[i + 1];
    if (Number.isFinite(x) && Number.isFinite(y)) points.push(Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y)));
  }
  if (points.length < 2 || !Number.isFinite(stroke.radius) || stroke.radius <= 0) return list;
  const radius = Math.min(0.5, Math.max(0.002, stroke.radius));
  const painted = createBrushStroke(points, radius, stroke.erase, target.invert);
  return list.map((mask) => (mask === target && (mask.kind === 'brush' || mask.kind === 'subject') ? { ...mask, strokes: [...mask.strokes, painted] } : mask));
}

/** One restricting part (the older single limit), or none. */
export function setMaskLimit(masks: readonly Mask[] | undefined, id: string, limit: MaskLimit | null): Mask[] {
  if (limit && limit.mode !== 'intersect' && limit.mode !== 'subtract') return [...(masks ?? [])];
  return setMaskParts(masks, id, limit ? [limit] : []);
}

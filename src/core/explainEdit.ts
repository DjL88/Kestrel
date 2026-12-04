/**
 * X10 "Explain the edit": the Light check says WHY in plain words with a measured number, and offers exactly one
 * conventional, reversible step (one slider, one Undo) through the existing recipe path. No model, no generated pixels.
 *
 * Every number comes from the displayed proxy: the share of pixels at pure white or pure black, or the subject box's
 * mean linear luminance against mid-grey (18%) in stops. Headroom for brightening is measured from the 99.5th
 * percentile of the frame's luminance, so the step never pushes more of the picture past white than it already is.
 * When nothing can be measured (no proxy, no trusted subject) there is no advice: unknown stays unknown.
 *
 * Pure: no DOM. Unit-tested in explainEdit.test.ts.
 */
import type { PhotoEdit } from './photoEdits';

export type AdviceField = 'exposure' | 'highlights' | 'shadows';

export interface EditAdvice {
  /** i18n key of the reason sentence. */
  key: 'explainSubjectDark' | 'explainSubjectClipped' | 'explainHighlights' | 'explainShadows';
  /** Measured values for the sentence: `stops` (one decimal) or `share` (a fraction 0..1). */
  values: { stops?: number; share?: number };
  /** The one slider the step moves, and by how much (added to the current value). */
  field: AdviceField;
  delta: number;
}

export interface AdviceInput {
  proxy: { data: Uint8ClampedArray; width: number; height: number };
  /** A trusted subject box (fractions of the picture), or null. */
  subject: { x: number; y: number; w: number; h: number } | null;
  highlights: number | null;
  shadows: number | null;
  subjectClip: number | null;
}

/** Slider limits, as in src/v3/ui/sliders.ts (EV for exposure; -2..2 for tone). */
export const ADVICE_LIMITS: Readonly<Record<AdviceField, readonly [number, number]>> = {
  exposure: [-5, 5], highlights: [-2, 2], shadows: [-2, 2],
};

const MID_GREY = 0.18;
const HIGHLIGHT_STEP = -0.5;
const SHADOW_STEP = 0.5;
const round1 = (v: number) => Math.round(v * 10) / 10;
const linear = (c8: number) => { const c = c8 / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** Linear luminance (0..1) of one 8-bit display-encoded RGB pixel. */
export function linearLuminance(r: number, g: number, b: number): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Stops the subject box sits below mid-grey, and the frame's headroom in stops before its 99.5th percentile reaches white. */
export function subjectStops(proxy: AdviceInput['proxy'], box: NonNullable<AdviceInput['subject']>): { below: number; headroom: number } | null {
  const { data, width, height } = proxy;
  const x0 = Math.floor(box.x * width), x1 = Math.ceil((box.x + box.w) * width);
  const y0 = Math.floor(box.y * height), y1 = Math.ceil((box.y + box.h) * height);
  let sum = 0, n = 0;
  const all = new Float32Array(width * height);
  for (let p = 0, i = 0; p < all.length; p += 1, i += 4) {
    const y = linearLuminance(data[i], data[i + 1], data[i + 2]);
    all[p] = y;
    const px = p % width, py = (p - px) / width;
    if (px >= x0 && px < x1 && py >= y0 && py < y1) { sum += y; n += 1; }
  }
  if (!n) return null;
  const mean = sum / n;
  if (!(mean > 0)) return null; // pure black: how far below cannot be measured
  all.sort();
  const p995 = all[Math.min(all.length - 1, Math.floor(all.length * 0.995))];
  return { below: Math.log2(MID_GREY / mean), headroom: p995 > 0 ? Math.max(0, Math.log2(1 / p995)) : 0 };
}

/**
 * The one piece of advice for the Light check, in the same priority as its headline: clipped subject or highlights,
 * then clipped shadows, then a dark subject. Null when nothing measured needs a step.
 */
export function explainLight(input: AdviceInput, look: { highlight: number; subjectClip: number; shadow: number }): EditAdvice | null {
  if (input.subjectClip !== null && input.subjectClip >= look.subjectClip) {
    return { key: 'explainSubjectClipped', values: { share: input.subjectClip }, field: 'highlights', delta: HIGHLIGHT_STEP };
  }
  if (input.highlights !== null && input.highlights >= look.highlight) {
    return { key: 'explainHighlights', values: { share: input.highlights }, field: 'highlights', delta: HIGHLIGHT_STEP };
  }
  if (input.shadows !== null && input.shadows >= look.shadow) {
    return { key: 'explainShadows', values: { share: input.shadows }, field: 'shadows', delta: SHADOW_STEP };
  }
  if (!input.subject) return null;
  const s = subjectStops(input.proxy, input.subject);
  if (!s || s.below < 0.5) return null;
  const delta = round1(Math.min(s.below, s.headroom, 2));
  if (delta < 0.1) return null;
  return { key: 'explainSubjectDark', values: { stops: round1(s.below) }, field: 'exposure', delta };
}

/** The recipe patch for an advice step: the current value plus the delta, kept inside the slider's limits. */
export function adviceStep(advice: Pick<EditAdvice, 'field' | 'delta'>, recipe: PhotoEdit): Partial<PhotoEdit> {
  const [lo, hi] = ADVICE_LIMITS[advice.field];
  const now = (recipe[advice.field] as number | undefined) ?? 0;
  return { [advice.field]: Math.round(Math.min(hi, Math.max(lo, now + advice.delta)) * 100) / 100 };
}

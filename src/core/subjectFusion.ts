/**
 * Which subject box to use: the detector's boxes fused with the camera's autofocus point (pure, subjectFusion.test.ts).
 *
 * The camera's AF point says where the photographer aimed; a detector says where things are. When a detection holds or
 * overlaps the AF point, that detection is the subject (the photographer meant it). When none does, the strongest
 * detection is used but marked as disagreeing with the AF point, so it is never treated as certain. With no detection,
 * the AF box itself is the subject hint. With neither, there is no subject: unknown stays unknown.
 *
 * Boxes are fractions 0..1 of the upright picture.
 */
export interface UnitBox { x: number; y: number; w: number; h: number }

export interface BoxCandidate { box: UnitBox; score: number; label: string }

export type FusionSource = 'detector-at-focus' | 'detector' | 'focus-point' | 'none';

export interface FusedSubject {
  box: UnitBox | null;
  label: string | null;
  /** The detector's score for the chosen box (0 when the box is the AF point alone). */
  score: number;
  source: FusionSource;
  /** True when the chosen detection holds the AF point; false when it does not; null when there is no AF point. */
  agreesWithFocus: boolean | null;
  /** Every other kept detection, strongest first (the second bird, the aircraft behind). */
  others: BoxCandidate[];
}

/** Detections below this score are not used as the subject (the same bar as the V2 subject list). */
export const MIN_SUBJECT_SCORE = 0.5;

const area = (b: UnitBox) => Math.max(0, b.w) * Math.max(0, b.h);

export function intersection(a: UnitBox, b: UnitBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const contains = (outer: UnitBox, x: number, y: number) => x >= outer.x && x <= outer.x + outer.w && y >= outer.y && y <= outer.y + outer.h;

/** How well a detection matches the AF box: 1 when it holds the AF centre, else the share of the AF box inside it. */
export function focusMatch(detection: UnitBox, focus: UnitBox): number {
  if (contains(detection, focus.x + focus.w / 2, focus.y + focus.h / 2)) return 1;
  const focusArea = area(focus);
  return focusArea > 0 ? intersection(detection, focus) / focusArea : 0;
}

const validBox = (b: UnitBox | null | undefined): b is UnitBox =>
  !!b && [b.x, b.y, b.w, b.h].every(Number.isFinite) && b.w > 0 && b.h > 0 && b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= 1.01 && b.y + b.h <= 1.01;

export function fuseSubject(detections: readonly BoxCandidate[], focus: UnitBox | null | undefined, minScore = MIN_SUBJECT_SCORE): FusedSubject {
  const kept = detections.filter((d) => validBox(d.box) && Number.isFinite(d.score) && d.score >= minScore).sort((a, b) => b.score - a.score);
  const af = validBox(focus) ? focus : null;
  if (!kept.length) {
    return af
      ? { box: af, label: null, score: 0, source: 'focus-point', agreesWithFocus: true, others: [] }
      : { box: null, label: null, score: 0, source: 'none', agreesWithFocus: null, others: [] };
  }
  if (!af) {
    const [first, ...rest] = kept;
    return { box: first.box, label: first.label, score: first.score, source: 'detector', agreesWithFocus: null, others: rest };
  }
  // Prefer a detection holding the AF centre; among several (a bird on a branch inside a larger "scene" box), the
  // smallest one that holds it, since the AF point sits on the subject, not on the surroundings.
  const scored = kept.map((d) => ({ d, match: focusMatch(d.box, af) }));
  const holding = scored.filter((s) => s.match >= 1).sort((a, b) => area(a.d.box) - area(b.d.box) || b.d.score - a.d.score);
  const overlapping = scored.filter((s) => s.match > 0 && s.match < 1).sort((a, b) => b.match - a.match || b.d.score - a.d.score);
  const chosen = holding[0]?.d ?? overlapping[0]?.d ?? null;
  if (chosen) {
    return { box: chosen.box, label: chosen.label, score: chosen.score, source: 'detector-at-focus', agreesWithFocus: true, others: kept.filter((d) => d !== chosen) };
  }
  const [first, ...rest] = kept;
  return { box: first.box, label: first.label, score: first.score, source: 'detector', agreesWithFocus: false, others: rest };
}

/** A square crop round a box, grown by `margin` (for the species model), kept inside the picture. Fractions 0..1. */
export function squareAround(box: UnitBox, width: number, height: number, margin = 0.15): { x: number; y: number; size: number } {
  const cx = (box.x + box.w / 2) * width;
  const cy = (box.y + box.h / 2) * height;
  const side = Math.min(Math.max(box.w * width, box.h * height) * (1 + 2 * margin), width, height);
  const x = Math.min(Math.max(0, cx - side / 2), width - side);
  const y = Math.min(Math.max(0, cy - side / 2), height - side);
  return { x: Math.round(x), y: Math.round(y), size: Math.max(1, Math.round(side)) };
}

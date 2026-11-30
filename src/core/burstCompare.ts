/**
 * InFlight V3: "bursts settled at a glance". Pure maths, no model, no DOM.
 *
 * Given one burst's frames (their classical `CullMeasures`, scores, and where known the subject box from
 * `classicalSubject` and the camera's AF box from EXIF), choose the top three and, for each:
 *  - a crop rectangle at 100% (one source pixel per screen pixel) centred on the subject. Every tile uses the same
 *    size, and each frame is centred on the same subject: its own subject or AF box when it has one, otherwise the
 *    reference frame's subject moved by the measured shift between the frames (a small block search on tiny grey
 *    thumbnails, `estimateShift`). The difference hash is the sanity check: a frame whose picture changed too much
 *    to be the same scene (`BURST_SPLIT_DISTANCE`) is not aligned by guesswork, it is centred and marked so.
 *  - up to three plain reason keys saying what it does better than the other two, as `v3` i18n keys.
 *
 * Honest by construction:
 *  - nothing is ever rejected or decided here; the person's own stars and keeps rank first;
 *  - "on the subject" words are used only when the subject's place is known (a subject or AF box);
 *  - there is no eye detection: the comparison always carries `burstEyesUnknown`;
 *  - motion blur is not measured; only a clearly faster shutter (at least one stop) is reported, as less blur risk;
 *  - when the scores are within `CLOSE_SCORE` and nothing measured separates the frames, the verdict is
 *    "too close to call".
 */
import { BURST_SPLIT_DISTANCE, NEAR_DUPLICATE_DISTANCE } from './cullGrouping';
import { dhashDistance, type CullBox, type CullMeasures } from './cullSignals';

export interface BurstFrame {
  id: string;
  /** Capture/sequence order inside the shoot. */
  order: number;
  /** `scoreCull` score, 0..100. */
  score: number;
  measures: CullMeasures;
  /** Full-resolution size of the source in pixels (what "100%" means). */
  width: number;
  height: number;
  /** From `findSubjectClassical(...).box`, fractions 0..1. Low-confidence boxes are not used for placing. */
  subjectBox?: CullBox | null;
  subjectConfidence?: 'high' | 'medium' | 'low';
  /** The camera's AF area from EXIF, fractions 0..1. */
  focusBox?: CullBox | null;
  /** EXIF exposure time in seconds. */
  exposureTimeSec?: number;
  /** Optional tiny grey thumbnail (row-major, 0..255) for the shift estimate. Same size for every frame. */
  grey?: { data: Uint8Array | Uint8ClampedArray; width: number; height: number } | null;
  decision?: 'keep' | 'reject' | null;
  rating?: number;
}

export type BurstReasonKey =
  | 'burstReasonSharperSubject'
  | 'burstReasonSharperOverall'
  | 'burstReasonNotCut'
  | 'burstReasonLessBlurRisk'
  | 'burstReasonBetterLightSubject'
  | 'burstReasonBetterLightFrame'
  | 'burstReasonFewerClipped'
  | 'burstReasonLessNoise'
  | 'burstReasonYourChoice'
  | 'burstReasonTooClose';

/** How the crop centre was found. 'centre' means no fair alignment was possible; the UI should say so. */
export type CropAnchor = 'subject' | 'focusBox' | 'aligned' | 'sameFraming' | 'centre';

export interface CropRect { x: number; y: number; w: number; h: number }

export interface ComparedFrame {
  id: string;
  rank: number;
  /** Source pixels, integer, inside the frame. Same w × h for every compared frame (unless a frame is smaller). */
  crop: CropRect;
  anchor: CropAnchor;
  /** Up to three, most telling first. */
  reasons: BurstReasonKey[];
}

export interface BurstComparison {
  status: 'empty' | 'single' | 'compared';
  verdict: 'single' | 'clear' | 'tooCloseToCall' | 'none';
  frames: ComparedFrame[];
  /** Notes about the whole comparison (always includes `burstEyesUnknown` when anything is shown). */
  notes: ('burstEyesUnknown' | 'burstSomeNotAligned' | 'burstSubjectUnknown')[];
  /** How many frames the burst had (only up to three are compared). */
  of: number;
}

// ---------------------------------------------------------------- tuning

export const MAX_COMPARED = 3;
export const MAX_REASONS = 3;
/** Score gap (0..100) below which two frames are too close to call on score alone. */
export const CLOSE_SCORE = 4;
/** Sharpness (0..1) margin for "sharper". */
const SHARP_MARGIN = 0.08;
/** Exposure-quality (0..1) margin for "better light". */
const LIGHT_MARGIN = 0.1;
/** Clipped share margin and floor for "fewer blown highlights". */
const CLIP_MARGIN = 0.02;
/** Noise sigma margin for "less noise". */
const NOISE_MARGIN = 1;
/** A subject box within this fraction of an edge counts as touching (cut). */
const EDGE_TOUCH = 0.005;
/** Default viewport tile, screen pixels = source pixels at 100%. */
export const DEFAULT_TILE = { w: 512, h: 512 };

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function validBox(box: CullBox | null | undefined): box is CullBox {
  return !!box && finite(box.x) && finite(box.y) && finite(box.w) && finite(box.h) && box.w > 0 && box.h > 0
    && box.x >= -0.01 && box.y >= -0.01 && box.x + box.w <= 1.01 && box.y + box.h <= 1.01;
}

const usableSubject = (f: BurstFrame) => validBox(f.subjectBox) && f.subjectConfidence !== 'low';
const subjectKnown = (f: BurstFrame) => usableSubject(f) || validBox(f.focusBox);

function standing(f: BurstFrame): number {
  if (f.decision === 'reject') return -1;
  const rating = finite(f.rating) ? clamp(Math.round(f.rating), 0, 5) : 0;
  return rating > 0 ? rating + 1 : f.decision === 'keep' ? 1 : 0;
}

/** Subject (or AF-box) sharpness when the subject's place is known, else the frame's peak. */
function sharpness(f: BurstFrame): number {
  const m = f.measures;
  if (validBox(f.focusBox) && finite(m.focusSharpness)) return clamp(m.focusSharpness, 0, 1);
  return finite(m.peakSharpness) ? clamp(m.peakSharpness, 0, 1) : 0;
}

function touchesEdge(box: CullBox): boolean {
  return box.x <= EDGE_TOUCH || box.y <= EDGE_TOUCH || box.x + box.w >= 1 - EDGE_TOUCH || box.y + box.h >= 1 - EDGE_TOUCH;
}

// ---------------------------------------------------------------- shift estimate

/**
 * The translation of `b` relative to `a` (where a's content appears in b), as fractions of the thumbnail, by an
 * exhaustive integer block search (mean absolute difference over the overlap). Returns null when the thumbnails do not
 * match in size, are too flat to tell, the best shift is not clearly better than its neighbours' average, or the
 * overlap at the best shift is too small. Cheap on 32–96 px thumbnails.
 */
export function estimateShift(
  a: { data: ArrayLike<number>; width: number; height: number },
  b: { data: ArrayLike<number>; width: number; height: number },
  maxShiftShare = 0.25,
): { dx: number; dy: number } | null {
  const w = Math.floor(a.width), h = Math.floor(a.height);
  if (w < 8 || h < 8 || b.width !== w || b.height !== h || a.data.length < w * h || b.data.length < w * h) return null;
  // Flatness: standard deviation of a.
  let sum = 0, sq = 0;
  for (let i = 0; i < w * h; i += 1) { sum += a.data[i]; sq += a.data[i] * a.data[i]; }
  const mean = sum / (w * h);
  if (Math.sqrt(Math.max(0, sq / (w * h) - mean * mean)) < 4) return null;
  const mx = Math.max(1, Math.floor(w * maxShiftShare)), my = Math.max(1, Math.floor(h * maxShiftShare));
  const cols = 2 * mx + 1;
  const costs = new Float64Array(cols * (2 * my + 1)).fill(Infinity);
  let best = Infinity, bx = 0, by = 0;
  for (let dy = -my; dy <= my; dy += 1) {
    for (let dx = -mx; dx <= mx; dx += 1) {
      let diff = 0, n = 0;
      const y0 = Math.max(0, -dy), y1 = Math.min(h, h - dy), x0 = Math.max(0, -dx), x1 = Math.min(w, w - dx);
      for (let y = y0; y < y1; y += 1) {
        const ra = y * w, rb = (y + dy) * w;
        for (let x = x0; x < x1; x += 1) { diff += Math.abs(a.data[ra + x] - b.data[rb + x + dx]); n += 1; }
      }
      if (n < 0.5 * w * h) continue;
      const cost = diff / n;
      costs[(dy + my) * cols + dx + mx] = cost;
      // Strictly lower wins; ties keep the smaller shift (searched outward-insensitive, so prefer |d| small).
      if (cost < best - 1e-9 || (Math.abs(cost - best) <= 1e-9 && Math.abs(dx) + Math.abs(dy) < Math.abs(bx) + Math.abs(by))) {
        best = cost; bx = dx; by = dy;
      }
    }
  }
  if (!finite(best)) return null;
  // Distinctness: the mean cost of all searched shifts should be clearly above the best.
  let total = 0, count = 0;
  for (const c of costs) if (finite(c)) { total += c; count += 1; }
  const avg = count ? total / count : best;
  if (avg - best < 2) return null;
  return { dx: bx / w, dy: by / h };
}

// ---------------------------------------------------------------- crops

interface Anchor { cx: number; cy: number; anchor: CropAnchor }

function boxCentre(box: CullBox) { return { cx: clamp(box.x + box.w / 2, 0, 1), cy: clamp(box.y + box.h / 2, 0, 1) }; }

function ownAnchor(f: BurstFrame): Anchor | null {
  if (usableSubject(f)) return { ...boxCentre(f.subjectBox as CullBox), anchor: 'subject' };
  if (validBox(f.focusBox)) return { ...boxCentre(f.focusBox), anchor: 'focusBox' };
  return null;
}

function cropAt(f: BurstFrame, cx: number, cy: number, tile: { w: number; h: number }): CropRect {
  const W = Math.max(1, Math.floor(finite(f.width) ? f.width : 1)), H = Math.max(1, Math.floor(finite(f.height) ? f.height : 1));
  const w = Math.min(W, Math.max(1, Math.floor(tile.w))), h = Math.min(H, Math.max(1, Math.floor(tile.h)));
  const x = clamp(Math.round(cx * W - w / 2), 0, W - w), y = clamp(Math.round(cy * H - h / 2), 0, H - h);
  return { x, y, w, h };
}

// ---------------------------------------------------------------- compare

/**
 * Compare one burst. `tile` is the on-screen size of each comparison tile in pixels; at 100% that is also the crop
 * size in source pixels. Deterministic. Never throws on odd input.
 */
export function compareBurst(frames: readonly BurstFrame[], tile: { w: number; h: number } = DEFAULT_TILE): BurstComparison {
  const seen = new Set<string>();
  const valid = (frames ?? []).filter((f) => f && typeof f.id === 'string' && !seen.has(f.id) && seen.add(f.id) && f.measures);
  if (!valid.length) return { status: 'empty', verdict: 'none', frames: [], notes: [], of: 0 };

  const score = (f: BurstFrame) => (finite(f.score) ? f.score : -Infinity);
  const ranked = valid.slice().sort((a, b) => standing(b) - standing(a) || score(b) - score(a)
    || (finite(a.order) ? a.order : 0) - (finite(b.order) ? b.order : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const top = ranked.slice(0, MAX_COMPARED);
  const safeTile = { w: finite(tile?.w) && tile.w > 0 ? tile.w : DEFAULT_TILE.w, h: finite(tile?.h) && tile.h > 0 ? tile.h : DEFAULT_TILE.h };

  // Reference: the first frame (in rank order) whose subject place is known; else the top frame, centred.
  const ref = top.find((f) => ownAnchor(f)) ?? top[0];
  const refAnchor = ownAnchor(ref) ?? { cx: 0.5, cy: 0.5, anchor: 'centre' as CropAnchor };
  const notes: BurstComparison['notes'] = ['burstEyesUnknown'];
  if (!top.some(subjectKnown)) notes.push('burstSubjectUnknown');

  const anchors = top.map((f): Anchor => {
    const own = ownAnchor(f);
    if (own) return own;
    if (f === ref) return refAnchor;
    if (refAnchor.anchor === 'centre') return refAnchor;
    const distance = dhashDistance(ref.measures.dhash, f.measures.dhash);
    if (distance > BURST_SPLIT_DISTANCE) return { cx: 0.5, cy: 0.5, anchor: 'centre' };
    const shift = ref.grey && f.grey ? estimateShift(ref.grey, f.grey) : null;
    if (shift) return { cx: clamp(refAnchor.cx + shift.dx, 0, 1), cy: clamp(refAnchor.cy + shift.dy, 0, 1), anchor: 'aligned' };
    if (distance <= NEAR_DUPLICATE_DISTANCE) return { cx: refAnchor.cx, cy: refAnchor.cy, anchor: 'sameFraming' };
    return { cx: 0.5, cy: 0.5, anchor: 'centre' };
  });
  if (top.length > 1 && anchors.some((a) => a.anchor === 'centre') && refAnchor.anchor !== 'centre') notes.push('burstSomeNotAligned');

  const reasons = top.map((f, i) => reasonsFor(f, top.filter((_, j) => j !== i)));

  let verdict: BurstComparison['verdict'] = 'single';
  if (top.length > 1) {
    const gap = score(top[0]) - score(top[1]);
    const personSettled = standing(top[0]) > standing(top[1]);
    const measuredEdge = reasons[0].some((k) => k !== 'burstReasonYourChoice');
    verdict = personSettled || gap >= CLOSE_SCORE || (gap > 0 && measuredEdge) ? 'clear' : 'tooCloseToCall';
    if (verdict === 'tooCloseToCall') {
      for (const list of reasons.slice(0, 2)) list.unshift('burstReasonTooClose');
    }
  }

  return {
    status: top.length > 1 ? 'compared' : 'single',
    verdict,
    frames: top.map((f, i) => ({
      id: f.id,
      rank: i,
      crop: cropAt(f, anchors[i].cx, anchors[i].cy, safeTile),
      anchor: anchors[i].anchor,
      reasons: reasons[i].slice(0, MAX_REASONS),
    })),
    notes,
    of: valid.length,
  };
}

function exposureQuality(m: CullMeasures): number {
  const exposure = finite(m.exposure) ? clamp(m.exposure, 0, 1) : 0;
  const clip = finite(m.clippedHighlights) ? clamp(m.clippedHighlights, 0, 1) : 0;
  return exposure - 2 * clip;
}

/** What `f` does measurably better than every one of `others`, most telling first. */
function reasonsFor(f: BurstFrame, others: readonly BurstFrame[]): BurstReasonKey[] {
  const out: { key: BurstReasonKey; weight: number }[] = [];
  if (!others.length) return [];
  if (standing(f) > 0 && others.every((o) => standing(o) < standing(f))) out.push({ key: 'burstReasonYourChoice', weight: 100 });

  // Sharpness: compare like with like. "On the subject" only when every frame's AF box is known.
  const allFocus = [f, ...others].every((x) => validBox(x.focusBox) && finite(x.measures.focusSharpness));
  const mine = allFocus ? sharpness(f) : (finite(f.measures.peakSharpness) ? f.measures.peakSharpness : 0);
  const theirs = others.map((o) => (allFocus ? sharpness(o) : (finite(o.measures.peakSharpness) ? o.measures.peakSharpness : 0)));
  const sharpEdge = mine - Math.max(...theirs);
  if (sharpEdge >= SHARP_MARGIN) out.push({ key: allFocus ? 'burstReasonSharperSubject' : 'burstReasonSharperOverall', weight: 40 + sharpEdge * 100 });

  // Not cut: this frame's subject is clear of the edges where every other frame's touches one.
  if (usableSubject(f) && !touchesEdge(f.subjectBox as CullBox)
      && others.every((o) => usableSubject(o) && touchesEdge(o.subjectBox as CullBox))) out.push({ key: 'burstReasonNotCut', weight: 35 });

  // Less motion-blur risk: at least one stop faster than every other frame (EXIF), and no softer.
  if (finite(f.exposureTimeSec) && f.exposureTimeSec > 0
      && others.every((o) => finite(o.exposureTimeSec) && o.exposureTimeSec > 0 && f.exposureTimeSec! <= 0.5 * o.exposureTimeSec)
      && sharpEdge > -SHARP_MARGIN / 2) out.push({ key: 'burstReasonLessBlurRisk', weight: 25 });

  // Light.
  const lightEdge = exposureQuality(f.measures) - Math.max(...others.map((o) => exposureQuality(o.measures)));
  if (lightEdge >= LIGHT_MARGIN) out.push({ key: subjectKnown(f) && finite(f.measures.subjectTone) ? 'burstReasonBetterLightSubject' : 'burstReasonBetterLightFrame', weight: 20 + lightEdge * 50 });
  else {
    const clip = finite(f.measures.clippedHighlights) ? f.measures.clippedHighlights : 0;
    const otherClip = Math.min(...others.map((o) => (finite(o.measures.clippedHighlights) ? o.measures.clippedHighlights : 0)));
    if (otherClip >= 0.03 && otherClip - clip >= CLIP_MARGIN) out.push({ key: 'burstReasonFewerClipped', weight: 18 });
  }

  // Noise.
  const noise = finite(f.measures.noise) ? f.measures.noise : Infinity;
  if (others.every((o) => finite(o.measures.noise) && o.measures.noise - noise >= NOISE_MARGIN)) out.push({ key: 'burstReasonLessNoise', weight: 10 });

  out.sort((a, b) => b.weight - a.weight);
  return out.map((r) => r.key);
}

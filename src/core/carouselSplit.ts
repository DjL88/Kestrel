/**
 * InFlight V3 "Places", Share › Carousel (owner decisions, wireframe comments 30 Nov 2026).
 *
 * "One wide photo, split seamlessly": the base frame is cut into N panels of one shape (4:5, 1:1 or 9:16) side by
 * side, so swiping through them shows one continuous picture. The whole strip is the largest frame of N × the panel's
 * shape inside the base frame, placed round the subject. "Keep the subject off the joins" slides the strip (where the
 * picture has room) so no join crosses the subject; when no position can do that, the join is marked ⚠ and said in
 * words, never hidden. Panels are cut at their own pixels: never made larger than the photo gives.
 *
 * "Several photos in order": one photo per panel, each framed in the panel's shape by v3Framing.frameShape.
 *
 * Pure: no DOM. Unit-tested in carouselSplit.test.ts.
 */
import type { FrameBox } from './v3Framing';

export const MIN_PANELS = 2;
export const MAX_PANELS = 10;
export type CarouselShape = '45' | '11' | '916';
export const CAROUSEL_ASPECT: Readonly<Record<CarouselShape, number>> = { '45': 4 / 5, '11': 1, '916': 9 / 16 };

export interface PixelRect { x: number; y: number; width: number; height: number }

export interface CarouselJoin {
  /** Where the join is, as a fraction of the base frame's width. */
  at: number;
  /** The subject box crosses this join. */
  onSubject: boolean;
}

export interface CarouselPlan {
  panels: number;
  /** The whole strip, whole pixels of the base frame. */
  strip: PixelRect;
  /** Each panel, whole pixels of the base frame, left to right, touching (no pixel lost or repeated). */
  cuts: PixelRect[];
  /** Every panel's file size (the same for all; the narrowest cut decides, so all panels match). */
  panelSize: { width: number; height: number };
  joins: CarouselJoin[];
  /** The strip shows the whole height or the whole width of the base frame. */
  cropped: 'top-bottom' | 'sides' | 'none';
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const cleanPanels = (n: number) => clamp(Math.round(finite(n) ? n : 3), MIN_PANELS, MAX_PANELS);

/**
 * Plan a seamless split of a `width` × `height` base frame into `panels` panels of `panelAspect`. `subject` is in
 * fractions of the base frame, or null. `keepOffJoins` slides the strip to keep joins off the subject where it can.
 * `offset` (−1..1) is the person's own slide of the strip along its free direction, used instead when given.
 */
export function planCarousel(input: {
  width: number; height: number; panels: number; panelAspect: number; subject: FrameBox | null; keepOffJoins?: boolean; offset?: number | null;
}): CarouselPlan | null {
  const W = Math.round(input.width), H = Math.round(input.height);
  if (!(W >= 1 && H >= 1) || !finite(input.panelAspect) || input.panelAspect <= 0) return null;
  const panels = cleanPanels(input.panels);
  const stripAspect = panels * input.panelAspect;
  // The largest strip of that shape inside the base frame.
  let stripW = W, stripH = Math.round(W / stripAspect);
  if (stripH > H) { stripH = H; stripW = Math.round(H * stripAspect); }
  // Each panel is a whole number of pixels, and every panel is the same width.
  const panelW = Math.max(1, Math.floor(stripW / panels));
  stripW = panelW * panels;
  stripH = Math.min(H, Math.max(1, Math.round(panelW / input.panelAspect)));
  const freeX = W - stripW, freeY = H - stripH;
  const subject = input.subject && input.subject.w > 0 && input.subject.h > 0 ? input.subject : null;

  const joinsAt = (x: number) => Array.from({ length: panels - 1 }, (_, i) => x + panelW * (i + 1));
  const crosses = (x: number) => {
    if (!subject) return joinsAt(x).map(() => false);
    const s0 = subject.x * W, s1 = (subject.x + subject.w) * W;
    return joinsAt(x).map((j) => j > s0 && j < s1);
  };

  // Down: centred on the subject where there is room, else the middle.
  const cy = subject ? (subject.y + subject.h / 2) * H : H / 2;
  const y = Math.round(clamp(cy - stripH / 2, 0, freeY));

  let x: number;
  if (finite(input.offset)) {
    x = Math.round(((clamp(input.offset, -1, 1) + 1) / 2) * freeX);
  } else {
    const cx = subject ? (subject.x + subject.w / 2) * W : W / 2;
    x = Math.round(clamp(cx - stripW / 2, 0, freeX));
    if (input.keepOffJoins !== false && subject && crosses(x).some(Boolean) && freeX > 0) {
      // Try every position, nearest first, for one with no join on the subject that still holds the whole subject.
      const s0 = subject.x * W, s1 = (subject.x + subject.w) * W;
      let best: number | null = null;
      for (let d = 1; d <= freeX && best === null; d += 1) {
        for (const candidate of [x - d, x + d]) {
          if (candidate < 0 || candidate > freeX) continue;
          if (candidate > s0 || candidate + stripW < s1) continue;
          if (!crosses(candidate).some(Boolean)) { best = candidate; break; }
        }
      }
      if (best !== null) x = best;
    }
  }

  const cuts = Array.from({ length: panels }, (_, i) => ({ x: x + panelW * i, y, width: panelW, height: stripH }));
  const flags = crosses(x);
  return {
    panels,
    strip: { x, y, width: stripW, height: stripH },
    cuts,
    panelSize: { width: panelW, height: stripH },
    joins: joinsAt(x).map((j, i) => ({ at: j / W, onSubject: flags[i] })),
    cropped: freeY > 0 ? 'top-bottom' : freeX > 0 ? 'sides' : 'none',
  };
}

/** The strip's slide (−1..1) from a pixel position, for a slider or the arrow keys. */
export function stripOffset(plan: CarouselPlan, baseWidth: number): number {
  const free = Math.round(baseWidth) - plan.strip.width;
  return free > 0 ? Math.round(((plan.strip.x / free) * 2 - 1) * 1000) / 1000 : 0;
}

/** "Several photos in order": the order after moving the photo at `from` to `to`. */
export function movePhoto(ids: readonly string[], from: number, to: number): string[] {
  const next = [...ids];
  if (!Number.isInteger(from) || from < 0 || from >= next.length) return next;
  const [id] = next.splice(from, 1);
  next.splice(clamp(Number.isInteger(to) ? to : from, 0, next.length), 0, id);
  return next;
}

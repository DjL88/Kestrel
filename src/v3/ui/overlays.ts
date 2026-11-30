/**
 * Marks on the Edit photo, as pure rules (overlays.test.ts). One overlay at a time (spec: "Show on photo", M switches it
 * off); "Show Share shapes" is a separate switch because it is a framing guide, not a check.
 *
 * - focus / light / colour: a check's evidence grid (dashed squares on the sharpest areas, hatching on clipping);
 * - sky: the clipped-sky measure's map of what was blown in the camera (hatched);
 * - subject: the classical subject box, dashed and labelled approximate;
 * - thirds: the rule-of-thirds lines.
 * Share shapes: the largest 4:5, 1:1, 9:16 and 16:9 frames that fit the picture, centred on the subject when there is
 * one (else the middle), kept inside the picture, so the person sees where each shape would cut before Share.
 */
import type { CheckId } from '../../core/photoChecks';

export type OverlayId = CheckId | 'sky' | 'subject' | 'thirds';

export const OVERLAY_IDS: readonly OverlayId[] = ['focus', 'light', 'colour', 'sky', 'subject', 'thirds'];

/** Switching an overlay: pressing the one on screen switches it off, any other replaces it (only one at a time). */
export function toggleOverlay(current: OverlayId | null, next: OverlayId): OverlayId | null {
  return current === next ? null : next;
}

export interface Box { x: number; y: number; w: number; h: number }

export interface ShareShape { id: '4:5' | '1:1' | '9:16' | '16:9'; ratio: number; box: Box }

const SHAPES: readonly { id: ShareShape['id']; ratio: number }[] = [
  { id: '4:5', ratio: 4 / 5 }, { id: '1:1', ratio: 1 }, { id: '9:16', ratio: 9 / 16 }, { id: '16:9', ratio: 16 / 9 },
];

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * The Share shapes on a picture `aspect` (width / height) wide, as fractions of the picture. Each is the largest frame
 * of its shape that fits, slid towards the subject's centre and kept inside the picture. A shape the picture already
 * has (within 1%) is left out: it would only outline the whole photo.
 */
export function shareShapes(aspect: number, subject: Box | null | undefined): ShareShape[] {
  if (!finite(aspect) || aspect <= 0) return [];
  const cx = subject && finite(subject.x) && finite(subject.w) ? subject.x + subject.w / 2 : 0.5;
  const cy = subject && finite(subject.y) && finite(subject.h) ? subject.y + subject.h / 2 : 0.5;
  const out: ShareShape[] = [];
  for (const shape of SHAPES) {
    if (Math.abs(shape.ratio / aspect - 1) < 0.01) continue;
    // Width and height as fractions of the picture's width and height.
    const w = shape.ratio >= aspect ? 1 : shape.ratio / aspect;
    const h = shape.ratio >= aspect ? aspect / shape.ratio : 1;
    const x = Math.min(1 - w, Math.max(0, cx - w / 2));
    const y = Math.min(1 - h, Math.max(0, cy - h / 2));
    out.push({ id: shape.id, ratio: shape.ratio, box: { x, y, w, h } });
  }
  return out;
}

/** Does the shape cut through the subject box (so the guide says where it cuts)? */
export function shapeCutsSubject(shape: ShareShape, subject: Box | null | undefined): boolean {
  if (!subject) return false;
  const eps = 1e-6;
  return subject.x < shape.box.x - eps || subject.y < shape.box.y - eps
    || subject.x + subject.w > shape.box.x + shape.box.w + eps || subject.y + subject.h > shape.box.y + shape.box.h + eps;
}

/** Cells of an evidence grid worth drawing (at least a quarter strength), as fractions of the picture. */
export function evidenceCells(grid: { w: number; h: number; cells: ArrayLike<number> } | null | undefined, least = 64): Box[] {
  if (!grid || !(grid.w > 0) || !(grid.h > 0)) return [];
  const out: Box[] = [];
  for (let y = 0; y < grid.h; y += 1) {
    for (let x = 0; x < grid.w; x += 1) {
      if ((grid.cells[y * grid.w + x] ?? 0) >= least) out.push({ x: x / grid.w, y: y / grid.h, w: 1 / grid.w, h: 1 / grid.h });
    }
  }
  return out;
}

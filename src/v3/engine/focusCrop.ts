/**
 * Check focus at 100% (pure; focusCrop.test.ts): where to cut a 1:1 crop from the camera's own full-size preview.
 * Centred on the camera's AF point when the file has one, else the found subject's box, else the middle, said plainly.
 * The crop is never enlarged: a preview smaller than the crop gives the whole preview. A caller may ask for its own
 * centre (the burst compare lines frames up on the same subject); the crop then says it is centred where it was asked.
 */
import type { V3Box, V3FocusCrop, V3PixelRect, V3Point } from '../contract';

export const FOCUS_CROP_SIZE = 768;

export interface FocusCropPlan { rect: V3PixelRect; box: V3Box; centredOn: V3FocusCrop['centredOn'] }

const plausible = (box: V3Box | null | undefined): box is V3Box => !!box
  && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && box.x + box.w <= 1.0001 && box.y + box.h <= 1.0001;

const inUnit = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;

export function planFocusCrop(width: number, height: number, focusBox: V3Box | null | undefined, subjectBox: V3Box | null | undefined, size = FOCUS_CROP_SIZE,
  requested?: V3Point | null): FocusCropPlan {
  const w = Math.max(1, Math.min(width, Math.round(size)));
  const h = Math.max(1, Math.min(height, Math.round(size)));
  const centre = requested && inUnit(requested.x) && inUnit(requested.y) ? { box: { x: requested.x, y: requested.y, w: 0, h: 0 }, centredOn: 'requested' as const }
    : plausible(focusBox) ? { box: focusBox, centredOn: 'focus-point' as const }
    : plausible(subjectBox) ? { box: subjectBox, centredOn: 'subject' as const }
    : { box: { x: 0.5, y: 0.5, w: 0, h: 0 }, centredOn: 'centre' as const };
  const cx = (centre.box.x + centre.box.w / 2) * width;
  const cy = (centre.box.y + centre.box.h / 2) * height;
  const x = Math.round(Math.min(width - w, Math.max(0, cx - w / 2)));
  const y = Math.round(Math.min(height - h, Math.max(0, cy - h / 2)));
  return { rect: { x, y, width: w, height: h }, box: { x: x / width, y: y / height, w: w / width, h: h / height }, centredOn: centre.centredOn };
}

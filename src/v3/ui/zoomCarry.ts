/**
 * The zoom a photo opens with in Choose's large view (pure; zoomCarry.test.ts). Edit's carry-over is in true
 * percentages (`keptViewOf` and `zoomForKept` in canvasView.ts), because Edit's percent counts the original's pixels.
 */
import type { Pan } from './gestures';

export interface Zoom { scale: number; pan: Pan }
export const FIT: Zoom = { scale: 1, pan: { x: 0, y: 0 } };

/**
 * Without `carry` a new photo always opens fitted. With it (owner, 2 Dec 2026: "Can zoom maintain between photos? I
 * think LRc does that") the next or previous photo keeps the zoom and the spot, as Lightroom Classic does; opening or
 * closing the view (a key of null) always starts again at fit, so the zoom never follows the person across places.
 */
export function carriedZoom(previous: { key: string | null; value: Zoom }, key: string | null, carry: boolean): Zoom {
  if (previous.key === key) return previous.value;
  return carry && key !== null && previous.key !== null ? previous.value : FIT;
}

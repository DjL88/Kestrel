import type { Point } from '../../../core/ovalPlacement';
import type { PictureBox } from '../../engineClient/eyeZoom';

/**
 * What the Masks panel needs to know about the canvas as it is right now: where the middle of what is on screen is, and
 * what the canvas has already found on the photo (its subject box). The canvas registers itself here, so the panel
 * reads it on demand instead of the view moving through props on every pan and zoom.
 */
export interface CanvasView {
  /** The middle of the part of the photo that is on screen, 0 to 1 across the photo, or null. */
  visibleCentre: () => Point | null;
  /** The subject's box, 0 to 1 across the photo, once found (never a guess). */
  subject: () => PictureBox | null;
  /** The eye the existing finder (Zoom to eye) has for this photo, or null when none stood out. Resolves null when it cannot run. */
  findEye: () => Promise<{ x: number; y: number; radius: number; sure: boolean } | null>;
}

let current: CanvasView | null = null;
let version = 0;
const listeners = new Set<() => void>();

export function registerCanvasView(view: CanvasView | null): void {
  current = view;
}
export const getCanvasView = (): CanvasView | null => current;
/** Tells the panel something it reads from the canvas changed (the subject was found). */
export function notifyCanvasView(): void {
  version += 1;
  listeners.forEach((listener) => listener());
}
export const subscribeCanvasView = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const canvasViewVersion = () => version;

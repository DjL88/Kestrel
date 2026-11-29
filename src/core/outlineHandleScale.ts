/**
 * Size maths for the on-canvas oval and gradient handles. Everything is worked out in SCREEN pixels and then converted
 * to picture pixels with the current zoom, so a handle looks and grabs the same at 100% and at 800%.
 */

/** Visible handle diameter on screen (px). */
export const HANDLE_VISIBLE_PX = 11;
/** Smallest pointer hit area (diameter, px): 24 for a mouse, 44 for touch and pencil. */
export const HANDLE_HIT_MOUSE_PX = 24;
export const HANDLE_HIT_TOUCH_PX = 44;
/** An oval narrower than this many handle widths on screen drops its mid-edge (height) handle. */
export const HANDLE_CROWD_WIDTHS = 3;
/** Arrow-key steps in screen pixels (Shift: larger). */
export const NUDGE_PX = 4;
export const NUDGE_PX_LARGE = 20;

/** Picture pixels per screen pixel for a screen scale (screen px per picture px); a safe fallback when unmeasured. */
export function unitFor(screenScale: number | null | undefined, fallbackEdge: number): number {
  return screenScale && screenScale > 0 && Number.isFinite(screenScale) ? 1 / screenScale : Math.max(1, fallbackEdge) / 600;
}

/**
 * The screen scale (screen px per picture px) of an SVG whose viewBox is `view`, from its on-screen box. Works from the
 * element's laid-out size and its transformed bounding box, so a CSS zoom or pan transform is counted even in engines
 * whose getScreenCTM ignores it.
 */
export function screenScaleOf(
  view: { width: number; height: number }, layout: { width: number; height: number }, shown: { width: number; height: number }, preserve: 'meet' | 'slice',
): number | null {
  if (!(view.width > 0) || !(view.height > 0) || !(layout.width > 0) || !(layout.height > 0) || !(shown.width > 0)) return null;
  const fit = (preserve === 'slice' ? Math.max : Math.min)(layout.width / view.width, layout.height / view.height);
  const transform = shown.width / layout.width;
  const scale = fit * transform;
  return scale > 0 && Number.isFinite(scale) ? scale : null;
}

/** The hit radius in picture pixels: 44 px across for touch and pencil, 24 px for a mouse, never below the visible handle. */
export function hitRadius(unit: number, coarse: boolean): number {
  return (Math.max(coarse ? HANDLE_HIT_TOUCH_PX : HANDLE_HIT_MOUSE_PX, HANDLE_VISIBLE_PX) / 2) * unit;
}

/** Visible radius in picture pixels. */
export function visibleRadius(unit: number): number {
  return (HANDLE_VISIBLE_PX / 2) * unit;
}

/**
 * Which handles an oval draws. A small oval keeps move and size (the 'width' handle, which also turns it) and drops the
 * height handle, so the handles never sit on top of each other or hide the shape.
 */
export function visibleOvalHandles(rxPx: number, ryPx: number, screenScale: number): Array<'centre' | 'width' | 'height'> {
  const smallest = Math.min(rxPx, ryPx) * 2 * screenScale;
  return smallest < HANDLE_CROWD_WIDTHS * HANDLE_VISIBLE_PX ? ['centre', 'width'] : ['centre', 'width', 'height'];
}

/**
 * Where to draw a handle that sits `distance` screen px from the centre handle: pushed out along its own direction so the
 * two never overlap (at least one handle width apart). The drag still measures from the true edge.
 */
export function separatedOffset(distanceScreenPx: number): number {
  return Math.max(distanceScreenPx, HANDLE_VISIBLE_PX + 2);
}

/** An arrow-key step as a share of the picture's width, from the zoom: a few screen pixels, never above the old 1% / 5%. */
export function nudgeShare(screenScale: number | null, large: boolean, pictureWidth: number): number {
  const cap = large ? 0.05 : 0.01;
  if (!screenScale || !(screenScale > 0) || !(pictureWidth > 0)) return cap;
  const pixels = (large ? NUDGE_PX_LARGE : NUDGE_PX) / screenScale;
  return Math.min(cap, Math.max(pixels, 0.25) / pictureWidth);
}

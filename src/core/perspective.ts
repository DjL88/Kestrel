/**
 * Perspective (keystone) correction: the one pure transform that the preview, every export and the 16-bit TIFF share.
 *
 * The recipe is two small numbers in degrees on the base frame (`PhotoFraming.perspective`): `vertical` tilts the
 * picture as if the camera had pitched up or down (converging verticals), `horizontal` as if it had swung left or right
 * (converging horizontals). Neither writes to the original: they are an inverse mapping from a corrected pixel back to
 * the picture as decoded, followed by the framing's own straighten. Pure, any size, no browser APIs.
 *
 * The lens is not known from the picture alone, so the mapping assumes a 35 mm-equivalent field of view (a focal length
 * of 35/36 of the long edge, in pixels). Small angles are insensitive to that choice; large ones are approximate, which
 * is why the sliders stop at MAX_PERSPECTIVE and the interface calls the result a suggestion.
 */

export interface Perspective {
  /** Degrees. Positive pulls the top of the picture in (corrects a camera tilted up). */
  vertical: number;
  /** Degrees. Positive pulls the right side in (corrects a camera turned to the left of the subject). */
  horizontal: number;
}

export const MAX_PERSPECTIVE = 25;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A perspective with both numbers inside what the export accepts. Anything unreadable, or all zero, is undefined. */
export function cleanPerspective(value: unknown): Perspective | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = (value as Partial<Perspective>).vertical, h = (value as Partial<Perspective>).horizontal;
  const out = {
    vertical: Math.round(clamp(finite(v) ? v : 0, -MAX_PERSPECTIVE, MAX_PERSPECTIVE) * 10) / 10,
    horizontal: Math.round(clamp(finite(h) ? h : 0, -MAX_PERSPECTIVE, MAX_PERSPECTIVE) * 10) / 10,
  };
  return hasPerspective(out) ? out : undefined;
}

export const hasPerspective = (p: Perspective | undefined | null): p is Perspective =>
  !!p && (Math.abs(p.vertical) > 1e-6 || Math.abs(p.horizontal) > 1e-6);

/** Assumed focal length in pixels (35 mm-equivalent on the long edge). */
export const focalPixels = (width: number, height: number) => Math.max(width, height) * 35 / 36;

const RAD = Math.PI / 180;

export interface FramingMap {
  /** Extra scale that keeps every output pixel inside the picture (never shows blank edges). 1 = none needed. */
  coverage: number;
  /**
   * Where the corrected pixel centre (dx, dy, from the middle of the canvas, in pixels) comes from in the picture
   * (pixel-centre coordinates from its top-left corner, so the first pixel is at 0), or null when it falls outside.
   */
  source(dx: number, dy: number): [number, number] | null;
}

/** Dest (centred) to uncorrected-frame (centred) under the perspective, before the straighten rotation. */
function warp(x: number, y: number, f: number, sv: number, cv: number, sh: number, ch: number): [number, number] | null {
  // Rx(v) then Ry(h) applied to the ray (x, y, f).
  const y1 = y * cv - f * sv, z1 = y * sv + f * cv;
  const x2 = x * ch + z1 * sh, z2 = -x * sh + z1 * ch;
  if (z2 <= f * 0.05) return null;
  return [f * x2 / z2, f * y1 / z2];
}

/**
 * The mapping for a canvas of `width` x `height` (after quarter turns), a straighten angle in degrees and a perspective.
 * The straighten rotation turns the corrected picture clockwise on screen, exactly as the 2D framing does.
 */
export function framingMap(width: number, height: number, straightenDegrees: number, perspective: Perspective | undefined): FramingMap {
  const f = focalPixels(width, height);
  const v = (perspective?.vertical ?? 0) * RAD, h = (perspective?.horizontal ?? 0) * RAD;
  const sv = Math.sin(v), cv = Math.cos(v), sh = Math.sin(h), ch = Math.cos(h);
  const angle = straightenDegrees * RAD;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const hw = width / 2, hh = height / 2;
  // The tilt moves the middle of the picture; the shift puts it back so the correction turns about the centre.
  const origin = warp(0, 0, f, sv, cv, sh, ch) ?? [0, 0];
  const raw = (dx: number, dy: number, s: number): [number, number] | null => {
    const w0 = warp(dx / s, dy / s, f, sv, cv, sh, ch);
    if (!w0) return null;
    const w: [number, number] = [w0[0] - origin[0], w0[1] - origin[1]];
    return [cos * w[0] + sin * w[1], -sin * w[0] + cos * w[1]];
  };
  const inside = (s: number) => {
    for (const [cx, cy] of [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh]] as const) {
      const p = raw(cx, cy, s);
      if (!p || Math.abs(p[0]) > hw + 1e-6 || Math.abs(p[1]) > hh + 1e-6) return false;
    }
    return true;
  };
  let coverage = 1;
  if (!inside(1)) {
    let lo = 1, hi = 8;
    if (!inside(hi)) coverage = hi; else {
      for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (inside(mid)) hi = mid; else lo = mid; }
      coverage = hi;
    }
  }
  return {
    coverage,
    source: (dx, dy) => {
      const p = raw(dx, dy, coverage);
      return p ? [p[0] + hw - 0.5, p[1] + hh - 0.5] : null;
    },
  };
}

/** Solve sin(t)/cos(t)^2 = k for t in radians (monotonic on +-pi/2). */
function solveTilt(k: number): number {
  let lo = -1.2, hi = 1.2;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (Math.sin(mid) / (Math.cos(mid) ** 2) < k) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The tilt (degrees) that makes lines parallel, from how their slope changes across the picture.
 * `slopePerPixel` is d(slope)/d(position across the lines), slope being dx/dy for verticals and dy/dx for horizontals.
 * Verticals lean by -x*sin(t)/(f cos^2 t) and horizontals by +y*sin(t)/(f cos^2 t) (see `warp`).
 */
export function tiltFromConvergence(slopePerPixel: number, f: number, family: 'vertical' | 'horizontal'): number {
  const k = (family === 'vertical' ? -slopePerPixel : slopePerPixel) * f;
  return clamp(solveTilt(k) / RAD, -MAX_PERSPECTIVE, MAX_PERSPECTIVE);
}

/** Bilinear sample of an interleaved picture; `read(index)` gives a channel value. Coordinates clamp to the edge. */
export function sampleBilinear(
  data: ArrayLike<number>, width: number, height: number, stride: number,
  x: number, y: number, channel: number,
): number {
  const x0 = clamp(Math.floor(x), 0, width - 1), y0 = clamp(Math.floor(y), 0, height - 1);
  const x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1);
  const fx = clamp(x - x0, 0, 1), fy = clamp(y - y0, 0, 1);
  const at = (xx: number, yy: number) => data[(yy * width + xx) * stride + channel];
  const top = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
  const bottom = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
  return top * (1 - fy) + bottom * fy;
}

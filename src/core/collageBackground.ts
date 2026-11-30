/**
 * Collage page backgrounds: a solid colour, a colour picked from chosen photos (their average or dominant colour), or
 * one photo blurred behind the frames. Blurring happens at render time; this module only describes the render steps so
 * every renderer (canvas preview, social export, PDF photobook) draws the same thing. Photos are read, never written.
 */

export type BackgroundPickMethod = 'average' | 'dominant';

export type CollageBackground =
  | { kind: 'colour'; colour: string }
  /** `colour` is the picked result, stored so reopening the collage never needs the pixels again. */
  | { kind: 'from-photos'; photoIds: string[]; method: BackgroundPickMethod; colour: string }
  /** `blur` is the blur radius as a percentage of the page's long edge; `dim` darkens 0–0.6 for contrast. */
  | { kind: 'blurred-photo'; photoId: string; blur: number; dim: number; fallbackColour: string };

/** Pixels a caller has already decoded, normally a small preview (RGBA, 8 bits per channel). */
export interface PixelSample { data: Uint8ClampedArray | Uint8Array; width: number; height: number }

export const DEFAULT_BACKGROUND_BLUR = 4;
export const MAX_BACKGROUND_BLUR = 15;
export const MAX_BACKGROUND_DIM = 0.6;
const HEX = /^#[0-9a-fA-F]{6}$/;

const toLinear = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toSrgb = (v: number) => {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, c)) * 255);
};
const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

export function isHexColour(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

/**
 * Pick a background colour from photos. `average` mixes all opaque pixels in linear light (so it does not go muddy);
 * `dominant` finds the most common colour (12-bit bins) and returns that bin's average. Every sampled photo counts
 * equally whatever its size. Returns null when there are no usable pixels: an unknown colour is not invented.
 */
export function pickBackgroundColour(samples: readonly PixelSample[], method: BackgroundPickMethod): string | null {
  const usable = samples.filter((s) => s.width > 0 && s.height > 0 && s.data.length >= s.width * s.height * 4);
  if (!usable.length) return null;
  if (method === 'average') {
    let r = 0, g = 0, b = 0, weight = 0;
    for (const s of usable) {
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let i = 0; i < s.width * s.height * 4; i += 4) {
        if (s.data[i + 3] < 128) continue;
        sr += toLinear(s.data[i]); sg += toLinear(s.data[i + 1]); sb += toLinear(s.data[i + 2]); n++;
      }
      if (!n) continue;
      r += sr / n; g += sg / n; b += sb / n; weight++;
    }
    return weight ? hex(toSrgb(r / weight), toSrgb(g / weight), toSrgb(b / weight)) : null;
  }
  // Dominant: per-photo share of each 4-bit-per-channel bin, so one big photo cannot outvote the others.
  const share = new Float64Array(4096);
  const sums = new Float64Array(4096 * 3);
  let any = false;
  for (const s of usable) {
    const counts = new Uint32Array(4096);
    let n = 0;
    for (let i = 0; i < s.width * s.height * 4; i += 4) {
      if (s.data[i + 3] < 128) continue;
      const bin = ((s.data[i] >> 4) << 8) | ((s.data[i + 1] >> 4) << 4) | (s.data[i + 2] >> 4);
      counts[bin]++; n++;
      sums[bin * 3] += toLinear(s.data[i]); sums[bin * 3 + 1] += toLinear(s.data[i + 1]); sums[bin * 3 + 2] += toLinear(s.data[i + 2]);
    }
    if (!n) continue;
    any = true;
    for (let bin = 0; bin < 4096; bin++) if (counts[bin]) share[bin] += counts[bin] / n;
  }
  if (!any) return null;
  let best = 0;
  for (let bin = 1; bin < 4096; bin++) if (share[bin] > share[best] + 1e-12) best = bin;
  // Average of every pixel that fell in the winning bin, across photos.
  let total = 0;
  for (const s of usable) for (let i = 0; i < s.width * s.height * 4; i += 4) {
    if (s.data[i + 3] >= 128 && (((s.data[i] >> 4) << 8) | ((s.data[i + 1] >> 4) << 4) | (s.data[i + 2] >> 4)) === best) total++;
  }
  return hex(toSrgb(sums[best * 3] / total), toSrgb(sums[best * 3 + 1] / total), toSrgb(sums[best * 3 + 2] / total));
}

/** Build a "colour from photos" background. Returns null when no colour can be picked (no pixels supplied). */
export function backgroundFromPhotos(photoIds: readonly string[], samples: readonly PixelSample[], method: BackgroundPickMethod): CollageBackground | null {
  const colour = pickBackgroundColour(samples, method);
  return colour && photoIds.length ? { kind: 'from-photos', photoIds: [...photoIds], method, colour } : null;
}

export function blurredPhotoBackground(photoId: string, options: { blur?: number; dim?: number; fallbackColour?: string } = {}): CollageBackground {
  const clamp = (v: number | undefined, d: number, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : d);
  return { kind: 'blurred-photo', photoId, blur: clamp(options.blur, DEFAULT_BACKGROUND_BLUR, MAX_BACKGROUND_BLUR),
    dim: clamp(options.dim, 0, MAX_BACKGROUND_DIM), fallbackColour: isHexColour(options.fallbackColour) ? options.fallbackColour : '#ffffff' };
}

export function readCollageBackground(raw: unknown): CollageBackground | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const id = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length < 200;
  if (b.kind === 'colour') return isHexColour(b.colour) ? { kind: 'colour', colour: b.colour } : null;
  if (b.kind === 'from-photos') {
    return isHexColour(b.colour) && (b.method === 'average' || b.method === 'dominant') && Array.isArray(b.photoIds) &&
      b.photoIds.length > 0 && b.photoIds.length <= 50 && b.photoIds.every(id)
      ? { kind: 'from-photos', photoIds: [...b.photoIds as string[]], method: b.method, colour: b.colour } : null;
  }
  if (b.kind === 'blurred-photo') {
    return id(b.photoId) && typeof b.blur === 'number' && b.blur >= 0 && b.blur <= MAX_BACKGROUND_BLUR &&
      typeof b.dim === 'number' && b.dim >= 0 && b.dim <= MAX_BACKGROUND_DIM && isHexColour(b.fallbackColour)
      ? { kind: 'blurred-photo', photoId: b.photoId as string, blur: b.blur, dim: b.dim, fallbackColour: b.fallbackColour } : null;
  }
  return null;
}

/** One drawing step. Coordinates are output pixels of the whole page (bleed included). */
export type BackgroundRenderStep =
  | { op: 'fill'; colour: string }
  /** Draw the photo scaled to cover the page, centred (cropping the overflow). */
  | { op: 'draw-photo-cover'; photoId: string }
  /** Gaussian blur of what is drawn so far; `radiusPx` is the standard deviation in output pixels. Edges are clamped
   * (extend) so the page edge does not fade to the fill colour. */
  | { op: 'blur'; radiusPx: number; edge: 'clamp' }
  | { op: 'fill-alpha'; colour: '#000000'; alpha: number };

/**
 * The steps to draw a background on a page of this pixel size. A blurred photo always starts with its fallback fill, so
 * a photo that cannot be read still gives a known page rather than a transparent one.
 */
export function backgroundRenderSteps(background: CollageBackground, page: { width: number; height: number }): BackgroundRenderStep[] {
  if (background.kind === 'colour' || background.kind === 'from-photos') return [{ op: 'fill', colour: background.colour }];
  const longEdge = Math.max(1, page.width, page.height);
  const steps: BackgroundRenderStep[] = [{ op: 'fill', colour: background.fallbackColour }, { op: 'draw-photo-cover', photoId: background.photoId }];
  if (background.blur > 0) steps.push({ op: 'blur', radiusPx: Math.round(longEdge * background.blur / 100 * 10) / 10, edge: 'clamp' });
  if (background.dim > 0) steps.push({ op: 'fill-alpha', colour: '#000000', alpha: background.dim });
  return steps;
}

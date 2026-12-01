import { MAX_PANO_FRAMES, MIN_PANO_FRAMES, type PanoRefusal, type PanoSuccess, type PanoWarning } from './panorama';
import { MAX_STACK_FRAMES, MIN_STACK_FRAMES, type StackRefusal, type StackSuccess, type StackWarning } from './focusStack';

/**
 * Combining several photos into one NEW photo: a panorama (src/core/panorama.ts) or a focus stack
 * (src/core/focusStack.ts). The stitcher and the stacker are reused as they are from V2; this file holds only the pure
 * rules around them that any place calling them needs: how many photos, what the new file is called, whether the work
 * fits the device, the pixel layouts the two take and give, and which refusal or warning to say. Nothing here reads
 * or writes a file, and nothing here makes a picture smaller to fit.
 */

export type CombineHow = 'panorama' | 'focus-stack';

/** Fewest and most photos for each, from the stitcher and the stacker themselves. */
export function combineLimits(how: CombineHow): { min: number; max: number } {
  return how === 'panorama' ? { min: MIN_PANO_FRAMES, max: MAX_PANO_FRAMES } : { min: MIN_STACK_FRAMES, max: MAX_STACK_FRAMES };
}

/** Whether this many photos can be combined this way, and if not, which way it is wrong. */
export function combineCountProblem(how: CombineHow, count: number): 'too-few' | 'too-many' | null {
  const { min, max } = combineLimits(how);
  if (count < min) return 'too-few';
  if (count > max) return 'too-many';
  return null;
}

/**
 * `coast_0012.jpg` + 4 → `coast_0012-pano4.png`; `heron_0012.NEF` + 5 → `heron_0012-stack5.png`. Never the name of a
 * photo already here (compared without case): a number is added until it is free.
 */
export function combineFilename(first: string, how: CombineHow, count: number, taken: ReadonlySet<string> = new Set()): string {
  const base = first.replace(/\.[^.]+$/, '').trim() || 'photo';
  const tag = how === 'panorama' ? 'pano' : 'stack';
  let name = `${base}-${tag}${count}.png`;
  for (let i = 2; taken.has(name.toLowerCase()); i += 1) name = `${base}-${tag}${count}-${i}.png`;
  return name;
}

/**
 * Every frame is held at full size while the photos are combined, so the whole must fit what this device can hold.
 * The budget is three times the largest picture the device can draw (a computer: 360 megapixels across all frames; an
 * iPhone: about 50). Over it, the work is refused, never shrunk.
 */
export function combineFits(width: number, height: number, frames: number, devicePixels: number): boolean {
  if (!(width > 0) || !(height > 0) || !(frames > 0) || !(devicePixels > 0)) return false;
  return width * height * frames <= devicePixels * 3 && width * height <= devicePixels;
}

/** The RAW decoder's RGB, 16-bit, as the RGBA (opaque) the stitcher and the stacker read. */
export function rgb16ToRgba16(rgb: Uint16Array, width: number, height: number): Uint16Array {
  const pixels = width * height;
  if (rgb.length !== pixels * 3) throw new Error('The 16-bit picture has the wrong number of samples.');
  const out = new Uint16Array(pixels * 4);
  for (let p = 0, i = 0, o = 0; p < pixels; p += 1, i += 3, o += 4) {
    out[o] = rgb[i]; out[o + 1] = rgb[i + 1]; out[o + 2] = rgb[i + 2]; out[o + 3] = 65535;
  }
  return out;
}

/** 8-bit RGBA widened to 16-bit (× 257, so 255 is 65535): used only when 8- and 16-bit photos are combined together. */
export function rgba8ToRgba16(rgba: Uint8ClampedArray | Uint8Array): Uint16Array {
  const out = new Uint16Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 1) out[i] = rgba[i] * 257;
  return out;
}

/** The stack's RGBA, 16-bit, as the RGB the 16-bit PNG writer takes. */
export function rgba16ToRgb16(rgba: Uint16Array, width: number, height: number): Uint16Array {
  const pixels = width * height;
  if (rgba.length !== pixels * 4) throw new Error('The picture has the wrong number of samples.');
  const out = new Uint16Array(pixels * 3);
  for (let p = 0, i = 0, o = 0; p < pixels; p += 1, i += 4, o += 3) { out[o] = rgba[i]; out[o + 1] = rgba[i + 1]; out[o + 2] = rgba[i + 2]; }
  return out;
}

/** How much of the full stitched outline the honest crop kept, 1 to 100 (a whole percent). */
export function keptPercent(crop: Pick<PanoSuccess['crop'], 'width' | 'height' | 'fullWidth' | 'fullHeight'>): number {
  const whole = crop.fullWidth * crop.fullHeight;
  if (!(whole > 0)) return 1;
  return Math.min(100, Math.max(1, Math.round((100 * crop.width * crop.height) / whole)));
}

/** Why nothing was made, for words: one reason for both kinds, with the 1-based photo it is about when there is one. */
export type CombineRefusalReason = 'too-few' | 'too-many' | 'size-mismatch' | 'too-flat' | 'unrelated' | 'ambiguous'
  | 'vertical' | 'too-large' | 'no-coverage' | 'unreadable';
export interface CombineRefusal { reason: CombineRefusalReason; frameNumber?: number }

export function combineRefusal(refusal: PanoRefusal | StackRefusal): CombineRefusal {
  return refusal.frameNumber !== undefined ? { reason: refusal.reason, frameNumber: refusal.frameNumber } : { reason: refusal.reason };
}

export type CombineWarning = 'exposure-differs' | 'seams-visible' | 'equally-sharp' | 'frame-unused' | 'one-frame-dominates';
export interface CombineWarningItem { code: CombineWarning; frameNumber?: number }

/**
 * At most two calm warnings worth a person's look, each once. Left out: the focal length being worked out from the
 * photos and the large crop (the crop line already says how much was kept), and a frame lined up as a whole only.
 */
export function combineWarnings(warnings: readonly (PanoWarning | StackWarning)[]): CombineWarningItem[] {
  const out: CombineWarningItem[] = [];
  const seen = new Set<string>();
  for (const warning of warnings) {
    if (warning.code === 'focal-estimated' || warning.code === 'large-crop' || warning.code === 'local-fallback') continue;
    const frameNumber = warning.code === 'frame-unused' && warning.frameIndex !== undefined ? warning.frameIndex + 1 : undefined;
    const id = `${warning.code}:${frameNumber ?? ''}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(frameNumber !== undefined ? { code: warning.code, frameNumber } : { code: warning.code });
    if (out.length === 2) break;
  }
  return out;
}

/** The stacker's result with its pixels left out: what a recipe and the words need. */
export type StackFacts = Omit<StackSuccess, 'data'>;
export type PanoFacts = Omit<PanoSuccess, 'data'>;

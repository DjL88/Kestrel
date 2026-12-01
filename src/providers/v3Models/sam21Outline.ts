/**
 * The SAM 2.1 subject-outline runner for V3 (owner decision 30 Nov 2026; Apache-2.0 code and weights, amber-low).
 * Reached only through V3's licence-gated door: every call asks ./gate first (licence, owner switch, the person's
 * choice, desktop only, downloaded with consent). The masking engine itself is V2's src/providers/sam2Mask.ts
 * (`autoSubjectMask`): SAM 2.1 prompted by the box, then our own classical steps (largest piece, holes filled, the edge
 * tied to the photo with the colour guided filter). Its pack files are read only after their pinned SHA-256 check, and
 * the encoder runs in its own worker. Anything else (not usable, no object seen, a failure) answers null, and V3 keeps
 * the classical subject.
 */
import { v3PackState } from './gate';
import { findSubjectClassical } from '../../core/classicalSubject';
import { outlineGridFrom, type FracBox, type OutlineGrid } from '../../core/subjectMaskFusion';

/** May V3 run the outline pack now for this photo? Never downloads. */
export async function outlineUsable(): Promise<boolean> {
  return (await v3PackState('subjectOutline', { bestOrPick: true })).decision.use === 'model';
}

function rgbaOf(picture: CanvasImageSource & { width: number; height: number }): { rgba: Uint8ClampedArray; width: number; height: number } {
  const width = Math.max(1, Math.round(picture.width)), height = Math.max(1, Math.round(picture.height));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error('Canvas unavailable');
  context.drawImage(picture, 0, 0, width, height);
  return { rgba: context.getImageData(0, 0, width, height).data, width, height };
}

/**
 * SAM 2.1's refined outline of the subject in `box` (fractions of the upright picture; null: the classical subject's
 * rough box is the prompt, as the masking engine finds it), kept on a coarse grid with the
 * confidence the masking engine gave it; null when the model did not draw it (the classical subject stands).
 */
export async function outlineFromBox(picture: CanvasImageSource & { width: number; height: number }, box: FracBox | null, options: { afBox?: FracBox | null; score?: number; signal?: AbortSignal } = {}): Promise<OutlineGrid | null> {
  if (!(await outlineUsable())) return null;
  options.signal?.throwIfAborted?.();
  const { autoSubjectMask } = await import('../sam2Mask');
  const { rgba, width, height } = rgbaOf(picture);
  // No finder box (an aircraft the detector has no class for): the classical subject's rough box is often most of the
  // frame (a helicopter's rotor spans it) and is rightly refused as a prompt, so SAM 2.1 is given a point at its centre
  // instead, as it would be an AF point. Measured 1 Dec 2026 on CC0 photos: helicopter, sailplane and jet all outlined.
  const afBox = options.afBox ?? (box ? null : classicalCentre(rgba, width, height));
  const result = await autoSubjectMask({ rgba, width, height, afBox, detections: box ? [{ box, score: options.score ?? 0.9 }] : [] });
  if (!result || result.method !== 'sam2.1' || result.confidence === 'low') return null;
  return outlineGridFrom(result, width, height);
}

/** A small box at the weighted centre of the classical subject (fractions of the frame), or null when it found none. */
export function classicalCentre(rgba: Uint8ClampedArray, width: number, height: number): FracBox | null {
  const found = findSubjectClassical({ rgba, width, height });
  if (!found) return null;
  let sx = 0, sy = 0, sw = 0;
  for (let i = 0; i < found.weights.length; i += 1) {
    const w = found.weights[i];
    if (w <= 0.5) continue;
    sx += (i % width) * w; sy += Math.floor(i / width) * w; sw += w;
  }
  if (!(sw > 0)) return null;
  const cx = sx / sw / width, cy = sy / sw / height;
  return { x: Math.max(0, cx - 0.02), y: Math.max(0, cy - 0.02), w: 0.04, h: 0.04 };
}

// ---- Tap an area (Edit › Masks): SAM 2.1 points, add and remove ------------------------------------------------------

/** One tap on the photo, as fractions of the upright picture; `add: false` takes that part away. */
export interface AreaTap { x: number; y: number; add: boolean }

/** An area from taps, at the mask size (long edge at most 1024): 1 inside, with the model's soft edge. */
export interface TapArea { mask: { w: number; h: number; data: Uint8Array; soft?: Uint8Array }; share: number; refused: null }

/** May V3 answer "Tap an area" with the outline pack now? Never downloads. */
export const tapAreaUsable = outlineUsable;

/**
 * Read the photo once for "Tap an area" ahead of the first tap (the slow step, in the encoder's worker), so taps are
 * answered from the kept reading. False when the pack is not usable here or the reading failed. Never downloads.
 */
export async function readPhotoForTaps(picture: CanvasImageSource & { width: number; height: number }, key: string): Promise<boolean> {
  if (!(await outlineUsable())) return false;
  try {
    const { encodePhoto } = await import('../tapSelect');
    await encodePhoto(picture as HTMLCanvasElement | ImageBitmap, key);
    return true;
  } catch (problem) {
    console.warn('Tap an area could not read the photo with the subject outline pack.', problem);
    return false;
  }
}

/**
 * The area the taps describe, from SAM 2.1 (the photo is read once per `key`, so later taps are quick), or null when the
 * pack is not usable, nothing was seen, or it failed (the caller then uses the classical similar-area selection).
 */
export async function tapArea(picture: CanvasImageSource & { width: number; height: number }, key: string, taps: readonly AreaTap[]): Promise<TapArea | null> {
  if (!taps.some((t) => t.add) || !(await outlineUsable())) return null;
  try {
    const { encodePhoto, selectSubjects } = await import('../tapSelect');
    const size = await encodePhoto(picture as HTMLCanvasElement | ImageBitmap, key);
    const [mask] = await selectSubjects(key, [{ taps: taps.map((t) => ({ x: t.x * size.w, y: t.y * size.h, add: t.add })) }]);
    if (!mask || !(mask.coverage > 0)) return null;
    return { mask: { w: mask.w, h: mask.h, data: mask.data, ...(mask.soft ? { soft: mask.soft } : {}) }, share: mask.coverage, refused: null };
  } catch (problem) {
    console.warn('Tap an area could not use the subject outline pack; using the built-in selection.', problem);
    return null;
  }
}

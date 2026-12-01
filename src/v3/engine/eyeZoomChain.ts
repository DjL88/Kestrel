/**
 * Where Zoom to eye centres (owner, 1 Dec 2026, replacing eye → subject → centre):
 *
 * 1. A confident eye from the animal eyes pack (RTMPose AP-10K, src/core/animalPose.ts), inside the subject's own box or
 *    outline (the #2132 region rules: the outline, a model detector's box, the area round the AF point, a compact
 *    classical subject).
 * 2. Otherwise the camera's focus area (the AF point the file records: src/core/cameraFocus.ts).
 * 3. Otherwise the middle of the crop, when the photo is cropped, or of the picture.
 *
 * A bird never goes to the eye model (AP-10K has no birds), so it falls through to the focus area, then the middle. The
 * words always say where the view went and, when it is not an eye, why ("{why} {where}"). It only moves the view: it
 * never says the eye is sharp.
 */
import type { FracBox } from '../../core/animalPose';
import { eyeModelSkip } from '../../core/animalPose';
import type { PhotoFraming } from '../../core/photoFraming';
import { cropRectangle } from '../../core/photoFraming';
import type { V3AutoResult, V3Box, V3Found, V3Point } from '../contract';
import { focusSearchBox, trustedSubjectBox } from './eyePoint';

/** What the eye model said for this photo. */
export type ModelEyeAnswer =
  | { kind: 'eye'; x: number; y: number; score: number }
  /** It looked inside the subject and found no eye it is confident of. */
  | { kind: 'none' }
  /** The pack is not usable here (not downloaded, switched off, refused, failed). */
  | { kind: 'noPack' };

export type EyeZoomWhy = 'noEye' | 'bird' | 'notMammal' | 'noPack' | 'noSubject';
export type EyeZoomPlace = 'eye' | 'focus' | 'middle' | 'cropMiddle';
export interface EyeZoomAim extends V3Point { on: EyeZoomPlace; why: EyeZoomWhy | null }

const finiteBox = (box: V3Box | null | undefined): box is V3Box =>
  !!box && [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w > 0 && box.h > 0;
const inside = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * Where the eye model looks, or why it does not: a bird or a kind it does not cover, or no region known to be the
 * animal. The region is the subject's own box (outline, detector, compact subject) or, with only the AF point, the area
 * round it, so an eye is never taken from the bank behind.
 */
export function eyeModelAsk(
  auto: Pick<V3AutoResult, 'subject'> | null | undefined, found: Pick<V3Found, 'subject' | 'kind'> | null | undefined,
  focusBox: V3Box | null | undefined, aspect: number,
): { region: FracBox } | { skip: 'bird' | 'notMammal' | 'noSubject' } {
  const skip = eyeModelSkip(found?.kind ?? null);
  if (skip) return { skip };
  const trusted = trustedSubjectBox(auto, found, focusBox);
  if (!trusted) return { skip: 'noSubject' };
  return { region: trusted.from === 'focus' ? focusSearchBox(trusted.box, aspect > 0 ? aspect : 1) : trusted.box };
}

/**
 * The middle of the crop as fractions of the upright picture, when the photo is cropped without a turn or a tilt (the
 * crop is then a plain rectangle on the picture Edit shows); null when not cropped, or when it cannot be placed simply.
 */
export function cropMiddle(framing: PhotoFraming | null | undefined, width: number, height: number): V3Point | null {
  if (!framing || !(width > 0 && height > 0)) return null;
  if (framing.turns % 4 !== 0 || Math.abs(framing.straighten) > 0.01) return null;
  const rect = cropRectangle(width, height, framing);
  if (rect.width >= width && rect.height >= height) return null;
  return { x: (rect.x + rect.width / 2) / width, y: (rect.y + rect.height / 2) / height };
}

/** The chain itself: the model's eye, else the focus area, else the middle of the crop or picture. */
export function eyeZoomAim(
  ask: ReturnType<typeof eyeModelAsk>, model: ModelEyeAnswer | null, focusBox: V3Box | null | undefined, crop: V3Point | null,
): EyeZoomAim {
  let why: EyeZoomWhy;
  if ('skip' in ask) why = ask.skip;
  else if (!model || model.kind === 'noPack') why = 'noPack';
  else if (model.kind === 'eye' && inside(model.x) && inside(model.y)
    && model.x >= ask.region.x && model.x <= ask.region.x + ask.region.w && model.y >= ask.region.y && model.y <= ask.region.y + ask.region.h) {
    return { x: model.x, y: model.y, on: 'eye', why: null };
  } else why = 'noEye';
  if (finiteBox(focusBox)) return { x: focusBox.x + focusBox.w / 2, y: focusBox.y + focusBox.h / 2, on: 'focus', why };
  if (crop && inside(crop.x) && inside(crop.y)) return { ...crop, on: 'cropMiddle', why };
  return { x: 0.5, y: 0.5, on: 'middle', why };
}

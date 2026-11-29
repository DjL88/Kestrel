import { frameFormat, type FrameFit } from '../../core/formatFraming';
import type { SubjectFractions } from '../../core/proposeCrop';
import type { PhotoFrame } from '../../core/types';
import type { CropTransform, SizePreset } from '../ui/contract';
import { cropPatchForRect, DEFAULT_CROP, isUntouchedCrop, patchCrop, readCrops } from './cropOps';
import { recordFormatCrop } from './formatHistory';
import { applyFormats, ORIGINAL_FORMAT_ID } from './formatOps';
import { splitFrameCount } from './formatSplitOps';

/**
 * The formats a person has ticked on a photo, each framed round the subject (owner, 29 Nov 2026: "add in their
 * preselected formats, crop the formats to the best position, the user then just checks those and exports").
 *
 * "Ticked" means switched on for this photo in Formats, other than Original, which is the picture itself and has no
 * framing to choose. Framing is written to the same stored fields the crop tool writes (`sizeCrops`, `formatHistory`),
 * so it shows on the canvas, can be moved there like any crop and is what Export reads. It never switches a format on
 * or off, never touches the edit or the original, and never overwrites a framing the format already has.
 */

/** How one ticked format came out. 'kept': it already had a framing. 'split': it is split over several frames, left as it is. */
export type FormatOutcome = FrameFit | 'kept' | 'split';
export interface FramedFormat { sizeId: string; label: string; outcome: FormatOutcome }

export interface TickedFraming {
  /** The photo with its ticked formats framed; the same object when nothing had to change. */
  frame: PhotoFrame;
  /** Every ticked format, in the photo's own order, with how it came out. Never empty. */
  formats: FramedFormat[];
}

/** The photo formats switched on for this photo, other than Original. */
export function tickedFormats(frame: Pick<PhotoFrame, 'formats'>, defaults: readonly SizePreset[]): SizePreset[] {
  return applyFormats(defaults, frame.formats, null)
    .filter((size) => size.kind === 'photo' && size.enabled && size.id !== ORIGINAL_FORMAT_ID && size.width > 0 && size.height > 0);
}

/**
 * The part of the picture a stored crop shows, in fractions of it: the reverse of cropPatchForRect, for a crop with no
 * insets or turn. Used to check a framing AFTER it has been stored, because a stored crop is clamped to sane limits.
 */
export function shownRect(crop: Pick<CropTransform, 'zoom' | 'panX' | 'panY'>, pictureAspect: number, frameAspect: number): SubjectFractions {
  const w = Math.min(1, frameAspect / pictureAspect) / crop.zoom, h = Math.min(1, pictureAspect / frameAspect) / crop.zoom;
  const cx = 0.5 - (crop.panX * w) / 100, cy = 0.5 - (crop.panY * h) / 100;
  return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
}

const holds = (rect: SubjectFractions, box: SubjectFractions) =>
  rect.x0 <= box.x0 + 1e-6 && rect.y0 <= box.y0 + 1e-6 && rect.x1 >= box.x1 - 1e-6 && rect.y1 >= box.y1 - 1e-6;

/**
 * Frame every ticked format on one photo. `picture` is the framed picture's size (any scale) and `subject` the box the
 * frame must hold, in fractions of it, or null. Returns null when the photo has no ticked format or the picture has no
 * usable size: the caller then has nothing of the person's to frame.
 */
export function frameTickedFormats(
  frame: PhotoFrame, defaults: readonly SizePreset[], picture: { width: number; height: number }, subject: SubjectFractions | null, at: number,
): TickedFraming | null {
  if (!(picture.width > 0) || !(picture.height > 0)) return null;
  const ticked = tickedFormats(frame, defaults);
  if (!ticked.length) return null;
  const pictureAspect = picture.width / picture.height;
  const crops = readCrops(frame.sizeCrops);
  const splits = frame.formatSplits ?? (frame.splitFrames === true ? { [ORIGINAL_FORMAT_ID]: { enabled: true, offset: frame.splitPanOffset ?? 0 } } : undefined);
  let sizeCrops = frame.sizeCrops;
  let formatHistory = frame.formatHistory;
  const formats: FramedFormat[] = [];
  for (const size of ticked) {
    const own = crops[size.id];
    const said = (outcome: FormatOutcome) => { formats.push({ sizeId: size.id, label: size.label, outcome }); };
    // One picture spread over several frames has its own joined shape and pan: left exactly as the person set it.
    if (splitFrameCount(splits, size.id) > 1) { said('split'); continue; }
    if (own !== undefined && !isUntouchedCrop(own)) { said('kept'); continue; }
    const aspect = size.width / size.height;
    const plan = frameFormat({ ...picture, aspect, subject });
    if (!plan) { said('none'); continue; }
    let stored = own ?? DEFAULT_CROP;
    if (plan.rect) {
      const patch = cropPatchForRect(plan.rect, pictureAspect, aspect);
      if (patch) {
        const after = patchCrop(own, patch);
        // A frame that already sits where the plan puts it (the subject in the middle) is not a change to record.
        if (!isUntouchedCrop(after)) {
          formatHistory = recordFormatCrop(formatHistory, size.id, own ?? DEFAULT_CROP, after, at);
          sizeCrops = { ...readCrops(sizeCrops), [size.id]: after };
        }
        stored = after;
      }
    }
    // The outcome is read back from what was stored, never taken on trust from the plan: only a frame that really
    // holds the whole subject is called held. (A stored crop is clamped, so an extreme panorama can fall short.)
    const really = subject && plan.fit !== 'none' && plan.fit !== 'cut' && !holds(shownRect(stored, pictureAspect, aspect), subject) ? 'cut' : plan.fit;
    said(really);
  }
  const changed = sizeCrops !== frame.sizeCrops;
  return { frame: changed ? { ...frame, sizeCrops, formatHistory } : frame, formats };
}

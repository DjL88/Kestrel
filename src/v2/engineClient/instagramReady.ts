import { instagramLongestEdge, planInstagram, type InstagramPlan } from '../../core/instagramReady';
import { SCREEN_SHARPEN } from '../../core/outputSharpen';
import type { SubjectFractions } from '../../core/proposeCrop';
import type { PhotoFrame } from '../../core/types';
import type { ExportDestination, ExportRequest, SizePreset } from '../ui/contract';
import { cropPatchForRect, DEFAULT_CROP, isUntouchedCrop, patchCrop, readCrops } from './cropOps';
import { recordFormatCrop, recordFormatSetChange } from './formatHistory';
import { ORIGINAL_FORMAT_ID, readFormats, toggleFormat } from './formatOps';

/**
 * "Instagram-ready", the part that changes a photo's formats: it switches on the built-in Instagram format the plan
 * chose (src/core/instagramReady.ts) and frames it round the subject, through the same stored fields the Formats panel
 * and the crop tool write (`formats`, `sizeCrops`, `formatHistory`). So the result shows on the canvas, can be changed
 * or reset there like any other framing, and is what Export reads. It never touches the edit or the original.
 */

export const INSTAGRAM_PORTRAIT_ID = 'ig-portrait';
export const INSTAGRAM_SQUARE_ID = 'ig-square';
/** JPEG quality of the saved copy (0 to 1). Instagram compresses every upload again, so it is given a clean source. */
export const INSTAGRAM_JPEG_QUALITY = 0.94;

export interface InstagramFraming {
  /** The photo with the format switched on and framed; the same object when nothing had to change. */
  frame: PhotoFrame;
  /** The format to export. */
  sizeId: string;
  /** Set for a whole-picture plan: the Original format, held to this many pixels on its longer side. */
  maxLongestEdgePx?: number;
  plan: InstagramPlan;
  /** The person had already framed this format, so their framing was kept. */
  keptOwnCrop: boolean;
}

/**
 * Apply the plan for one photo. `picture` is the framed picture's size (any scale), `subject` the subject's box in
 * fractions of it or null. Returns null when the picture has no usable size.
 */
export function frameForInstagram(
  frame: PhotoFrame, defaults: readonly SizePreset[], picture: { width: number; height: number }, subject: SubjectFractions | null, at: number,
): InstagramFraming | null {
  const plan = planInstagram({ ...picture, subject });
  if (!plan) return null;
  const wanted = plan.shape === 'portrait' ? INSTAGRAM_PORTRAIT_ID : plan.shape === 'square' ? INSTAGRAM_SQUARE_ID : ORIGINAL_FORMAT_ID;
  const builtIn = defaults.find((size) => size.id === wanted && size.kind === 'photo');
  // A build without that format falls back to the whole picture rather than inventing a format.
  const sizeId = builtIn ? wanted : ORIGINAL_FORMAT_ID;
  const whole = sizeId === ORIGINAL_FORMAT_ID;
  const cursor = frame.editHistory?.cursor ?? 0;

  let formats = frame.formats;
  let formatHistory = frame.formatHistory;
  // Switched on for this photo? Read from the photo's own format set (a built-in is on unless the photo says otherwise
  // or it is one of the opt-in ones), and only ever switched ON here: a format the person uses is never switched off.
  const fallback = defaults.find((size) => size.id === sizeId);
  const stored = readFormats(formats);
  const on = !stored.disabled.includes(sizeId) && (stored.enabled?.includes(sizeId) === true || fallback?.enabled === true);
  if (fallback && !on) {
    const next = toggleFormat(formats, sizeId, fallback.enabled);
    formatHistory = recordFormatSetChange(formatHistory, formats, next, at, cursor);
    formats = next;
  }

  const crops = readCrops(frame.sizeCrops);
  const own = crops[sizeId];
  const keptOwnCrop = !whole && own !== undefined && !isUntouchedCrop(own);
  let sizeCrops = frame.sizeCrops;
  if (!whole && !keptOwnCrop && plan.rect) {
    const patch = cropPatchForRect(plan.rect, picture.width / picture.height, plan.aspect);
    if (patch) {
      const after = patchCrop(own, patch);
      formatHistory = recordFormatCrop(formatHistory, sizeId, own ?? DEFAULT_CROP, after, at);
      sizeCrops = { ...crops, [sizeId]: after };
    }
  }
  const changed = formats !== frame.formats || sizeCrops !== frame.sizeCrops;
  return {
    frame: changed ? { ...frame, formats, sizeCrops, formatHistory } : frame,
    sizeId, plan, keptOwnCrop,
    ...(whole ? { maxLongestEdgePx: instagramLongestEdge(plan) } : {}),
  };
}

/** One export request for photos that share a format: a sharpened sRGB JPEG, text and watermark as the canvas shows them. */
export function instagramRequest(photoIds: readonly string[], sizeId: string, destination: ExportDestination, maxLongestEdgePx?: number): ExportRequest {
  return {
    destination, groupIds: [], sizeIds: [sizeId], photoIds: [...photoIds],
    includeBefore: false, includeAfter: true, includeOverlay: true, includeWatermark: true, includeVideo: false,
    fileFormat: 'jpeg', jpegQuality: INSTAGRAM_JPEG_QUALITY, outputSharpen: SCREEN_SHARPEN,
    ...(maxLongestEdgePx ? { maxLongestEdgePx } : {}),
  };
}

/** Photos grouped by the format they will be saved in, in their given order, so each group is one export. */
export function groupForExport(framings: readonly { photoId: string; sizeId: string; maxLongestEdgePx?: number }[]): { sizeId: string; maxLongestEdgePx?: number; photoIds: string[] }[] {
  const groups = new Map<string, { sizeId: string; maxLongestEdgePx?: number; photoIds: string[] }>();
  for (const item of framings) {
    const key = `${item.sizeId}|${item.maxLongestEdgePx ?? 0}`;
    const group = groups.get(key) ?? { sizeId: item.sizeId, ...(item.maxLongestEdgePx ? { maxLongestEdgePx: item.maxLongestEdgePx } : {}), photoIds: [] };
    group.photoIds.push(item.photoId);
    groups.set(key, group);
  }
  return [...groups.values()];
}

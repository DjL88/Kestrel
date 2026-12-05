import { tiffXmpPacket, type TiffExportMetadata } from './tiffExportMetadata';
import { SRGB_ICC_PROFILE } from './iccEmbed';
import { validCurve, validMixer } from './curveMixer';
import { validChannelCurves, validGrade } from './colourGrade';
import { validCalibration } from './calibration';
import { applyDehaze, validDehaze } from './dehaze';
import { applyCaptureDetailRgb16, deconvolutionParams, deconvolutionReach, validCaptureSharpen } from './captureSharpen';
import { applyFringe, hasFringeEdit, validDefringe, validLateralCa } from './fringe';
import { applyLensCorrection, hasLensCorrection, validLens } from './lensCorrection';
import { applyHeal, validHeal } from './heal';
import { applyLutRgb16, cleanLutRef } from './cubeLut';
import { applyFinishingRgb16, validGrain, validVignette } from './finishing';
import { validWhiteBalance } from './asShotWhite';
import { applyGlowRgb16, hasGlow, validGlow } from './glow';
import { hasZoomBurst, validZoomBurst } from './zoomBurstEdit';
import { applyZoomBurstRgb16 } from './zoomBurstApply';
import { motionBlurKernel, motionBlurPixel, validMotionBlur } from './motionBlur';
import { colourPopAt, colourPopCentre } from './colourPop';
import { applyDetailRgb16, applyPhotoEditLinear, detailParams, hasDetail, isNeutralTone, type PhotoEdit } from './photoEdits';
import { cropRectangle, DEFAULT_FRAMING, lensCentre, rotationCoverage, type PhotoFraming } from './photoFraming';
import { THUMB, type Thumb } from './orientMatch';
import { framingMap, hasPerspective } from './perspective';
import { maskIsActive, validMasks, type Mask } from './maskTypes';
import { effectiveAlpha, lumaFromRgb16 } from './masks';
import { blendSrgb16 } from './linearRgb16';
import { hasDenoiseZones, validDenoiseZones } from './denoiseZones';
import { denoiseLuminance } from './luminanceDenoise';
import { ownDenoiseRgb16, ownDenoiseRgb16Parallel, type ParallelOption } from './ownDenoiseImage';
import { noiseStrength, ownDenoiseStrength } from './noiseReduction';
import { denoiseChromaRgb16 } from './chromaDenoise16';
import { isDenoisePair, denoiseMembers, denoiseEyes, applySubjectDenoise16 } from './subjectDenoise16';

/**
 * InFlight's 16-bit export. The RAW decoder's full-size 16-bit picture (display-encoded sRGB, as it was before the editor's
 * 8-bit JPEG was made from it) goes through the same edit maths as the screen, and is written as a 16-bit TIFF. Pure:
 * the same code on desktop, web and phones.
 */
export interface Rgb16Image {
  width: number;
  height: number;
  /** R, G, B per pixel, row by row, 0 to 65535. */
  data: Uint16Array;
}

/** Read the decoder's layout: width/height (u32), then RGB samples (u16), little-endian.
 * By default the returned image owns a copy to keep existing callers isolated.
 * shareFreshDecoderBuffer is only for the newly developed, owned working
 * ArrayBuffer (NOT an original RAW file): it avoids copying an entire 45MP
 * RGB16 frame when the platform is little-endian. The export is allowed to
 * edit that working buffer in place. Big-endian hosts always copy.
 */
export function parseRgb16(buffer: ArrayBuffer, shareFreshDecoderBuffer = false): Rgb16Image {
  const view = new DataView(buffer);
  if (buffer.byteLength < 8) throw new Error('The 16-bit picture is empty.');
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  // Reject corrupt or hostile dimensions before constructing a large typed array.
  // 80 MP is the same hard ceiling as the 16-bit denoiser; a valid 45 MP Z8
  // frame remains supported. The byte-length equality also rejects trailing
  // payloads that could otherwise be mistaken for a different photo.
  const pixels = width * height;
  if (!width || !height || !Number.isSafeInteger(pixels) || pixels > 80_000_000 ||
      buffer.byteLength !== 8 + pixels * 6) {
    throw new Error('The 16-bit picture has invalid dimensions or incomplete pixel data.');
  }
  const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  if (shareFreshDecoderBuffer && littleEndian) {
    return { width, height, data: new Uint16Array(buffer, 8, width * height * 3) };
  }
  const data = new Uint16Array(width * height * 3);
  if (littleEndian) data.set(new Uint16Array(buffer, 8, width * height * 3));
  else for (let i = 0; i < data.length; i += 1) data[i] = view.getUint16(8 + i * 2, true);
  return { width, height, data };
}

/** A THUMB x THUMB greyscale copy (0 to 255), to compare with the picture the editor shows (see `bestTurn`). */
export function thumbRgb16(image: Rgb16Image): Thumb {
  const sums = new Float64Array(THUMB * THUMB);
  const counts = new Uint32Array(THUMB * THUMB);
  const stepY = Math.max(1, Math.floor(image.height / (THUMB * 8)));
  const stepX = Math.max(1, Math.floor(image.width / (THUMB * 8)));
  for (let y = 0; y < image.height; y += stepY) {
    const ty = Math.min(THUMB - 1, Math.floor(y * THUMB / image.height));
    for (let x = 0; x < image.width; x += stepX) {
      const i = (y * image.width + x) * 3;
      const cell = ty * THUMB + Math.min(THUMB - 1, Math.floor(x * THUMB / image.width));
      sums[cell] += (0.299 * image.data[i] + 0.587 * image.data[i + 1] + 0.114 * image.data[i + 2]) / 257;
      counts[cell] += 1;
    }
  }
  return Float32Array.from(sums, (sum, cell) => counts[cell] ? sum / counts[cell] : 0);
}

/** Why this edit cannot go through the 16-bit export yet, in plain words, or null when it can. */
const EXPORT_EDIT_KEYS = new Set([
  'exposure', 'warmth', 'tint', 'rolloff', 'colour', 'brightness', 'contrast', 'highlights',
  'shadows', 'whites', 'blacks', 'vibrance', 'texture', 'clarity',
  'sharpen', 'denoise', 'denoiseLuminance', 'denoiseOwn', 'denoiseZones', 'masks', 'curve', 'mixer', 'whiteBalance', 'grade', 'channelCurves', 'calibration', 'vignette', 'grain', 'dehaze', 'lateralCa', 'defringe', 'lens', 'captureSharpen', 'deblur', 'heal', 'glow', 'zoomBurst',
  // A RAW develop input (highlightRecovery.ts): already in the developed picture, so nothing to do here but check it.
  'recoveryEv',
]);

/** Stop rather than quietly export a future or malformed edit that this
 * high-precision renderer cannot faithfully reproduce. */
export function master16Blocker(edit: PhotoEdit | undefined, framing: PhotoFraming | undefined): string | null {
  if (edit) {
    for (const key of Object.keys(edit)) {
      if (!EXPORT_EDIT_KEYS.has(key)) return `The 16-bit TIFF cannot include the "${key}" adjustment yet.`;
    }
    // Saved projects can contain values from older versions or corrupted JSON.
    // A NaN/Infinity or non-number must never silently become black/white
    // archival pixels in a purportedly faithful 16-bit master.
    for (const key of EXPORT_EDIT_KEYS) {
      // The two structured lens-colour controls have their own bounded checks below.
      if (key === 'lateralCa' || key === 'defringe') continue;
      if (key === 'masks' || key === 'denoiseZones' || key === 'heal' || key === 'curve' || key === 'mixer' || key === 'whiteBalance' || key === 'grade' || key === 'channelCurves' || key === 'calibration' || key === 'vignette' || key === 'grain' || key === 'glow' || key === 'zoomBurst' || key === 'captureSharpen') continue;
      const value = edit[key as keyof PhotoEdit];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || (key === 'tint' && Math.abs(value) > 2) || (key === 'rolloff' && (value < 0 || value > 1)) || ((key === 'denoiseLuminance' || key === 'denoiseOwn') && (value < 0 || value > 2)))) {
        return `The saved "${key}" adjustment is invalid, so no 16-bit TIFF was made.`;
      }
    }
    if (edit.denoiseZones !== undefined && !validDenoiseZones(edit.denoiseZones)) return 'The saved denoise by tone is invalid, so no 16-bit TIFF was made.';
    if (edit.curve !== undefined && !validCurve(edit.curve)) return 'The saved tone curve is invalid, so no 16-bit TIFF was made.';
    if (edit.whiteBalance !== undefined && !validWhiteBalance(edit.whiteBalance)) return 'The saved white balance is invalid, so no 16-bit TIFF was made.';
    if (edit.mixer !== undefined && !validMixer(edit.mixer)) return 'The saved colour mixer is invalid, so no 16-bit TIFF was made.';
    if (edit.grade !== undefined && !validGrade(edit.grade)) return 'The saved colour grading is invalid, so no 16-bit TIFF was made.';
    if (edit.calibration !== undefined && !validCalibration(edit.calibration)) return 'The saved camera calibration is invalid, so no 16-bit TIFF was made.';
    if (edit.vignette !== undefined && !validVignette(edit.vignette)) return 'The saved vignette is invalid, so no 16-bit TIFF was made.';
    if (edit.dehaze !== undefined && !validDehaze(edit.dehaze)) return 'The saved dehaze is invalid, so no 16-bit TIFF was made.';
    if (edit.captureSharpen !== undefined && !validCaptureSharpen(edit.captureSharpen)) return 'The saved capture sharpening is invalid, so no 16-bit TIFF was made.';
    if (edit.recoveryEv !== undefined && !(edit.recoveryEv >= -3 && edit.recoveryEv <= 0)) return 'The saved highlight recovery is invalid, so no 16-bit TIFF was made.';
    if (edit.deblur !== undefined && !(edit.deblur >= 0 && edit.deblur <= 1)) return 'The saved deblur is invalid, so no 16-bit TIFF was made.';
    if (edit.lens !== undefined && !validLens(edit.lens)) return 'The saved lens correction is invalid, so no 16-bit TIFF was made.';
    if (edit.lateralCa !== undefined && !validLateralCa(edit.lateralCa)) return 'The saved colour edge correction is invalid, so no 16-bit TIFF was made.';
    if (edit.defringe !== undefined && !validDefringe(edit.defringe)) return 'The saved fringe removal is invalid, so no 16-bit TIFF was made.';
    if (edit.lut !== undefined && !cleanLutRef(edit.lut)) return 'The saved LUT reference is invalid, so no 16-bit TIFF was made.';
    if (edit.glow !== undefined && !validGlow(edit.glow)) return 'The saved glow is invalid, so no 16-bit TIFF was made.';
    if (edit.zoomBurst !== undefined && !validZoomBurst(edit.zoomBurst)) return 'The saved zoom burst is invalid, so no 16-bit TIFF was made.';
    if (edit.grain !== undefined && !validGrain(edit.grain)) return 'The saved grain is invalid, so no 16-bit TIFF was made.';
    if (edit.channelCurves !== undefined && !validChannelCurves(edit.channelCurves)) return 'The saved channel curves are invalid, so no 16-bit TIFF was made.';
    if (edit.heal !== undefined && !validHeal(edit.heal)) return 'The saved spot healing is invalid, so no 16-bit TIFF was made.';
    if (edit.masks !== undefined && !validMasks(edit.masks)) {
      return 'One or more saved masks could not be safely included in the 16-bit TIFF.';
    }
  }
  if (framing && (
    !Number.isInteger(framing.turns) || !Number.isFinite(framing.straighten) ||
    !Number.isFinite(framing.x) || !Number.isFinite(framing.y) ||
    (framing.ratio !== null && (!(framing.ratio > 0) || !Number.isFinite(framing.ratio))) ||
    (framing.size !== undefined && (!(framing.size > 0) || !Number.isFinite(framing.size))) ||
    (framing.perspective !== undefined && (!Number.isFinite(framing.perspective.vertical) || !Number.isFinite(framing.perspective.horizontal)))
  )) return 'The saved crop or rotation is invalid, so no 16-bit TIFF was made.';
  return null;
}

/**
 * Rotate the sensor-derived picture to match the editor, apply straightening
 * with the preview's centre/coverage geometry, then cut the saved crop.
 * A neutral straighten retains the original exact integer sample mapping.
 * Non-zero straighten inverse-samples the decoded 16-bit pixels bilinearly;
 * it neither goes through an 8-bit canvas nor allocates a rotated full frame.
 * extraTurns first aligns the RAW to the picture the editor shows.
 */
/**
 * A smaller copy of a 16-bit picture (the editor's working copy, or one for measuring the histogram), averaged over the
 * source area each new pixel covers (a box filter), so no level is invented. The longest edge becomes maxEdge exactly; a
 * picture already that small is copied unchanged. When the source edge is a whole multiple of maxEdge, every new pixel
 * averages one whole block, exactly as before; otherwise the blocks are fractional, so a 6,048 px frame shrunk to 2,560
 * really is 2,560 px across, not 2,016 (whole blocks of 3), which was too soft to replace the 8-bit picture.
 */
export function shrinkRgb16(image: Rgb16Image, maxEdge: number): Rgb16Image {
  const longEdge = Math.max(image.width, image.height);
  const target = Math.max(1, Math.floor(maxEdge));
  if (longEdge <= target) return { width: image.width, height: image.height, data: image.data.slice() };
  if (longEdge % target === 0) return shrinkWholeBlocks(image, longEdge / target);
  return shrinkFractional(image, longEdge / target);
}

/** Each new pixel is the mean of one step x step block (a whole-number ratio). */
function shrinkWholeBlocks(image: Rgb16Image, step: number): Rgb16Image {
  const width = Math.max(1, Math.floor(image.width / step));
  const height = Math.max(1, Math.floor(image.height / step));
  const data = new Uint16Array(width * height * 3);
  const area = step * step;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < step; dy += 1) {
        let i = ((y * step + dy) * image.width + x * step) * 3;
        for (let dx = 0; dx < step; dx += 1, i += 3) { r += image.data[i]; g += image.data[i + 1]; b += image.data[i + 2]; }
      }
      const o = (y * width + x) * 3;
      data[o] = Math.round(r / area); data[o + 1] = Math.round(g / area); data[o + 2] = Math.round(b / area);
    }
  }
  return { width, height, data };
}

/**
 * Along one axis shrunk by a factor of at least 1, each source pixel falls in at most two new pixels: `to` (with weight
 * `first`) and the next (with weight `second`), each weight the share of that new pixel the source pixel covers. So a
 * new pixel's weights sum to 1.
 */
function boxSplits(sourceLength: number, length: number): { to: Int32Array; first: Float64Array; second: Float64Array } {
  const factor = sourceLength / length;
  const to = new Int32Array(sourceLength), first = new Float64Array(sourceLength), second = new Float64Array(sourceLength);
  for (let s = 0; s < sourceLength; s += 1) {
    const d = Math.min(length - 1, Math.floor(s / factor));
    const boundary = (d + 1) * factor;
    to[s] = d;
    if (boundary < s + 1 - 1e-9 && d + 1 < length) {
      first[s] = (boundary - s) / factor;
      second[s] = (s + 1 - boundary) / factor;
    } else {
      first[s] = 1 / factor;
    }
  }
  return { to, first, second };
}

/**
 * A fractional ratio: each new pixel averages the source area it covers, partial pixels at its edges weighted by how much
 * of them it covers. Each source row is read once, in order, into at most two rows of sums (the new row it lies in and
 * the next), so only those two rows are held beside the result.
 */
function shrinkFractional(image: Rgb16Image, factor: number): Rgb16Image {
  const width = Math.max(1, Math.min(image.width, Math.round(image.width / factor)));
  const height = Math.max(1, Math.min(image.height, Math.round(image.height / factor)));
  const across = boxSplits(image.width, width), down = boxSplits(image.height, height);
  const data = new Uint16Array(width * height * 3);
  const n = width * 3;
  const row = new Float64Array(n);
  let current = new Float64Array(n), next = new Float64Array(n);
  let currentRow = 0;
  const flush = () => {
    const o = currentRow * n;
    for (let i = 0; i < n; i += 1) data[o + i] = Math.min(65535, Math.max(0, Math.round(current[i])));
  };
  const src = image.data, to = across.to, first = across.first, second = across.second;
  for (let sy = 0; sy < image.height; sy += 1) {
    while (down.to[sy] > currentRow) {
      flush();
      const done = current; current = next; next = done; next.fill(0);
      currentRow += 1;
    }
    // Across: running sums for the new pixel being filled and the share carried into the next one. Every new pixel is
    // reached (each covers at least one source pixel's width), so every place in `row` is written.
    let d = 0, r = 0, g = 0, bl = 0, cr = 0, cg = 0, cb = 0;
    for (let sx = 0, i = sy * image.width * 3; sx < image.width; sx += 1, i += 3) {
      const t = to[sx];
      if (t !== d) {
        row[d * 3] = r; row[d * 3 + 1] = g; row[d * 3 + 2] = bl;
        r = cr; g = cg; bl = cb; cr = 0; cg = 0; cb = 0; d = t;
      }
      const a = first[sx], b = second[sx];
      const vr = src[i], vg = src[i + 1], vb = src[i + 2];
      r += vr * a; g += vg * a; bl += vb * a;
      if (b !== 0) { cr += vr * b; cg += vg * b; cb += vb * b; }
    }
    row[d * 3] = r; row[d * 3 + 1] = g; row[d * 3 + 2] = bl;
    const wa = down.first[sy], wb = down.second[sy];
    for (let i = 0; i < n; i += 1) current[i] += row[i] * wa;
    if (wb !== 0) for (let i = 0; i < n; i += 1) next[i] += row[i] * wb;
  }
  flush();
  return { width, height, data };
}

export function frameRgb16(image: Rgb16Image, framing: PhotoFraming, extraTurns = 0, reuseIdentity = false): Rgb16Image {
  const turns = (((framing.turns + extraTurns) % 4) + 4) % 4;
  const sideways = turns % 2 === 1;
  const width = sideways ? image.height : image.width;
  const height = sideways ? image.width : image.height;
  const crop = cropRectangle(width, height, framing);
  // Only the export path opts in: its source is a freshly decoded scratch
  // buffer that no other UI or persistent store can observe. No crop, turn,
  // straighten or dimension change means there is nothing to resample; keep
  // the source's 16-bit pixels in place and avoid a whole-frame copy.
  if (reuseIdentity && turns === 0 && Math.abs(framing.straighten) <= 1e-6 && !hasPerspective(framing.perspective) &&
      crop.x === 0 && crop.y === 0 && crop.width === image.width && crop.height === image.height) {
    return image;
  }
  const out = new Uint16Array(crop.width * crop.height * 3);
  const { width: w, height: h, data } = image;
  const keystone = hasPerspective(framing.perspective);
  const straighten = Math.abs(framing.straighten) > 1e-6 || keystone;
  const angle = framing.straighten * Math.PI / 180;
  const coverage = straighten && !keystone ? rotationCoverage(width, height, angle) : 1;
  // With a keystone the shared map (perspective.ts) decides coverage and source, exactly as the preview does.
  const map = keystone ? framingMap(width, height, framing.straighten, framing.perspective) : null;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  for (let y = 0; y < crop.height; y += 1) {
    const ty = crop.y + y;
    for (let x = 0; x < crop.width; x += 1) {
      const tx = crop.x + x;
      // Where this turned pixel comes from in the picture as decoded.
      const sx = turns === 0 ? tx : turns === 1 ? ty : turns === 2 ? w - 1 - tx : w - 1 - ty;
      const sy = turns === 0 ? ty : turns === 1 ? h - 1 - tx : turns === 2 ? h - 1 - ty : tx;
      const from = (sy * w + sx) * 3;
      const to = (y * crop.width + x) * 3;
      if (!straighten) {
        out[to] = data[from];
        out[to + 1] = data[from + 1];
        out[to + 2] = data[from + 2];
        continue;
      }
      // A destination pixel centre, in the rotated-but-uncropped canvas.
      // Inverse of drawFramedPhoto's rotate(angle) and scale(coverage).
      const dx = tx + 0.5 - width / 2;
      const dy = ty + 0.5 - height / 2;
      let px = (cos * dx + sin * dy) / coverage + width / 2 - 0.5;
      let py = (-sin * dx + cos * dy) / coverage + height / 2 - 0.5;
      if (map) { const p = map.source(dx, dy); if (p) { px = p[0]; py = p[1]; } }
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(px)));
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(py)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
      const fx = Math.max(0, Math.min(1, px - x0));
      const fy = Math.max(0, Math.min(1, py - y0));
      const xy = (xx: number, yy: number) => {
        const a = turns === 0 ? xx : turns === 1 ? yy : turns === 2 ? w - 1 - xx : w - 1 - yy;
        const b = turns === 0 ? yy : turns === 1 ? h - 1 - xx : turns === 2 ? h - 1 - yy : xx;
        return (b * w + a) * 3;
      };
      const topLeft = xy(x0, y0), topRight = xy(x1, y0);
      const bottomLeft = xy(x0, y1), bottomRight = xy(x1, y1);
      for (let c = 0; c < 3; c++) {
        const top = data[topLeft + c] * (1 - fx) + data[topRight + c] * fx;
        const bottom = data[bottomLeft + c] * (1 - fx) + data[bottomRight + c] * fx;
        out[to + c] = Math.round(top * (1 - fy) + bottom * fy);
      }
    }
  }
  return { width: crop.width, height: crop.height, data: out };
}

const TO_LINEAR = Float32Array.from({ length: 65536 }, (_, i) => {
  const v = i / 65535;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/** Apply global or local tone to display-encoded 16-bit samples without
 * collapsing them to 8 bits. Deliberately does not apply detail or masks. Each pixel on its own, so a caller may split
 * the samples into whole-pixel bands and tone them apart (the V3 edit worker does, across helper threads). */
export function applyToneRgb16(data: Uint16Array, edit: PhotoEdit): void {
  if (isNeutralTone(edit)) return;
  const CHUNK = 16384;
  const floats = new Float32Array(CHUNK * 4);
  for (let start = 0; start < data.length / 3; start += CHUNK) {
    const count = Math.min(CHUNK, data.length / 3 - start);
    for (let p = 0; p < count; p += 1) {
      const i = (start + p) * 3;
      floats[p * 4] = TO_LINEAR[data[i]];
      floats[p * 4 + 1] = TO_LINEAR[data[i + 1]];
      floats[p * 4 + 2] = TO_LINEAR[data[i + 2]];
    }
    applyPhotoEditLinear(floats.subarray(0, count * 4), edit);
    for (let p = 0; p < count; p += 1) {
      const i = (start + p) * 3;
      data[i] = Math.round(floats[p * 4] * 65535);
      data[i + 1] = Math.round(floats[p * 4 + 1] * 65535);
      data[i + 2] = Math.round(floats[p * 4 + 2] * 65535);
    }
  }
}

/**
 * Apply local Texture, Clarity and Sharpening at the *same image-wide radius*
 * as the preview's adjusted full photo. Each stripe takes an immutable halo
 * of input pixels, applies the mask's tone and detail to that small scratch
 * region, then blends only its interior using InFlight's existing mask alpha.
 * This preserves the distinction between original feather texture and
 * background without a 45 MP second image. Earlier masks are committed in
 * recipe order; subsequent masks always see their result, like the screen.
 */
function applyDetailMaskRgb16(image: Rgb16Image, mask: Mask, masks: readonly Mask[], local: PhotoEdit, bandPixels: number): void {
  const { width, height, data } = image;
  const edge = Math.max(width, height);
  const d = detailParams(local, edge);
  const denoiseRadius = noiseStrength(local.denoise) > 0 ? ((local.denoise ?? 0) > 1 ? 2 : 1) : 0;
  const grain = noiseStrength(local.denoiseLuminance);
  // Colour then grain filtering chain their neighbourhoods; detail adds its own reach after them.
  const blur = validMotionBlur(mask.motionBlur) ? motionBlurKernel(mask.motionBlur, edge) : null;
  const margin = Math.max(d.sharpenRadius, d.textureRadius, d.clarityRadius) + denoiseRadius + (grain > 0 ? 2 : 0) + (blur?.halo ?? 0);
  const blurSample = new Uint16Array(3);
  const needsLuma = masks.some(other => other.kind === 'tonal');
  // A band's top halo is retained before writing its interior. Ensuring at
  // least one margin's worth of interior keeps the previous original halo
  // sufficient, even for Clarity on a full-resolution Nikon image.
  const rows = Math.max(margin, Math.floor(bandPixels / width), 1);
  const stride = width * 3;
  let kept: Uint16Array | null = null;
  const pop = colourPopCentre(mask);
  for (let from = 0; from < height; from += rows) {
    const to = Math.min(height, from + rows);
    const first = Math.max(0, from - margin);
    const last = Math.min(height, to + margin);
    const source = data.slice(first * stride, last * stride);
    if (kept && first < from) source.set(kept, 0);
    const blurAlpha = blur ? effectiveAlpha(mask, masks, width, last - first, {
      aspect: height / width,
      view: { x: 0, y: first / height, w: 1, h: (last - first) / height },
      ...(needsLuma ? { luma: lumaFromRgb16(source, width, 0, last - first) } : {}),
    }) : null;
    // Capture the original (not locally adjusted) lower halo for next stripe.
    kept = to < height ? source.slice((Math.max(first, to - margin) - first) * stride, (to - first) * stride) : null;
    if (denoiseRadius > 0) denoiseChromaRgb16(source, width, last - first, noiseStrength(local.denoise), denoiseRadius as 1 | 2);
    if (grain > 0) denoiseLuminance(source, width, last - first, grain);
    applyToneRgb16(source, local);
    applyDetailRgb16(source, width, last - first, local, edge);
    const bandHeight = to - from;
    const offset = (from - first) * width;
    const alpha = blurAlpha?.subarray(offset, offset + width * bandHeight) ?? effectiveAlpha(mask, masks, width, bandHeight, {
      aspect: height / width,
      view: { x: 0, y: from / height, w: 1, h: bandHeight / height },
      ...(needsLuma ? { luma: lumaFromRgb16(data, width, from, bandHeight) } : {}),
    });
    for (let p = 0; p < alpha.length; p += 1) {
      const a = alpha[p];
      if (a <= 0) continue;
      const original = (from * width + p) * 3;
      if (blur && blurAlpha) motionBlurPixel(source, width, last - first, offset + p, blurAlpha, blur.taps, blurSample);
      const sample = blur ? blurSample : source;
      const adjusted = blur ? 0 : (offset + p) * 3;
      if (pop !== undefined) colourPopAt(sample, adjusted, 65535, pop, mask.colourPopWidth);
      for (let c = 0; c < 3; c++) {
        data[original + c] = blendSrgb16(data[original + c], sample[adjusted + c], a);
      }
    }
  }
}

/**
 * Apply the *same mask alpha and mask ordering* as the live editor to 16-bit RGB,
 * without converting the master through an 8-bit canvas. The current master is
 * display-encoded sRGB, so local tones use the same decode → tone → encode maths
 * as the 8-bit screen. This is preview-parity, not a claim of scene-linear masks.
 *
 * Calculate alpha for only a bounded row band: a 45 MP file never allocates
 * a second full-size RGBA float image or an entire full-size alpha plane.
 * Other masks may limit this mask, exactly as in the preview renderer.
 */
export function applyToneMasksRgb16(image: Rgb16Image, masks: readonly Mask[] | undefined, detailBandPixels = 220000): void {
  if (!masks?.length) return;
  const { width, height, data } = image;
  // 256k pixels = about 4 MiB temporary RGBA floats + 1 MiB alpha.
  const rows = Math.max(1, Math.floor(262144 / width));
  const groups = new Map<string, { members: Mask[]; eyes: Mask[] }>();
  const consumed = new Set<string>();
  for (let i = 0; i + 1 < masks.length; i++) {
    const group = masks[i+1];
    if (!isDenoisePair(masks[i], group)) continue;
    const members = denoiseMembers(group, masks), eyes = denoiseEyes(group, masks);
    groups.set(group.id, { members, eyes });
    members.forEach(member => consumed.add(member.id));
    eyes.forEach(eye => consumed.add(eye.id));
  }
  for (let index = 0; index < masks.length; index++) {
    const mask = masks[index], subject = masks[index+1];
    if (isDenoisePair(mask, subject)) {
      const group = groups.get(subject.id);
      applySubjectDenoise16(image, mask, subject, group?.members ?? [], masks, detailBandPixels, group?.eyes ?? []);
      index++;
      continue;
    }
    if (!maskIsActive(mask)) continue;
    const local: PhotoEdit = { exposure: 0, warmth: 0, colour: 0, ...mask.edit };
    if (consumed.has(mask.id)) { delete local.denoise; delete local.denoiseLuminance; }
    if (validMotionBlur(mask.motionBlur) || hasDetail(local) || noiseStrength(local.denoise) > 0 || noiseStrength(local.denoiseLuminance) > 0) {
      applyDetailMaskRgb16(image, mask, masks, local, detailBandPixels);
      continue;
    }
    const pop = colourPopCentre(mask);
    const tone = !isNeutralTone(local);
    if (pop === undefined && !tone) continue;
    for (let from = 0; from < height; from += rows) {
      const bandHeight = Math.min(rows, height - from);
      const alpha = effectiveAlpha(mask, masks, width, bandHeight, {
        aspect: height / width,
        view: { x: 0, y: from / height, w: 1, h: bandHeight / height },
        ...(masks.some(other => other.kind === 'tonal') ? { luma: lumaFromRgb16(data, width, from, bandHeight) } : {}),
      });
      if (!alpha.some((value) => value > 0)) continue;
      const count = width * bandHeight;
      if (!tone && pop !== undefined) {
        // A Colour-Pop-only layer needs neither a second tone pass nor a band of float RGBA.
        for (let p = 0; p < count; p++) {
          const strength = alpha[p];
          if (strength <= 0) continue;
          const src = (from * width + p) * 3;
          if (strength >= 1) {
            colourPopAt(data, src, 65535, pop, mask.colourPopWidth);
          } else {
            const r = data[src], g = data[src + 1], b = data[src + 2];
            colourPopAt(data, src, 65535, pop, mask.colourPopWidth);
            data[src] = blendSrgb16(r, data[src], strength);
            data[src + 1] = blendSrgb16(g, data[src + 1], strength);
            data[src + 2] = blendSrgb16(b, data[src + 2], strength);
          }
        }
        continue;
      }
      const rgba = new Float32Array(count * 4);
      for (let p = 0; p < count; p++) {
        const src = (from * width + p) * 3, dst = p * 4;
        rgba[dst] = TO_LINEAR[data[src]];
        rgba[dst + 1] = TO_LINEAR[data[src + 1]];
        rgba[dst + 2] = TO_LINEAR[data[src + 2]];
        rgba[dst + 3] = 1;
      }
      applyPhotoEditLinear(rgba, local);
      for (let p = 0; p < count; p++) {
        const strength = alpha[p];
        if (strength <= 0) continue;
        const src = (from * width + p) * 3, dst = p * 4;
        if (pop !== undefined) colourPopAt(rgba, dst, 1, pop, mask.colourPopWidth);
        // Linear-light mix, same convention as the 8-bit preview's blendEncoded8. The adjusted value is display-encoded.
        data[src] = blendSrgb16(data[src], Math.round(rgba[dst] * 65535), strength);
        data[src + 1] = blendSrgb16(data[src + 1], Math.round(rgba[dst + 1] * 65535), strength);
        data[src + 2] = blendSrgb16(data[src + 2], Math.round(rgba[dst + 2] * 65535), strength);
      }
    }
  }
}

/** Apply the edit in place: conservative chroma denoise, tone/colour,
 * global Texture/Clarity/Sharpening and then the same local mask ordering as screen. */
export function editRgb16(image: Rgb16Image, edit: PhotoEdit, lens?: { x: number; y: number; r?: number }): void {
  editStageRgb16(image, edit, lens);
  finishStageRgb16(image, edit);
}

/**
 * Everything `editRgb16` does to a picture before tone, in its order: lens, colour fringes, healing and the whole-photo
 * noise reduction (own denoise, colour noise, luminance noise). It is the slow part at high ISO, and it depends only on
 * the fields in `editStageKey`, so a caller re-rendering the same photo with new tone can keep its result
 * (src/v3/engine/editWorker.ts). `editStageRgb16` then `finishStageRgb16` is exactly `editRgb16`.
 */
export function editStageRgb16(image: Rgb16Image, edit: PhotoEdit, lens?: { x: number; y: number; r?: number }): void {
  stageBeforeOwnDenoise(image, edit, lens);
  // Camera-aware denoise first, on the original pixels, the same engine and guard as the preview.
  const own = ownDenoiseStrength(edit);
  if (own > 0) image.data.set(ownDenoiseRgb16(image, { strength: own, guard: true }).data);
  stageAfterOwnDenoise(image, edit);
}

/**
 * Helper threads for the own denoise's tiles (`ownDenoiseRgb16Parallel`), asked for only when the recipe has one; null
 * when there are none (no spare cores, or workers cannot be started), and the denoise then runs on this thread.
 */
export type DenoiseThreads = () => Promise<ParallelOption | null>;

/** `editStageRgb16` with the own denoise's tiles spread over `threads`: the same samples, value for value. */
export async function editStageRgb16Threaded(image: Rgb16Image, edit: PhotoEdit, lens: { x: number; y: number; r?: number } | undefined, threads: DenoiseThreads, place?: StagePlace): Promise<void> {
  stageBeforeOwnDenoise(image, edit, lens, place);
  const own = ownDenoiseStrength(edit);
  if (own > 0) {
    const pool = await threads();
    const options = { strength: own, guard: true };
    image.data.set((pool ? await ownDenoiseRgb16Parallel(image, { ...options, ...pool }) : ownDenoiseRgb16(image, options)).data);
  }
  stageAfterOwnDenoise(image, edit);
}

/**
 * The stage of one region of a full-size picture, value for value that region of `editStageRgb16(full)` (the desktop
 * app's 100% view, regionDetail.ts): lens, fringes and healing on the whole picture (they move or read pixels across it);
 * the own denoise with its noise model and guard read from the whole frame but run only on the tiles touching `area`
 * (ownDenoiseImage.ts AreaOption); then `area` is cut out and the colour and luminance noise reduction run on it alone,
 * which `area`'s margin (regionDetail.ts regionMargin) makes the same as on the whole. `full` is not changed.
 * About 27 of a 45 MP frame's 187 own-denoise tiles for a 2560 x 1440 view, instead of all of them (334 s on one thread).
 */
export async function editStageRgb16Area(
  full: Rgb16Image, edit: PhotoEdit, lens: { x: number; y: number; r?: number } | undefined, threads: DenoiseThreads,
  area: { x: number; y: number; width: number; height: number },
): Promise<Rgb16Image> {
  let image = full;
  if (hasLensCorrection(edit.lens) || hasFringeEdit(edit) || edit.heal?.length) {
    // Only these operations need to change the full frame. Keep the developed pixels intact for panning.
    image = { ...full, data: full.data.slice() };
    stageBeforeOwnDenoise(image, edit, lens);
  }
  const own = ownDenoiseStrength(edit);
  if (own > 0) {
    const pool = await threads();
    const options = { strength: own, guard: true, only: area };
    const result = pool ? await ownDenoiseRgb16Parallel(image, { ...options, ...pool }) : ownDenoiseRgb16(image, options);
    image = { ...image, data: result.data };
  }
  const cut = new Uint16Array(area.width * area.height * 3);
  for (let row = 0; row < area.height; row += 1) {
    const from = ((area.y + row) * image.width + area.x) * 3;
    cut.set(image.data.subarray(from, from + area.width * 3), row * area.width * 3);
  }
  const region: Rgb16Image = { width: area.width, height: area.height, data: cut };
  stageAfterOwnDenoise(region, edit);
  return region;
}

/**
 * Where a picture being staged sits in its whole frame, when it is only part of it (the V3 100% view's region develop,
 * src/v3/engine/regionDetail.ts): its rectangle as fractions of the frame, and the frame's own aspect (height / width).
 * Lens geometry, fringe and heal then work in the whole frame's coordinates.
 */
export interface StagePlace { view: { x: number; y: number; w: number; h: number }; aspect: number }

function stageBeforeOwnDenoise(image: Rgb16Image, edit: PhotoEdit, lens: { x: number; y: number; r?: number } | undefined, place?: StagePlace): void {
  const { data } = image;
  const context = { aspect: place?.aspect ?? image.height / image.width, view: place?.view ?? { x: 0, y: 0, w: 1, h: 1 }, lensCentre: lens };
  applyLensCorrection(data, image.width, image.height, 3, edit.lens, context);
  applyFringe(data, image.width, image.height, 3, edit, context);
  applyHeal(data, image.width, image.height, 3, 65535, edit.heal, context, Math.max(image.width, image.height));
}

function stageAfterOwnDenoise(image: Rgb16Image, edit: PhotoEdit): void {
  const { data } = image;
  const chroma = noiseStrength(edit.denoise);
  if (chroma > 0) denoiseChromaRgb16(data, image.width, image.height, chroma, (edit.denoise ?? 0) > 1 ? 2 : 1);
  const luma = noiseStrength(edit.denoiseLuminance);
  if (luma > 0 || hasDenoiseZones(edit.denoiseZones)) denoiseLuminance(data, image.width, image.height, luma, undefined, edit.denoiseZones);
}

/** What `editStageRgb16`'s result depends on: two recipes with the same key give the same staged picture. */
export function editStageKey(edit: PhotoEdit): string {
  return JSON.stringify([ownDenoiseStrength(edit), noiseStrength(edit.denoise), (edit.denoise ?? 0) > 1, noiseStrength(edit.denoiseLuminance),
    edit.denoiseZones ?? null, edit.lens ?? null, edit.lateralCa ?? null, edit.defringe ?? null, edit.heal ?? null]);
}

/** The rest of `editRgb16` after `editStageRgb16`: dehaze, capture detail, tone and colour, detail, masks and finishing. */
export function finishStageRgb16(image: Rgb16Image, edit: PhotoEdit, imageEdge = Math.max(image.width, image.height)): void {
  finishBeforeToneRgb16(image, edit, imageEdge);
  applyToneRgb16(image.data, edit);
  finishAfterToneRgb16(image, edit, imageEdge);
}

/** `finishStageRgb16` up to the whole-photo tone: dehaze and capture detail. Then `applyToneRgb16`, then the rest. */
export function finishBeforeToneRgb16(image: Rgb16Image, edit: PhotoEdit, imageEdge = Math.max(image.width, image.height)): void {
  applyDehaze(image.data, image.width, image.height, 3, 65535, edit.dehaze);
  applyCaptureDetailRgb16(image.data, image.width, image.height, edit, imageEdge);
}

/** `finishStageRgb16` after the whole-photo tone: detail, local masks and finishing. */
export function finishAfterToneRgb16(image: Rgb16Image, edit: PhotoEdit, imageEdge = Math.max(image.width, image.height)): void {
  applyDetailRgb16(image.data, image.width, image.height, edit, imageEdge);
  applyToneMasksRgb16(image, edit.masks);
  applyLutRgb16(image.data, edit.lut);
  applyGlowRgb16(image.data, image.width, image.height, edit.glow);
  applyZoomBurstRgb16(image.data, image.width, image.height, edit.zoomBurst);
  applyFinishingRgb16(image.data, image.width, image.height, edit);
}

/**
 * True when `finishStageRgb16` on a crop (with `finishTileMargin` pixels of context, and the whole picture's long edge as
 * `imageEdge`) gives the same pixels as on the whole picture: tone, curve, mixer and detail are local, but masks,
 * vignette, grain and dehaze depend on the whole frame. Capture deconvolution is local with its own context margin.
 * Used by the V3 100% detail tiles (src/v3/engine/detailTile.ts), which fall back to the whole picture otherwise.
 */
export function finishTileSafe(edit: PhotoEdit): boolean {
  if (edit.masks?.some(maskIsActive)) return false;
  if (edit.vignette !== undefined || edit.grain !== undefined || hasGlow(edit.glow) || hasZoomBurst(edit.zoomBurst)) return false;
  if (edit.dehaze !== undefined && edit.dehaze !== 0) return false;
  return true;
}

/** Pixels of context a tile needs on each side so its finish equals the whole picture's (see finishTileSafe). */
export function finishTileMargin(edit: PhotoEdit, imageEdge: number): number {
  const capture = deconvolutionParams(edit, imageEdge);
  const captureMargin = capture ? deconvolutionReach(capture) : 0;
  if (!hasDetail(edit)) return captureMargin;
  const d = detailParams(edit, imageEdge);
  // Capture detail runs before texture, clarity and sharpening. The later filters need already-sharpened neighbours.
  return captureMargin + Math.ceil(2 * Math.max(d.sharpenRadius, d.textureRadius, d.clarityRadius)) + 8;
}

/**
 * Frame (crop, quarter turns, straighten) and edit a 16-bit picture the caller owns: the export's maths, shared by the
 * main thread and the export worker. An identity framing works in place on `picture`; anything else allocates.
 */
export function frameAndEditRgb16(picture: Rgb16Image, turn: number, edit: PhotoEdit, framing: PhotoFraming | undefined): Rgb16Image {
  const framed = frameRgb16(picture, framing ?? DEFAULT_FRAMING, turn / 90, true);
  editRgb16(framed, edit, lensCentre(picture.width, picture.height, framing ?? DEFAULT_FRAMING, turn / 90));
  return framed;
}

/** `frameAndEditRgb16` with the own denoise's tiles spread over `threads` (editStageRgb16Threaded): the same samples. */
export async function frameAndEditRgb16Threaded(picture: Rgb16Image, turn: number, edit: PhotoEdit, framing: PhotoFraming | undefined, threads: DenoiseThreads): Promise<Rgb16Image> {
  const framed = frameRgb16(picture, framing ?? DEFAULT_FRAMING, turn / 90, true);
  await editStageRgb16Threaded(framed, edit, lensCentre(picture.width, picture.height, framing ?? DEFAULT_FRAMING, turn / 90), threads);
  finishStageRgb16(framed, edit);
  return framed;
}

/**
 * A kept 16-bit picture (already turned by `turn` degrees to match the editor) with this framing and edit, by the same
 * 16-bit maths as the export. Works on a copy; null when an edit cannot be carried at 16 bits yet (see master16Blocker).
 */
export function renderTurned16(picture: Rgb16Image, turn: number, edit: PhotoEdit, framing: PhotoFraming | undefined): Rgb16Image | null {
  if (master16Blocker(edit, framing)) return null;
  const framed = frameRgb16({ ...picture, data: picture.data.slice() }, framing ?? DEFAULT_FRAMING, turn / 90, true);
  editRgb16(framed, edit, lensCentre(picture.width, picture.height, framing ?? DEFAULT_FRAMING, turn / 90));
  return framed;
}

/** 16-bit samples to 8-bit screen pixels with one rounding (the decoder's samples are already display-encoded sRGB). */
export function rgb16ToRgba(image: Rgb16Image): Uint8ClampedArray<ArrayBuffer> {
  const pixels = image.width * image.height;
  const rgba = new Uint8ClampedArray(pixels * 4);
  for (let i = 0, o = 0; i < pixels * 3; i += 3, o += 4) {
    rgba[o] = Math.round(image.data[i] / 257);
    rgba[o + 1] = Math.round(image.data[i + 1] / 257);
    rgba[o + 2] = Math.round(image.data[i + 2] / 257);
    rgba[o + 3] = 255;
  }
  return rgba;
}

// The sRGB ICC profile is shared with the JPEG and PNG exports (iccEmbed.ts): a truthful output tag for display-encoded sRGB.

/** A baseline uncompressed 16-bit RGB TIFF, tagged with the actual output sRGB ICC profile. */
export function encodeTiff16(image: Rgb16Image, metadata?: TiffExportMetadata | null): Blob {
  const { width, height } = image;
  // TIFF strip offsets/counts below use 32-bit fields. Refuse corrupt or
  // impossible buffers rather than writing a plausible-looking damaged master.
  const pixels = width * height;
  const bytes = pixels * 6;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width <= 0 || height <= 0 || !Number.isSafeInteger(pixels) ||
      bytes > 0xffffffff - 65536 ||
      !(image.data instanceof Uint16Array) || image.data.length !== pixels * 3) {
    throw new Error('The 16-bit picture has invalid dimensions or pixel data.');
  }
  const entries: Array<[tag: number, type: number, count: number, value: number]> = [];
  const SHORT = 3, LONG = 4, RATIONAL = 5, ASCII = 2, UNDEFINED = 7;
  const software = 'InFlight\0';
  const xmp = tiffXmpPacket(metadata);
  const entryCount = xmp ? 16 : 15;
  const ifdOffset = 8;
  const extra = ifdOffset + 2 + entryCount * 12 + 4;
  const bitsOffset = extra;
  const resolutionOffset = bitsOffset + 6;
  const softwareOffset = resolutionOffset + 16;
  const profileOffset = softwareOffset + software.length + (software.length % 2);
  const xmpOffset = profileOffset + SRGB_ICC_PROFILE.length + (SRGB_ICC_PROFILE.length % 2);
  const dataOffset = xmpOffset + (xmp ? xmp.length + (xmp.length % 2) : 0);
  const byteCount = width * height * 6;
  entries.push(
    [256, LONG, 1, width], [257, LONG, 1, height], [258, SHORT, 3, bitsOffset], [259, SHORT, 1, 1], [262, SHORT, 1, 2],
    [273, LONG, 1, dataOffset], [277, SHORT, 1, 3], [278, LONG, 1, height], [279, LONG, 1, byteCount],
    [282, RATIONAL, 1, resolutionOffset], [283, RATIONAL, 1, resolutionOffset + 8], [284, SHORT, 1, 1], [296, SHORT, 1, 2],
    [305, ASCII, software.length, softwareOffset],
    ...(xmp ? [[700, 1, xmp.length, xmpOffset] as [number, number, number, number]] : []),
    [34675, UNDEFINED, SRGB_ICC_PROFILE.length, profileOffset],
  );
  const header = new ArrayBuffer(dataOffset);
  const view = new DataView(header);
  view.setUint16(0, 0x4949, true);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);
  view.setUint16(ifdOffset, entryCount, true);
  entries.forEach(([tag, type, count, value], index) => {
    const at = ifdOffset + 2 + index * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    if (type === SHORT && count === 1) view.setUint16(at + 8, value, true);
    else view.setUint32(at + 8, value, true);
  });
  view.setUint32(ifdOffset + 2 + entryCount * 12, 0, true);
  for (let c = 0; c < 3; c += 1) view.setUint16(bitsOffset + c * 2, 16, true);
  for (const at of [resolutionOffset, resolutionOffset + 8]) { view.setUint32(at, 300, true); view.setUint32(at + 4, 1, true); }
  for (let i = 0; i < software.length; i += 1) view.setUint8(softwareOffset + i, software.charCodeAt(i));
  new Uint8Array(header, profileOffset, SRGB_ICC_PROFILE.length).set(SRGB_ICC_PROFILE);
  if (xmp) new Uint8Array(header, xmpOffset, xmp.length).set(xmp);
  let samples = image.data;
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
    samples = new Uint16Array(image.data.length);
    const out = new DataView(samples.buffer);
    image.data.forEach((value, i) => out.setUint16(i * 2, value, true));
  }
  return new Blob([header, samples as Uint16Array<ArrayBuffer>], { type: 'image/tiff' });
}

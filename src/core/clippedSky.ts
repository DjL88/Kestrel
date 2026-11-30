/**
 * InFlight V3 "Places": the "Sky clipped · Fix" popover (owner decision, wireframe comments 30 Nov 2026).
 *
 * MEASURE. From the 16-bit picture, every pixel the shown picture paints white is put in exactly one of three groups:
 *  1. recoverable: no channel reached the sensor's clip. The detail is in the RAW; only the shown rendering (the camera
 *     JPEG, or the edit at its current exposure) threw it away. A soft highlight shoulder brings it back.
 *  2. rebuildable: one or two channels reached the sensor's clip, at least one did not. The missing channel can be
 *     rebuilt from the others (classical highlight reconstruction, a RAW-stage step).
 *  3. blown: every channel reached the sensor's clip. There is no detail. It can only be eased to a clean white with
 *     no grey, pink or cyan edge. Nothing is painted in.
 * The three shares add up to the "looks white" share the popover states first ("Sky: 6% looks white").
 *
 * PLAN. The fix is a set of ordinary recipe changes, applied by the caller as ONE Undo step:
 *  - recover: a highlight shoulder (`rolloff`, sized from the measured headroom) and a small Highlights pull;
 *  - rebuild and ease: offered only when the RAW develop can do them (`canRebuild`, `canEaseWhite`); otherwise listed
 *    as not available yet, with the share they would have covered, never claimed;
 *  - darken: an optional gentle sky darkening, a gradient from the top limited to the brightest tones (v3Masks),
 *    labelled approximate.
 *
 * Which pixels are sky: the caller's region when it has one (a sky mask); otherwise a classical estimate (bright, not
 * strongly warm, connected to the top edge) labelled approximate; if that finds almost nothing, the whole frame, said
 * as "frame", not "sky". Nothing here recognises anything.
 *
 * Pure: no DOM. Unit-tested in clippedSky.test.ts on synthetic 16-bit frames.
 */
import type { PhotoEdit } from './photoEdits';
import type { Mask } from './maskTypes';
import { addLayer, gradientLayer, limitToBrightness, nextMaskId, setLayerValue } from './v3Masks';

/** Interleaved RGB, 16 bits per channel, as the RAW develop and master16 hold it. */
export interface Rgb16 { data: Uint16Array; width: number; height: number }

export interface SkyClipInput {
  picture: Rgb16;
  /**
   * The level each channel saturated at on the sensor, in the picture's scale. One number for all three, or one per
   * channel. Default: 0.998 × 65535.
   */
  sensorClip?: number | readonly [number, number, number];
  /** The level at which the shown picture is white (any channel at or above it looks clipped). Default: the lowest sensorClip. */
  shownWhite?: number;
  /** Optional sky weights, one per pixel: 0..1 floats or 0..255 bytes. A pixel counts when its weight is at least a half. */
  region?: Float32Array | Uint8Array | null;
  /** Measure every `step`-th pixel across and down (default: about 1.5 million samples at most). */
  step?: number;
}

export type ClipScope = 'sky' | 'sky-approximate' | 'frame';

export interface ClipShares { looksWhite: number; recoverable: number; rebuildable: number; blown: number }

export interface SkyClipReport {
  scope: ClipScope;
  /** Shares of the measured area (the sky, or the frame). recoverable + rebuildable + blown = looksWhite. */
  shares: ClipShares;
  /** The same counts as shares of the whole frame. */
  ofFrame: ClipShares;
  /** Share of the frame the measured area covers. */
  areaShare: number;
  /** Measured headroom above the shown white in the recoverable pixels (EV, 99th percentile), 0 when none. */
  headroomEv: number;
  /** A coarse map of the blown pixels for the "Show" hatching: 1 byte per cell, 255 = all blown. */
  blownMap: { w: number; h: number; cells: Uint8Array };
  /** Samples measured. */
  samples: number;
}

const DEFAULT_CLIP = Math.round(0.998 * 65535);
const MAP_EDGE = 64;
const MAX_SAMPLES = 1_500_000;
/** Below this share of the frame a sky estimate is not trusted, and the whole frame is measured instead. */
const MIN_SKY_SHARE = 0.02;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function validPicture(p: Rgb16 | null | undefined): p is Rgb16 {
  return !!p && Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height) && p.width > 0 && p.height > 0
    && p.data instanceof Uint16Array && p.data.length === p.width * p.height * 3;
}

/**
 * A classical sky estimate: pixels at least `bright` of the shown white, not clearly warm (blue at least ~90% of red),
 * or clipped, connected to the top edge, on a coarse grid. Weights 0 or 1 at full size. Approximate by construction.
 */
export function estimateSky(picture: Rgb16, shownWhite = DEFAULT_CLIP, bright = 0.5): Uint8Array {
  const { width, height, data } = picture;
  const scale = Math.max(1, Math.ceil(Math.max(width, height) / 128));
  const gw = Math.ceil(width / scale), gh = Math.ceil(height / scale);
  const candidate = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) for (let gx = 0; gx < gw; gx += 1) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = gy * scale; y < Math.min(height, (gy + 1) * scale); y += 1) for (let x = gx * scale; x < Math.min(width, (gx + 1) * scale); x += 1) {
      const i = (y * width + x) * 3;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n += 1;
    }
    r /= n; g /= n; b /= n;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Clipped pixels join too (a partly clipped sky is often not blue any more), but only where joined to the top.
    candidate[gy * gw + gx] = (luma >= bright * shownWhite && b >= 0.9 * r) || Math.max(r, g, b) >= shownWhite ? 1 : 0;
  }
  // Flood from the top row.
  const sky = new Uint8Array(gw * gh);
  const queue: number[] = [];
  for (let gx = 0; gx < gw; gx += 1) if (candidate[gx]) { sky[gx] = 1; queue.push(gx); }
  while (queue.length) {
    const at = queue.pop()!;
    const x = at % gw, y = (at - x) / gw;
    const visit = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) return;
      const j = ny * gw + nx;
      if (candidate[j] && !sky[j]) { sky[j] = 1; queue.push(j); }
    };
    visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1);
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) out[y * width + x] = sky[Math.floor(y / scale) * gw + Math.floor(x / scale)] ? 255 : 0;
  return out;
}

const emptyShares = (): ClipShares => ({ looksWhite: 0, recoverable: 0, rebuildable: 0, blown: 0 });

/** Measure the clipped sky (or frame). Null when the picture cannot be read. */
export function measureSkyClip(input: SkyClipInput): SkyClipReport | null {
  const { picture } = input;
  if (!validPicture(picture)) return null;
  const { width, height, data } = picture;
  const clipIn = input.sensorClip;
  const clip: [number, number, number] = Array.isArray(clipIn)
    ? [0, 1, 2].map((c) => (finite(clipIn[c]) && clipIn[c] > 0 ? clipIn[c] : DEFAULT_CLIP)) as [number, number, number]
    : finite(clipIn) && (clipIn as number) > 0 ? [clipIn as number, clipIn as number, clipIn as number] : [DEFAULT_CLIP, DEFAULT_CLIP, DEFAULT_CLIP];
  const shownWhite = finite(input.shownWhite) && input.shownWhite > 0 ? input.shownWhite : Math.min(...clip);

  let region: Float32Array | Uint8Array | null = input.region && input.region.length === width * height ? input.region : null;
  let scope: ClipScope = region ? 'sky' : 'sky-approximate';
  const half = region instanceof Float32Array ? 0.5 : 128;
  if (!region) {
    region = estimateSky(picture, shownWhite);
    let inSky = 0;
    for (let i = 0; i < region.length; i += 1) if (region[i] >= 128) inSky += 1;
    if (inSky / region.length < MIN_SKY_SHARE) { region = null; scope = 'frame'; }
  }

  const step = finite(input.step) && input.step >= 1 ? Math.floor(input.step) : Math.max(1, Math.ceil(Math.sqrt((width * height) / MAX_SAMPLES)));
  const mapW = Math.max(1, Math.min(MAP_EDGE, Math.ceil(width / Math.max(1, Math.ceil(Math.max(width, height) / MAP_EDGE)))));
  const mapH = Math.max(1, Math.ceil(height * mapW / width));
  const blownCells = new Uint32Array(mapW * mapH), cellSamples = new Uint32Array(mapW * mapH);

  let samples = 0, area = 0;
  const counts = emptyShares();
  const headroom: number[] = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const p = y * width + x;
      samples += 1;
      const cell = Math.min(mapH - 1, Math.floor(y * mapH / height)) * mapW + Math.min(mapW - 1, Math.floor(x * mapW / width));
      cellSamples[cell] += 1;
      if (region && region[p] < half) continue;
      area += 1;
      const i = p * 3;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (Math.max(r, g, b) < shownWhite) continue;
      counts.looksWhite += 1;
      const atClip = (r >= clip[0] ? 1 : 0) + (g >= clip[1] ? 1 : 0) + (b >= clip[2] ? 1 : 0);
      if (atClip === 3) { counts.blown += 1; blownCells[cell] += 1; }
      else if (atClip > 0) counts.rebuildable += 1;
      else { counts.recoverable += 1; if (headroom.length < 200_000) headroom.push(Math.max(r, g, b)); }
    }
  }
  const of = (n: number, total: number) => (total > 0 ? n / total : 0);
  const shares: ClipShares = {
    looksWhite: of(counts.looksWhite, area), recoverable: of(counts.recoverable, area), rebuildable: of(counts.rebuildable, area), blown: of(counts.blown, area),
  };
  const ofFrame: ClipShares = {
    looksWhite: of(counts.looksWhite, samples), recoverable: of(counts.recoverable, samples), rebuildable: of(counts.rebuildable, samples), blown: of(counts.blown, samples),
  };
  let headroomEv = 0;
  if (headroom.length) {
    headroom.sort((a, b) => a - b);
    const p99 = headroom[Math.min(headroom.length - 1, Math.floor(headroom.length * 0.99))];
    headroomEv = Math.max(0, Math.log2(p99 / shownWhite));
  }
  const cells = new Uint8Array(mapW * mapH);
  for (let i = 0; i < cells.length; i += 1) cells[i] = cellSamples[i] ? Math.round(255 * blownCells[i] / cellSamples[i]) : 0;
  return { scope, shares, ofFrame, areaShare: of(area, samples), headroomEv, blownMap: { w: mapW, h: mapH, cells }, samples };
}

// ------------------------------------------------------------------ the fix as recipe changes

export type SkyFixStepId = 'recover' | 'rebuild' | 'ease' | 'darken';

export interface SkyFixStep {
  id: SkyFixStepId;
  /** Share of the measured area this step is for (darken: the measured area itself). */
  share: number;
  /** True when this step is part of the fix; false when it is not available yet or not needed. */
  applied: boolean;
  /** i18n key (V3 area) for the line in the popover. */
  key: string;
}

export interface SkyFixPlan {
  steps: SkyFixStep[];
  /** The global recipe changes (one Undo step together with `masks`). Empty when nothing would change. */
  patch: Partial<PhotoEdit>;
  /** The new mask list when the darkening was added, else null (masks unchanged). */
  masks: Mask[] | null;
  /** Nothing in this fix can change the picture. */
  empty: boolean;
}

export interface SkyFixOptions {
  /** The RAW develop can rebuild partly clipped channels (classical highlight reconstruction). Default false. */
  canRebuild?: boolean;
  /** The develop can ease fully clipped areas to a clean white with no coloured edge (#2034). Default false. */
  canEaseWhite?: boolean;
  /** Add the gentle sky darkening (gradient limited to the brightest tones). Default true when measured on a sky. */
  darken?: boolean;
}

/** Below this share of the area a step is not worth a line. */
const MIN_STEP_SHARE = 0.0005;

/** Plan the fix from a measurement and the current recipe. Pure: the caller applies `patch` and `masks` as one step. */
export function planSkyFix(report: SkyClipReport, current: PhotoEdit, options: SkyFixOptions = {}): SkyFixPlan {
  const steps: SkyFixStep[] = [];
  const patch: Partial<PhotoEdit> = {};
  const { recoverable, rebuildable, blown } = report.shares;

  if (recoverable >= MIN_STEP_SHARE) {
    // The shoulder fits up to 2 EV above white at 1; sized from the measured headroom, at least a gentle 0.3.
    const rolloff = Math.round(clamp(report.headroomEv / 2, 0.3, 1) * 100) / 100;
    if (!(finite(current.rolloff) && current.rolloff >= rolloff)) patch.rolloff = rolloff;
    const pull = Math.round(clamp(-0.15 - recoverable * 2, -0.5, -0.15) * 100) / 100;
    if (!(finite(current.highlights) && current.highlights <= pull)) patch.highlights = pull;
    steps.push({ id: 'recover', share: recoverable, applied: Object.keys(patch).length > 0, key: 'skyFixRecover' });
  }
  if (rebuildable >= MIN_STEP_SHARE) {
    steps.push({ id: 'rebuild', share: rebuildable, applied: false, key: options.canRebuild ? 'skyFixRebuildInDevelop' : 'skyFixRebuildNotYet' });
  }
  if (blown >= MIN_STEP_SHARE) {
    steps.push({ id: 'ease', share: blown, applied: false, key: options.canEaseWhite ? 'skyFixEaseInDevelop' : 'skyFixEaseNotYet' });
  }

  let masks: Mask[] | null = null;
  const wantDarken = options.darken ?? report.scope !== 'frame';
  if (wantDarken && report.scope !== 'frame' && report.shares.looksWhite >= MIN_STEP_SHARE) {
    const list = current.masks ?? [];
    const id = nextMaskId(list, 'v3-sky-');
    const added = addLayer(list, gradientLayer(id, { x: 0.5, y: 0 }, { x: 0.5, y: 0.55 }));
    if (added.ok) {
      const limited = limitToBrightness(setLayerValue(added.masks, id, 'exposure', -0.25), id, 'highlights');
      if (limited.some((m) => m.id === id && m.parts?.length)) masks = limited;
    }
    steps.push({ id: 'darken', share: report.areaShare, applied: masks !== null, key: masks ? 'skyFixDarken' : 'skyFixDarkenNoRoom' });
  }
  return { steps, patch, masks, empty: Object.keys(patch).length === 0 && masks === null };
}

/** A share as the popover says it: "6%", "4.2%", "0.5%", "less than 0.1%". */
export function shareWords(share: number): string {
  if (!finite(share) || share <= 0) return '0%';
  const pctValue = share * 100;
  if (pctValue < 0.1) return 'less than 0.1%';
  if (pctValue >= 10) return `${Math.round(pctValue)}%`;
  return `${Math.round(pctValue * 10) / 10}%`;
}

/** British English drafts for the popover, for the integrator to add to src/i18n/areas/v3 (edit.ts). {share} is filled. */
export const SKY_FIX_WORDS_EN: Readonly<Record<string, string>> = {
  skyClippedTitle: 'Sky clipped · Fix',
  skyLooksWhite: 'Sky: {share} looks white',
  skyLooksWhiteApprox: 'Sky (approximate): {share} looks white',
  frameLooksWhite: 'Photo: {share} looks white',
  skyFixRecover: 'Recovered from the RAW: {share} had detail the camera JPEG threw away',
  skyFixRebuildInDevelop: 'Rebuilt from the unclipped colours: {share}',
  skyFixRebuildNotYet: 'Partly clipped: {share}. Rebuilding it from the unclipped colours is not available yet.',
  skyFixEaseInDevelop: 'Eased to clean white, no grey or pink edge: {share} (blown in the camera)',
  skyFixEaseNotYet: 'Blown in the camera: {share}. There is no detail there to bring back.',
  skyFixDarken: 'Then the sky area is a little darker so the subject stands out (sky area, approximate)',
  skyFixDarkenNoRoom: 'Six areas already: the sky darkening was not added.',
  skyFixApply: 'Apply · one Undo',
  skyFixShow: 'Show the {share}',
  skyFixNothing: 'Nothing here can be brought back by an edit.',
};

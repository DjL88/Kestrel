/**
 * One developed photo, analysed the way V3's edit worker does it (src/v3/engine/editWorker.ts), plus the measuring the
 * app does not do: RAW develop against the camera's own JPEG (scripts/raw-gate/metrics.ts), the subject mask against the
 * owner's own mask (scripts/v3/subject-eval.ts's IoU and src/core/maskEval's boundary F), and the auto edit's before and
 * after at 100 %. Every picture it writes goes into the photo's folder inside --out.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoDevelop, recipeAtStrength } from '../../src/core/autoDevelop';
import { findSubjectClassical, type SubjectFound } from '../../src/core/classicalSubject';
import { boundaryFScore } from '../../src/core/maskEval/metrics';
import { frameAndEditRgb16, master16Blocker, rgb16ToRgba, shrinkRgb16, type Rgb16Image } from '../../src/core/master16';
import { DEFAULT_EDIT, type PhotoEdit } from '../../src/core/photoEdits';
import { source as words } from '../../src/i18n/areas/v3/source';
import { compare, crop, ncc, orient, thumbnail, type Comparison, type Picture } from '../raw-gate/metrics';
import { encodePng, sideBySide } from '../raw-gate/png';
import { iou } from '../v3/subject-eval';
import { asPicture, decodePicture, encodeJpeg, type Rgba } from './photos';
import type { AutoRow, MaskRow, RawRow } from './stats';

/** The edit worker's sizes. */
export const WORKING_EDGE = 2560;
export const ANALYSIS_EDGE = 1024;
const CROP = 384;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const plain = (key: string | null | undefined) => (key ? (words as Record<string, string>)[key] ?? key : '');

// ---------------------------------------------------------------- RAW against the camera's JPEG

/** Turn the camera's JPEG to match the develop: the RAW's tag first, then any turn whose shape fits, best correlation. */
function upright(camera: Picture, developed: Picture, tag: number | null): Picture | null {
  const aspect = developed.width / developed.height;
  let best: { picture: Picture; score: number } | null = null;
  for (const o of [...new Set([tag ?? 1, 1, 3, 6, 8])]) {
    const w = o >= 5 ? camera.height : camera.width, h = o >= 5 ? camera.width : camera.height;
    if (Math.abs(w / h / aspect - 1) >= 0.03) continue;
    const turned = orient(camera, o);
    const block = Math.max(8, Math.floor(Math.max(turned.width, turned.height) / 256));
    const c = thumbnail(turned, turned.width, turned.height, block, undefined, 4);
    const d = thumbnail(developed, turned.width, turned.height, block, { scale: developed.width / turned.width, offsetX: 0, offsetY: 0 }, 4);
    const score = ncc(c.y, d.y);
    if (!best || score > best.score) best = { picture: turned, score };
  }
  return best?.picture ?? null;
}

export interface RawResult { row: RawRow; extra: { chromaRatio: number; contrastRatio: number; da: number; db: number; alignment: number; fullSizeJpeg: boolean; cameraSize: string }; sheets: string[]; overview: string; detailAt: { x: number; y: number } | null }

export function rawAgainstCamera(name: string, developed: Rgb16Image, camera: { picture: Picture; orientation: number | null }, dir: string, rel: string): RawResult | { problem: string } {
  const dev = asPicture(developed);
  const turned = upright(camera.picture, dev, camera.orientation);
  if (!turned) return { problem: `the camera's JPEG (${camera.picture.width} × ${camera.picture.height}) is not the shape of the develop (${dev.width} × ${dev.height})` };
  let result: Comparison;
  try {
    result = compare(dev, turned, { crops: 8 });
  } catch (error) {
    return { problem: `could not compare (${(error as Error).message})` };
  }
  const sheets: string[] = [];
  result.detail.crops.slice(0, 4).forEach((c, i) => {
    const cam = crop(turned, c.x, c.y, c.size, c.size);
    const kes = crop(dev, c.x, c.y, c.size, c.size, { scale: result.mapping.scale, offsetX: c.offsetX, offsetY: c.offsetY });
    const sheet = sideBySide([cam, kes], c.size, 2);
    const file = `raw-detail-${i + 1}.png`;
    writeFileSync(join(dir, file), encodePng(sheet.width, sheet.height, sheet.rgb));
    sheets.push(`${rel}/${file}`);
  });
  // Whole frame, small, camera left and Kestrel right.
  const step = Math.max(1, Math.ceil(Math.max(turned.width, turned.height) / 640));
  const w = Math.floor(turned.width / step), h = Math.floor(turned.height / step);
  const cam = crop(turned, 0, 0, w, h, { scale: step, offsetX: 0, offsetY: 0 });
  const kes = crop(dev, 0, 0, w, h, { scale: step * result.mapping.scale, offsetX: result.mapping.offsetX, offsetY: result.mapping.offsetY });
  const pad = 8, width = w * 2 + pad, rgba = new Uint8ClampedArray(width * h * 4).fill(255);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let k = 0; k < 3; k += 1) {
    rgba[(y * width + x) * 4 + k] = Math.round(Math.min(1, Math.max(0, cam[(y * w + x) * 3 + k])) * 255);
    rgba[(y * width + w + pad + x) * 4 + k] = Math.round(Math.min(1, Math.max(0, kes[(y * w + x) * 3 + k])) * 255);
  }
  writeFileSync(join(dir, 'raw-overview.jpg'), encodeJpeg({ width, height: h, data: rgba }, 88));
  return {
    row: {
      name, detailRatio: r3(result.detail.ratio), gradientRatio: r3(result.detail.gradientRatio), noiseRatio: r3(result.noise.ratio),
      dE: r3(result.colour.dE), dL: r3(result.colour.dL), toneMaxDiff: r3(result.tone.maxDiff),
    },
    extra: {
      chromaRatio: r3(result.colour.chromaRatio), contrastRatio: r3(result.tone.contrastRatio), da: r3(result.colour.da), db: r3(result.colour.db),
      alignment: r3(result.alignment), fullSizeJpeg: Math.max(turned.width, turned.height) >= 0.95 * Math.max(dev.width, dev.height), cameraSize: `${turned.width} × ${turned.height}`,
    },
    sheets, overview: `${rel}/raw-overview.jpg`,
    detailAt: result.detail.crops[0] ? { x: (result.detail.crops[0].x + result.detail.crops[0].size / 2) * result.mapping.scale + result.detail.crops[0].offsetX, y: (result.detail.crops[0].y + result.detail.crops[0].size / 2) * result.mapping.scale + result.detail.crops[0].offsetY } : null,
  };
}

// ---------------------------------------------------------------- subject and auto edit

function rgbaOf(img: Rgb16Image): Rgba { return { width: img.width, height: img.height, data: rgb16ToRgba(img) }; }

/** The app's mask view: the subject at full strength, the background dimmed (no colour-only cue). */
function maskOverlay(rgba: Rgba, weights: Float32Array): Rgba {
  const out = new Uint8ClampedArray(rgba.data.length);
  for (let p = 0, i = 0; p < rgba.width * rgba.height; p += 1, i += 4) {
    const k = 0.22 + 0.78 * Math.min(1, Math.max(0, weights[p] ?? 0));
    out[i] = rgba.data[i] * k; out[i + 1] = rgba.data[i + 1] * k; out[i + 2] = rgba.data[i + 2] * k; out[i + 3] = 255;
  }
  return { width: rgba.width, height: rgba.height, data: out };
}

/** The owner's mask, resized to the analysis size, as 0..1 (white = subject; alpha counts). */
async function loadMask(bytes: Uint8Array, w: number, h: number): Promise<Float32Array> {
  const m = await decodePicture(bytes);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * m.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * m.height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * m.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * m.width) / w));
      let s = 0, n = 0;
      for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) {
        const i = (yy * m.width + xx) * 4;
        s += ((0.299 * m.data[i] + 0.587 * m.data[i + 1] + 0.114 * m.data[i + 2]) / 255) * (m.data[i + 3] / 255); n += 1;
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

/** Share of pixels with every channel at or above 254 (clipped) or at or below 1 (crushed). */
function clipShares(img: Rgb16Image): { clipped: number; crushed: number; meanLuma: number } {
  let clipped = 0, crushed = 0, sum = 0;
  const n = img.width * img.height, hi = 254 * 257, lo = 1 * 257;
  for (let i = 0; i < n * 3; i += 3) {
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
    if (r >= hi && g >= hi && b >= hi) clipped += 1;
    if (r <= lo && g <= lo && b <= lo) crushed += 1;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return { clipped: clipped / n, crushed: crushed / n, meanLuma: sum / n / 65535 };
}

function cropRgb16(img: Rgb16Image, x0: number, y0: number, size: number): Rgba {
  const w = Math.min(size, img.width), h = Math.min(size, img.height);
  const x = Math.max(0, Math.min(img.width - w, Math.round(x0))), y = Math.max(0, Math.min(img.height - h, Math.round(y0)));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let yy = 0; yy < h; yy += 1) for (let xx = 0; xx < w; xx += 1) {
    const s = ((y + yy) * img.width + x + xx) * 3, o = (yy * w + xx) * 4;
    out[o] = Math.round(img.data[s] / 257); out[o + 1] = Math.round(img.data[s + 1] / 257); out[o + 2] = Math.round(img.data[s + 2] / 257); out[o + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

function pair(a: Rgba, b: Rgba, gap = 8): Rgba {
  const width = a.width + gap + b.width, height = Math.max(a.height, b.height);
  const out = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [img, left] of [[a, 0], [b, a.width + gap]] as const) for (let y = 0; y < img.height; y += 1) {
    out.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), (y * width + left) * 4);
  }
  return { width, height, data: out };
}

export interface EditResult {
  subject: { confidence: string; method: string; coverage: number; box: { x: number; y: number; w: number; h: number } } | null;
  maskImage: string | null;
  mask: MaskRow | null;
  auto: AutoRow & { steps: string[]; reason: string; denoise: { global: number; background: number; subject: number }; lumaBefore: number; lumaAfter: number };
  frame: string;
  crops: { label: string; file: string }[];
  ms: { subject: number; auto: number; render: number };
}

const stepText = (s: { key: string; value?: number }) => plain(s.key) + (typeof s.value === 'number' && Number.isFinite(s.value) ? ` (${Math.round(s.value * 100) / 100})` : '');

/**
 * Subject, auto edit and before / after, exactly the edit worker's steps (2560 px working copy, 1024 px analysis copy,
 * strength 1), with the after rendered at full size so the 100 % crops show what an export would hold.
 * `full` is consumed: it is edited in place for the "after".
 */
export async function analyseEdit(name: string, full: Rgb16Image, opts: { iso?: number; focusBox: { x: number; y: number; w: number; h: number } | null; maskBytes: Uint8Array | null; detailAt: { x: number; y: number } | null; dir: string; rel: string }): Promise<EditResult> {
  const t0 = Date.now();
  const work = shrinkRgb16(full, WORKING_EDGE);
  const small = shrinkRgb16(work, ANALYSIS_EDGE);
  const rgba = rgbaOf(small);
  let found: SubjectFound | null = null;
  try { found = findSubjectClassical({ rgba: rgba.data, width: rgba.width, height: rgba.height, focusBox: opts.focusBox }); } catch { found = null; }
  const t1 = Date.now();
  const result = autoDevelop({ rgba: rgba.data, width: rgba.width, height: rgba.height, iso: opts.iso, subject: found });
  const recipe: PhotoEdit = recipeAtStrength(result.recipe, 1);
  const t2 = Date.now();

  let maskImage: string | null = null;
  if (found && found.confidence !== 'low' && found.weights.length === rgba.width * rgba.height) {
    writeFileSync(join(opts.dir, 'mask.jpg'), encodeJpeg(maskOverlay(rgba, found.weights), 85));
    maskImage = `${opts.rel}/mask.jpg`;
  }
  let mask: MaskRow | null = null;
  if (opts.maskBytes) {
    const truth = await loadMask(opts.maskBytes, rgba.width, rgba.height);
    const estimate = found ? found.weights : new Float32Array(truth.length);
    let share = 0;
    for (const v of truth) share += v > 0.5 ? 1 : 0;
    mask = { name, iou: r3(iou(estimate, truth)), boundaryF: r3(boundaryFScore(estimate, truth, rgba.width, rgba.height, 2)), truthShare: share / truth.length, confidence: found?.confidence ?? 'none' };
  }

  // Whole frame before / after from the working copy (the app's own preview path), long edge 960.
  const blocked = master16Blocker(recipe, undefined);
  const view = shrinkRgb16(work, 960);
  const before = rgbaOf(view);
  const after = blocked ? before : rgbaOf(frameAndEditRgb16({ ...view, data: view.data.slice() }, 0, recipe, undefined));
  writeFileSync(join(opts.dir, 'edit-frame.jpg'), encodeJpeg(pair(before, after), 88));

  // 100 % crops: where the subject is, and where the most detail is.
  const centres: { label: string; x: number; y: number }[] = [];
  if (found) centres.push({ label: 'Subject', x: (found.box.x + found.box.w / 2) * full.width, y: (found.box.y + found.box.h / 2) * full.height });
  const detail = opts.detailAt ?? sharpestAt(rgba, full.width / rgba.width);
  if (detail) centres.push({ label: 'Most detail', x: detail.x, y: detail.y });
  if (!centres.length) centres.push({ label: 'Centre', x: full.width / 2, y: full.height / 2 });
  const stats0 = clipShares(full);
  const beforeCrops = centres.map((c) => cropRgb16(full, c.x - CROP / 2, c.y - CROP / 2, CROP));
  const t3 = Date.now();
  let stats1 = stats0;
  let afterCrops = beforeCrops;
  if (!blocked && !sameAsDefault(recipe)) {
    const edited = frameAndEditRgb16(full, 0, recipe, undefined); // in place: `full` is the "after" from here on
    stats1 = clipShares(edited);
    afterCrops = centres.map((c) => cropRgb16(edited, c.x - CROP / 2, c.y - CROP / 2, CROP));
  }
  const crops = centres.map((c, i) => {
    const file = `edit-crop-${i + 1}.jpg`;
    writeFileSync(join(opts.dir, file), encodeJpeg(pair(beforeCrops[i], afterCrops[i]), 92));
    return { label: c.label, file: `${opts.rel}/${file}` };
  });
  const t4 = Date.now();
  return {
    subject: found ? { confidence: found.confidence, method: found.method, coverage: r3(found.coverage), box: found.box } : null,
    maskImage, mask,
    auto: {
      name, verdict: result.verdict, blocked,
      clippedBefore: stats0.clipped, clippedAfter: stats1.clipped, crushedBefore: stats0.crushed, crushedAfter: stats1.crushed,
      lumaBefore: r3(stats0.meanLuma), lumaAfter: r3(stats1.meanLuma),
      steps: result.steps.map(stepText), reason: plain(result.reason), denoise: result.denoise,
    },
    frame: `${opts.rel}/edit-frame.jpg`, crops,
    ms: { subject: t1 - t0, auto: t2 - t1, render: t4 - t3 },
  };
}

/** Centre (full-size pixels) of the 32 px block of the analysis copy with the strongest Laplacian. */
function sharpestAt(rgba: Rgba, scale: number): { x: number; y: number } | null {
  const { width: w, height: h, data } = rgba, B = 32;
  let best = -1, at: { x: number; y: number } | null = null;
  const lum = (x: number, y: number) => { const i = (y * w + x) * 4; return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; };
  for (let by = B; by + B < h; by += B) for (let bx = B; bx + B < w; bx += B) {
    let s = 0;
    for (let y = by; y < by + B; y += 2) for (let x = bx; x < bx + B; x += 2) { const v = 4 * lum(x, y) - lum(x - 1, y) - lum(x + 1, y) - lum(x, y - 1) - lum(x, y + 1); s += v * v; }
    if (s > best) { best = s; at = { x: (bx + B / 2) * scale, y: (by + B / 2) * scale }; }
  }
  return at;
}

function sameAsDefault(recipe: PhotoEdit): boolean {
  return JSON.stringify(recipe) === JSON.stringify({ ...DEFAULT_EDIT });
}

/// <reference lib="webworker" />
/**
 * The V4 develop worker: it holds the working copies (linear light, long edge up to 2048 px) of the photos being
 * edited and renders recipes on them, and it does full-size exports. The screen never waits on it.
 *
 * Messages (each carries a job number, answered once):
 *   measure { pixels | blob }                      -> measured { measures, thumb, small }
 *   open    { id, pixels | blob }                  -> opened { width, height, full }
 *   render  { id, recipe, subject }                -> rendered { after, before?, look }
 *   export  { pixels | blob, recipe, subject, format, quality, longEdge } -> exported { blob }
 * `pixels` is a 16-bit RGB picture from the RAW adapter ({ width, height, data: Uint16Array }); `blob` is a file
 * the browser can decode. Both are display-encoded sRGB and are expanded to scene-like linear light first.
 */
import { SRGB_TO_LINEAR, srgb16ToLinear } from '../develop/colour';
import { overlayPlan, type DetailsStyle } from '../advice/overlay';
import { drawDetails } from '../advice/overlayDraw';
import { setJpegDensity } from './jpegDensity';
import FONT_400 from '@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-400-normal.woff2?url';
import FONT_700 from '@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-700-normal.woff2?url';
import { expandDisplay, render, toRgb16, toRgba8, type LinearImage } from '../develop/pipeline';
import { autoEdit } from '../develop/auto';
import { measure } from '../measure/measure';
import { encodeTiff16 } from './tiff';
import { ORIGINAL, type Box, type Recipe } from './types';

/** Words to draw on an export: the shoot's style, this photo's title and its details line. */
export interface ExportDetails { style: DetailsStyle; title: string; line: string }

declare const self: DedicatedWorkerGlobalScope;

export interface Pixels16 { width: number; height: number; data: Uint16Array }
export type Source = { pixels: Pixels16 } | { blob: Blob };

const WORKING_EDGE = 1600;
const MEASURE_EDGE = 512;
const LOOK_EDGE = 320;
const working = new Map<string, { image: LinearImage; draft: LinearImage }>();
const MAX_WORKING = 4;

/** Decodes to linear light, at most `longEdge` on the long side; `full` is the source's own size. */
async function decode(source: Source, longEdge: number | null): Promise<LinearImage & { full: { width: number; height: number } }> {
  if ('pixels' in source) {
    const { width, height, data } = source.pixels;
    const lut = srgb16ToLinear();
    const scale = longEdge ? Math.min(1, longEdge / Math.max(width, height)) : 1;
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const out = new Float32Array(w * h * 3);
    if (scale === 1) { for (let i = 0; i < out.length; i += 1) out[i] = lut[data[i]]; }
    else {
      // Area average in linear light.
      const step = 1 / scale;
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        const x0 = Math.floor(x * step), x1 = Math.min(width, Math.floor((x + 1) * step)), y0 = Math.floor(y * step), y1 = Math.min(height, Math.floor((y + 1) * step));
        let r = 0, g = 0, b = 0, c = 0;
        for (let yy = y0; yy < y1; yy += 1) for (let xx = x0; xx < x1; xx += 1) { const i = (yy * width + xx) * 3; r += lut[data[i]]; g += lut[data[i + 1]]; b += lut[data[i + 2]]; c += 1; }
        const o = (y * w + x) * 3; out[o] = r / c; out[o + 1] = g / c; out[o + 2] = b / c;
      }
    }
    return { ...expandDisplay({ width: w, height: h, data: out }), full: { width, height } };
  }
  const bitmap = await createImageBitmap(source.blob, { imageOrientation: 'from-image' });
  const scale = longEdge ? Math.min(1, longEdge / Math.max(bitmap.width, bitmap.height)) : 1;
  const w = Math.max(1, Math.round(bitmap.width * scale)), h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bitmap, 0, 0, w, h);
  const full = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  const rgba = g.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h * 3);
  for (let i = 0, j = 0; i < out.length; i += 3, j += 4) { out[i] = SRGB_TO_LINEAR[rgba[j]]; out[i + 1] = SRGB_TO_LINEAR[rgba[j + 1]]; out[i + 2] = SRGB_TO_LINEAR[rgba[j + 2]]; }
  return { ...expandDisplay({ width: w, height: h, data: out }), full };
}

async function small(source: Source, edge: number): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const image = await decode(source, edge);
  return { data: toRgba8(render(image, ORIGINAL, null)), width: image.width, height: image.height };
}

async function jpeg(rgba: Uint8ClampedArray, width: number, height: number, quality: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

let fontsLoaded: Promise<void> | null = null;
/** The brand typeface inside the worker, so words on exports match the app. Falls back to the system font. */
function loadFonts(): Promise<void> {
  fontsLoaded ??= (async () => {
    try {
      const set = (self as unknown as { fonts: FontFaceSet }).fonts;
      for (const [url, weight] of [[FONT_400, '400'], [FONT_700, '700']] as const) {
        const face = new FontFace('Plus Jakarta Sans', `url(${url})`, { weight });
        set.add(await face.load());
      }
    } catch { /* system font */ }
  })();
  return fontsLoaded;
}

/** Draws the photo with its details (frame or corner) at the output's own size, then encodes it. */
async function jpegWithDetails(rgba: Uint8ClampedArray, width: number, height: number, quality: number, details: ExportDetails): Promise<Blob> {
  await loadFonts();
  const plan = overlayPlan(width, height, details.style, { title: details.title, line: details.line });
  const photo = new OffscreenCanvas(width, height);
  photo.getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  const canvas = new OffscreenCanvas(width, height);
  drawDetails(canvas.getContext('2d')!, photo, { sx: 0, sy: 0, sw: width, sh: height }, plan);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
}

function shrinkRgba(src: { data: Uint8ClampedArray; width: number; height: number }, edge: number) {
  const scale = Math.min(1, edge / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale)), h = Math.max(1, Math.round(src.height * scale));
  const canvas = new OffscreenCanvas(src.width, src.height);
  canvas.getContext('2d')!.putImageData(new ImageData(src.data as Uint8ClampedArray<ArrayBuffer>, src.width, src.height), 0, 0);
  const out = new OffscreenCanvas(w, h);
  const g = out.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(canvas, 0, 0, w, h);
  return { data: g.getImageData(0, 0, w, h).data, width: w, height: h };
}

/** Half-size copy for quick drafts while a slider is being changed. */
function halve(image: LinearImage): LinearImage {
  const w = Math.max(1, image.width >> 1), h = Math.max(1, image.height >> 1);
  const out = new Float32Array(w * h * 3), d = image.data, W = image.width;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const a = ((2 * y) * W + 2 * x) * 3, b = a + W * 3, o = (y * w + x) * 3;
    for (let c = 0; c < 3; c += 1) out[o + c] = (d[a + c] + d[a + 3 + c] + d[b + c] + d[b + 3 + c]) / 4;
  }
  return { width: w, height: h, data: out };
}

type Job =
  | { type: 'measure'; job: number; source: Source; iso?: number }
  | { type: 'open'; job: number; id: string; source: Source }
  | { type: 'render'; job: number; id: string; recipe: Recipe; subject: Box | null; withBefore: boolean; draft?: boolean }
  | { type: 'export'; job: number; source: Source; recipe: Recipe; subject: Box | null; format: 'jpeg' | 'tiff16'; quality: number; longEdge: number | null; details?: ExportDetails | null; ppi?: number | null }
  | { type: 'forget'; job: number; id: string };

self.onmessage = async (event: MessageEvent<Job>) => {
  const job = event.data;
  try {
    if (job.type === 'measure') {
      const picture = await small(job.source, MEASURE_EDGE);
      const measures = measure(picture);
      const thumb = await jpeg(new Uint8ClampedArray(picture.data), picture.width, picture.height, 0.82);
      const subject = measures.subject.known ? measures.subject.value : null;
      const auto = autoEdit({ ...picture, subject, subjectTrusted: measures.subject.known && measures.subject.confidence !== 'low', noiseSigma: measures.noise.known ? measures.noise.value : null, iso: job.iso });
      self.postMessage({ type: 'measured', job: job.job, measures, thumb, auto });
    } else if (job.type === 'open') {
      const image = await decode(job.source, WORKING_EDGE);
      if (working.size >= MAX_WORKING) working.delete(working.keys().next().value!);
      working.set(job.id, { image, draft: halve(image) });
      self.postMessage({ type: 'opened', job: job.job, width: image.width, height: image.height, full: image.full });
    } else if (job.type === 'render') {
      const entry = working.get(job.id);
      if (!entry) throw new Error('not-open');
      const base = job.draft ? entry.draft : entry.image;
      const out = render(base, job.recipe, job.subject);
      const rgba = toRgba8(out);
      const after = await jpeg(rgba, out.width, out.height, job.draft ? 0.8 : 0.9);
      let before: Blob | null = null;
      if (job.withBefore && !job.draft) {
        const plain = render(entry.image, { ...ORIGINAL, crop: job.recipe.crop }, null);
        before = await jpeg(toRgba8(plain), plain.width, plain.height, 0.9);
      }
      const look = shrinkRgba({ data: rgba, width: out.width, height: out.height }, LOOK_EDGE);
      self.postMessage({ type: 'rendered', job: job.job, after, before, look, width: out.width, height: out.height });
    } else if (job.type === 'export') {
      const image = await decode(job.source, job.longEdge);
      const out = render(image, job.recipe, job.subject);
      const blob = job.format === 'tiff16'
        ? new Blob([encodeTiff16(out.width, out.height, toRgb16(out))], { type: 'image/tiff' })
        : job.details ? await jpegWithDetails(toRgba8(out), out.width, out.height, job.quality, job.details) : await jpeg(toRgba8(out), out.width, out.height, job.quality);
      const tagged = job.ppi && job.format === 'jpeg' ? new Blob([setJpegDensity(new Uint8Array(await blob.arrayBuffer()), job.ppi) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }) : blob;
      self.postMessage({ type: 'exported', job: job.job, blob: tagged, width: out.width, height: out.height });
    } else if (job.type === 'forget') {
      working.delete(job.id);
      self.postMessage({ type: 'forgotten', job: job.job });
    }
  } catch (error) {
    self.postMessage({ type: 'error', job: job.job, message: error instanceof Error ? error.message : 'failed' });
  }
};

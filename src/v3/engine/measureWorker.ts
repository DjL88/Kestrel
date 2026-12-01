/// <reference lib="webworker" />
/**
 * One measure worker of the pool: reads a photo's EXIF, takes its preview (a RAW's embedded JPEG, otherwise the picture
 * itself; for a RAW with none inside, a picture the engine developed from the sensor data), shrinks it to at most 512 px,
 * measures it with classical maths (no model) and returns the measures plus a JPEG tile thumbnail. One job at a time.
 * Asked for a screen preview instead (`ScreenJob`), it returns a RAW's embedded mid JPEG as it is, or the picture at
 * most 2,048 px.
 */
import { parseImageExif } from '../../core/exifParser';
import { validPosition } from '../../core/placeName';
import { extractMidJpegPreview, extractMidRawPreview, extractRawPreview, extractSmallRawPreview, extractThumbRawPreview, MID_PREVIEW_MAX_EDGE, shownJpegSize } from '../../core/nefPreview';
import { measureDetail, shrinkArea } from '../../core/cullDetail';
import { measureForCull, scoreCull } from '../../core/cullSignals';
import type { V3Exif, V3Measures } from '../contract';
import { parseRgb16, rgb16ToRgba, shrinkRgb16 } from '../../core/master16';
import { decodeSmall, type Rgba8 } from './decode';
import { cameraMarks, focusBoxFrom } from './helpers';
import type { MeasureJob, MeasureReply, ScreenJob, ScreenReply } from './protocol';

const MEASURE_EDGE = 512;
/** A screen preview made from the picture (not a camera's own copy) is encoded at this JPEG quality. */
const SCREEN_QUALITY = 0.92;
/**
 * A JPEG's EXIF (APP1, at most 64 KB) sits at the start of the file. Reading only this much spares the reader the rest of
 * a large file, and the 4 MB scan for edit history that V3 does not use. Nothing found in the head: the whole file.
 */
const JPEG_EXIF_HEAD_BYTES = 256 * 1024;

type ImageMeta = Awaited<ReturnType<typeof parseImageExif>>;

async function readMeta(file: Blob, name: string, kind: MeasureJob['kind']): Promise<ImageMeta> {
  if (kind === 'jpeg' && file.size > JPEG_EXIF_HEAD_BYTES) {
    const head = await parseImageExif(file.slice(0, JPEG_EXIF_HEAD_BYTES), name);
    if (head.camera || head.capturedAtMs !== undefined || head.capturedAtUtcMs !== undefined || head.iso) return head;
  }
  return parseImageExif(file, name);
}

async function readExif(file: Blob, name: string, kind: MeasureJob['kind']): Promise<V3Exif> {
  try {
    const meta = await readMeta(file, name, kind);
    const exif: V3Exif = {};
    if (meta.camera) exif.model = meta.camera;
    if (meta.lens) exif.lens = meta.lens;
    if (meta.iso) exif.iso = meta.iso;
    if (meta.exposureSeconds) exif.exposureTime = meta.exposureSeconds;
    if (meta.apertureF) exif.fNumber = meta.apertureF;
    if (meta.focalLengthMm) exif.focalLength = meta.focalLengthMm;
    const takenAt = meta.capturedAtUtcMs ?? meta.capturedAtMs;
    if (typeof takenAt === 'number' && Number.isFinite(takenAt)) exif.takenAt = takenAt;
    // The dates as the camera wrote them, for an export with camera details (never rebuilt from takenAt).
    if (meta.captureStamp) exif.capture = { ...meta.captureStamp };
    exif.focusBox = focusBoxFrom(meta.cameraFocus?.uprightArea);
    // The camera's own star rating or reject mark (XMP first, then TIFF Rating), when the file carries one. Read only.
    Object.assign(exif, cameraMarks(meta));
    // The GPS position, for the place name (worked out on this device; never written into a saved file).
    if (meta.gps && validPosition(meta.gps.latitude, meta.gps.longitude)) exif.gps = { latitude: meta.gps.latitude, longitude: meta.gps.longitude };
    return exif;
  } catch {
    return {};
  }
}

async function previewOf(job: MeasureJob): Promise<Blob | null> {
  if (job.picture) return job.picture;
  if (job.prefetched) return job.prefetched.preview;
  if (job.kind !== 'raw') return job.file;
  return (await extractThumbRawPreview(job.file).catch(() => null))
    ?? (await extractRawPreview(job.file).catch(() => null))
    ?? (await extractSmallRawPreview(job.file).catch(() => null));
}

/** The camera's mid-size copy (RAW: embedded 1,620 px JPEG; camera JPEG: its own copy at the end), or null. */
async function midPreviewOf(job: Pick<MeasureJob, 'file' | 'kind' | 'picture' | 'prefetched'>): Promise<Blob | null> {
  if (job.picture) return null;
  if (job.prefetched) return job.prefetched.mid;
  if (job.kind === 'raw') return extractMidRawPreview(job.file).catch(() => null);
  if (job.kind === 'jpeg') return extractMidJpegPreview(job.file).catch(() => null);
  return null;
}

/**
 * The screen preview: a RAW's embedded mid JPEG blob itself (never re-encoded; null when it has none, and the thumbnail
 * stays), a JPEG already within 2,048 px as it is, otherwise the picture decoded to at most 2,048 px at quality 0.92.
 */
async function screenPreview(job: ScreenJob): Promise<Blob | null> {
  if (job.kind === 'raw') return midPreviewOf(job);
  const source = job.picture ?? job.file;
  if (!job.picture && job.kind === 'jpeg') {
    const shown = await shownJpegSize(source).catch(() => null);
    if (shown && Math.max(shown.width, shown.height) <= MID_PREVIEW_MAX_EDGE) return source;
  }
  const { canvas } = await decodeSmall(source, MID_PREVIEW_MAX_EDGE);
  return canvas.convertToBlob({ type: 'image/jpeg', quality: SCREEN_QUALITY });
}

function onCanvas(pixels: Rgba8): { canvas: OffscreenCanvas; pixels: Rgba8 } {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('msgCouldNotDecode');
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  return { canvas, pixels };
}

/** A RAW developed from its sensor data (full size, 16-bit), shrunk to the measuring size; the full picture goes at once. */
function fromSensor(buffer: ArrayBuffer): { canvas: OffscreenCanvas; pixels: Rgba8 } {
  const small = shrinkRgb16(parseRgb16(buffer, true), MEASURE_EDGE);
  const data = rgb16ToRgba(small);
  const canvas = new OffscreenCanvas(small.width, small.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('msgCouldNotDecode');
  context.putImageData(new ImageData(data, small.width, small.height), 0, 0);
  return { canvas, pixels: { width: small.width, height: small.height, data } };
}

async function measure(job: MeasureJob): Promise<MeasureReply> {
  const exif = await readExif(job.file, job.name, job.kind);
  let decoded: { canvas: OffscreenCanvas; pixels: Rgba8 } | undefined;
  let detailPixels: Rgba8 | null = null;
  if (job.sensor) {
    try {
      decoded = fromSensor(job.sensor);
    } catch {
      return { type: 'failed', job: job.job, exif, problem: 'problemCouldNotDecode' };
    }
  } else {
    // The camera's 1,620 px copy when it has one: decoded once, shrunk here for the usual measures, and kept at its
    // own size for the burst-ranking detail. A camera JPEG is then never decoded at its full 45 MP for culling.
    const mid = await midPreviewOf(job);
    if (mid) {
      try {
        const big = (await decodeSmall(mid, MID_PREVIEW_MAX_EDGE)).pixels;
        decoded = onCanvas(shrinkArea(big, MEASURE_EDGE));
        detailPixels = big;
      } catch {
        decoded = undefined;
      }
    }
    if (!decoded) {
      const preview = await previewOf(job);
      if (!preview) return { type: 'failed', job: job.job, exif, problem: 'problemNoPreview' };
      try {
        decoded = await decodeSmall(preview, MEASURE_EDGE);
      } catch {
        return { type: 'failed', job: job.job, exif, problem: job.kind === 'heic' ? 'problemHeicNotSupported' : 'problemCouldNotDecode' };
      }
    }
  }
  const { canvas, pixels } = decoded;
  const cull = measureForCull(pixels.data, pixels.width, pixels.height, exif.focusBox ?? null);
  if (detailPixels) cull.subjectDetail = measureDetail(detailPixels.data, detailPixels.width, detailPixels.height, cull.focusWindow ?? null);
  // A RAW (its preview, or a develop of its sensor data) is scored for what the RAW can recover; a JPEG as it is.
  const { score, reasons } = scoreCull(cull, exif.iso, { raw: job.kind === 'raw' });
  // Keep every field the measurer gives (subjectTone included) so a later re-score has what it needs.
  const measures: V3Measures = { ...cull, score, reasons };
  const thumb = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  return { type: 'measured', job: job.job, exif, measures, thumb, width: pixels.width, height: pixels.height };
}

self.onmessage = async (event: MessageEvent<MeasureJob | ScreenJob>) => {
  const job = event.data;
  if (job.type === 'screen') {
    const preview = await screenPreview(job).catch(() => null);
    self.postMessage({ type: 'screen', job: job.job, preview } satisfies ScreenReply);
    return;
  }
  let reply: MeasureReply;
  try {
    reply = await measure(job);
  } catch {
    reply = { type: 'failed', job: job.job, exif: {}, problem: 'problemCouldNotRead' };
  }
  self.postMessage(reply);
};

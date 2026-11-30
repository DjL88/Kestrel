/// <reference lib="webworker" />
/**
 * One measure worker of the pool: reads a photo's EXIF, takes its preview (a RAW's embedded JPEG, otherwise the picture
 * itself; for a RAW with none inside, a picture the engine developed from the sensor data), shrinks it to at most 512 px,
 * measures it with classical maths (no model) and returns the measures plus a JPEG tile thumbnail. One job at a time.
 */
import { parseImageExif } from '../../core/exifParser';
import { extractRawPreview, extractSmallRawPreview, extractThumbRawPreview } from '../../core/nefPreview';
import { measureForCull, scoreCull } from '../../core/cullSignals';
import type { V3Exif, V3Measures } from '../contract';
import { parseRgb16, rgb16ToRgba, shrinkRgb16 } from '../../core/master16';
import { decodeSmall, type Rgba8 } from './decode';
import { cameraMarks, focusBoxFrom } from './helpers';
import type { MeasureJob, MeasureReply } from './protocol';

const MEASURE_EDGE = 512;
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
    exif.focusBox = focusBoxFrom(meta.cameraFocus?.uprightArea);
    // The camera's own star rating or reject mark (XMP first, then TIFF Rating), when the file carries one. Read only.
    Object.assign(exif, cameraMarks(meta));
    return exif;
  } catch {
    return {};
  }
}

async function previewOf(job: MeasureJob): Promise<Blob | null> {
  if (job.picture) return job.picture;
  if (job.kind !== 'raw') return job.file;
  return (await extractThumbRawPreview(job.file).catch(() => null))
    ?? (await extractRawPreview(job.file).catch(() => null))
    ?? (await extractSmallRawPreview(job.file).catch(() => null));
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
  let decoded;
  if (job.sensor) {
    try {
      decoded = fromSensor(job.sensor);
    } catch {
      return { type: 'failed', job: job.job, exif, problem: 'problemCouldNotDecode' };
    }
  } else {
    const preview = await previewOf(job);
    if (!preview) return { type: 'failed', job: job.job, exif, problem: 'problemNoPreview' };
    try {
      decoded = await decodeSmall(preview, MEASURE_EDGE);
    } catch {
      return { type: 'failed', job: job.job, exif, problem: job.kind === 'heic' ? 'problemHeicNotSupported' : 'problemCouldNotDecode' };
    }
  }
  const { canvas, pixels } = decoded;
  const cull = measureForCull(pixels.data, pixels.width, pixels.height, exif.focusBox ?? null);
  const { score, reasons } = scoreCull(cull, exif.iso);
  // Keep every field the measurer gives (subjectTone included) so a later re-score has what it needs.
  const measures: V3Measures = { ...cull, score, reasons };
  const thumb = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  return { type: 'measured', job: job.job, exif, measures, thumb, width: pixels.width, height: pixels.height };
}

self.onmessage = async (event: MessageEvent<MeasureJob>) => {
  const job = event.data;
  let reply: MeasureReply;
  try {
    reply = await measure(job);
  } catch {
    reply = { type: 'failed', job: job.job, exif: {}, problem: 'problemCouldNotRead' };
  }
  self.postMessage(reply);
};

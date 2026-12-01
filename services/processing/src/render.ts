/**
 * One processing request, start to finish, in memory: develop the RAW sensor data with InFlight's own pipeline
 * (develop.ts: native, or the same WebAssembly the web app runs), frame and edit it with the same 16-bit maths the V3
 * export uses (`frameAndEditRgb16`), size it, and encode it. Nothing is written to disk and nothing about the photo is
 * logged.
 */
import { encodeJpeg, jpegQualityPercent } from '../../../src/core/jpegEncode';
import { tagSrgbJpegBytes } from '../../../src/core/iccEmbed';
import { decodeProcessingRequest, type ProcessingRequestHeader, type ProcessingResultFacts } from '../../../src/core/processingWire';
import { encodeTiff16, frameAndEditRgb16, master16Blocker, rgb16ToRgba, type Rgb16Image } from '../../../src/core/master16';
import { downscaleRgb16 } from '../../../src/core/rgb16Output';
import { PROCESSING_PROTOCOL } from '../../../src/core/processingTarget';
import { fitLongEdge } from '../../../src/v3/engine/helpers';
import { ProcessingRefusal, type Developer } from './develop';

export { ProcessingRefusal, RawDecoder } from './develop';

export interface ProcessedFile { bytes: Uint8Array; contentType: string; facts: ProcessingResultFacts }

/** A one-request body (IFP1) split and checked. */
export function readRequest(body: Uint8Array): { header: ProcessingRequestHeader; original: Uint8Array } {
  try { return decodeProcessingRequest(body); } catch (error) {
    throw new ProcessingRefusal('BAD_REQUEST', error instanceof Error ? error.message : 'Not an InFlight processing request.', 400);
  }
}

export async function processOriginal(header: ProcessingRequestHeader, original: Uint8Array, developer: Developer): Promise<ProcessedFile> {
  const blocker = master16Blocker(header.recipe, header.framing);
  if (blocker) throw new ProcessingRefusal('EDIT_NOT_SUPPORTED', blocker);

  let picture: Rgb16Image | null = await developer.develop16(original);
  try {
    picture = frameAndEditRgb16(picture, 0, header.recipe, header.framing);
  } catch {
    throw new ProcessingRefusal('EDIT_FAILED', 'The edit could not be applied to this photo.');
  }
  const size = fitLongEdge(picture.width, picture.height, header.output.longEdge);
  if (size.width !== picture.width || size.height !== picture.height) picture = downscaleRgb16(picture, size.width, size.height);
  const { width, height } = picture;
  const facts: ProcessingResultFacts = { protocol: PROCESSING_PROTOCOL, format: header.output.format, width, height, fromSensor: true, keptCopy: false };
  if (header.output.format === 'tiff16') {
    return { bytes: new Uint8Array(await encodeTiff16(picture).arrayBuffer()), contentType: 'image/tiff', facts };
  }
  const rgba = rgb16ToRgba(picture);
  picture = null;
  // The app's own encoder (src/core/jpegEncode.ts), so a cloud save is byte for byte the file the device would save,
  // sRGB tag included (editWorker.ts tags it the same way).
  const bytes = tagSrgbJpegBytes(encodeJpeg({ data: rgba, width, height }, jpegQualityPercent(header.output.quality)));
  return { bytes, contentType: 'image/jpeg', facts };
}

/** Kept for callers of the one-request form. */
export async function processRequest(body: Uint8Array, developer: Developer): Promise<ProcessedFile> {
  const { header, original } = readRequest(body);
  return processOriginal(header, original, developer);
}

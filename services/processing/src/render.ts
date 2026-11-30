/**
 * One processing request, start to finish, in memory: develop the RAW sensor data with InFlight's own decoder
 * (crates/kestrel-raw, the same WebAssembly the web app runs), apply the recipe with the same 16-bit maths the V3 export
 * uses (`frameAndEditRgb16`), size it, and encode it. Nothing is written to disk and nothing about the photo is logged.
 */
import jpeg from 'jpeg-js';
import { decodeProcessingRequest, type ProcessingResultFacts } from '../../../src/core/processingWire';
import { encodeTiff16, frameAndEditRgb16, master16Blocker, parseRgb16, rgb16ToRgba, type Rgb16Image } from '../../../src/core/master16';
import { downscaleRgb16 } from '../../../src/core/rgb16Output';
import { PROCESSING_PROTOCOL } from '../../../src/core/processingTarget';
import { fitLongEdge } from '../../../src/v3/engine/helpers';
import { instantiateRawWasm, type RawWasm } from '../../../src/providers/wasiShim';

/** A refusal the person can understand; `status` is the HTTP status to answer with. */
export class ProcessingRefusal extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 422) { super(message); }
}

/** Above this, the decoder instance is dropped after a develop so its memory is given back (as in the web worker). */
const RECYCLE_ABOVE_BYTES = 256 * 1024 * 1024;

/** The RAW decoder, compiled once, with a fresh instance after a big frame or a trap. */
export class RawDecoder {
  private instance: RawWasm | null = null;
  constructor(private readonly module: WebAssembly.Module) {}

  async develop16(file: Uint8Array): Promise<Rgb16Image> {
    const raw = this.instance ??= await instantiateRawWasm(this.module);
    let bytes: Uint8Array;
    try {
      bytes = raw.develop16(file);
    } catch (error) {
      this.instance = null; // never reuse a module that may be in a broken state
      const said = error instanceof Error && /^This (RAW file|device)/.test(error.message) ? error.message.replace('This device ran out of room', 'The service ran out of room').replace(' InFlight keeps using the preview stored in the file.', '') : 'This RAW file could not be read.';
      throw new ProcessingRefusal('RAW_UNREADABLE', said);
    }
    if (raw.memoryBytes() > RECYCLE_ABOVE_BYTES) this.instance = null;
    return parseRgb16(bytes.buffer as ArrayBuffer, true);
  }
}

export interface ProcessedFile { bytes: Uint8Array; contentType: string; facts: ProcessingResultFacts }

export async function processRequest(body: Uint8Array, decoder: RawDecoder): Promise<ProcessedFile> {
  let request: ReturnType<typeof decodeProcessingRequest>;
  try { request = decodeProcessingRequest(body); } catch (error) {
    throw new ProcessingRefusal('BAD_REQUEST', error instanceof Error ? error.message : 'Not an InFlight processing request.', 400);
  }
  const { header, original } = request;
  const blocker = master16Blocker(header.recipe, undefined);
  if (blocker) throw new ProcessingRefusal('EDIT_NOT_SUPPORTED', blocker);

  let picture: Rgb16Image | null = await decoder.develop16(original);
  try {
    picture = frameAndEditRgb16(picture, 0, header.recipe, undefined);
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
  const encoded = jpeg.encode({ data: rgba, width, height }, Math.round(header.output.quality * 100));
  return { bytes: new Uint8Array(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength), contentType: 'image/jpeg', facts };
}

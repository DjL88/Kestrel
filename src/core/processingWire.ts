/**
 * The bytes of one processing request and the facts of its answer, shared by the app (`src/providers/processingRunner.ts`)
 * and the service (`services/processing/`), so the two can never drift apart. Pure.
 *
 * Request body:  "IFP1" | header length (u32, big-endian) | header (UTF-8 JSON) | the original file's bytes
 * Header:        { protocol, kind, recipe, output }   -- never a file name, a path, EXIF or any id of the person
 * Answer:        the new file's bytes; its facts in the `x-inflight-result` response header (JSON, see `ProcessingResultFacts`)
 */
import type { PhotoEdit } from './photoEdits';
import { PROCESSING_JOB_KINDS, PROCESSING_PROTOCOL, normaliseOutput, type ProcessingJobKind, type ProcessingOutput } from './processingTarget';

const MAGIC = [0x49, 0x46, 0x50, 0x31]; // "IFP1"
/** A recipe with masks is a few KB; this leaves room and stops a header from being used to exhaust memory. */
export const MAX_REQUEST_HEADER_BYTES = 256 * 1024;
export const RESULT_HEADER = 'x-inflight-result';

export interface ProcessingRequestHeader {
  protocol: number;
  kind: ProcessingJobKind;
  recipe: PhotoEdit;
  output: ProcessingOutput;
}

export function encodeProcessingRequest(header: Omit<ProcessingRequestHeader, 'protocol'>, original: Uint8Array): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify({ protocol: PROCESSING_PROTOCOL, kind: header.kind, recipe: header.recipe, output: header.output }));
  if (json.byteLength > MAX_REQUEST_HEADER_BYTES) throw new Error('The edit settings are too large to send.');
  const out = new Uint8Array(8 + json.byteLength + original.byteLength);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, json.byteLength, false);
  out.set(json, 8);
  out.set(original, 8 + json.byteLength);
  return out;
}

/**
 * Splits a request into its header and the original's bytes (a view, not a copy). Throws a plain message for anything
 * malformed. The recipe is only shape-checked here as a plain object; the service also runs `master16Blocker` on it.
 */
export function decodeProcessingRequest(body: Uint8Array): { header: ProcessingRequestHeader; original: Uint8Array } {
  if (body.byteLength < 8 || MAGIC.some((b, i) => body[i] !== b)) throw new Error('Not an InFlight processing request.');
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(4, false);
  if (length < 2 || length > MAX_REQUEST_HEADER_BYTES || 8 + length > body.byteLength) throw new Error('The request header is damaged.');
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(8, 8 + length))); } catch { throw new Error('The request header is damaged.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The request header is damaged.');
  const h = parsed as Record<string, unknown>;
  if (h.protocol !== PROCESSING_PROTOCOL) throw new Error('This app and the service speak different versions.');
  if (!PROCESSING_JOB_KINDS.includes(h.kind as ProcessingJobKind)) throw new Error('Unknown job kind.');
  if (!h.recipe || typeof h.recipe !== 'object' || Array.isArray(h.recipe)) throw new Error('The edit settings are missing.');
  const kind = h.kind as ProcessingJobKind;
  const original = body.subarray(8 + length);
  if (original.byteLength === 0) throw new Error('The photo is missing from the request.');
  return { header: { protocol: PROCESSING_PROTOCOL, kind, recipe: h.recipe as PhotoEdit, output: normaliseOutput(kind, h.output as Partial<ProcessingOutput>) }, original };
}

/** What the service states about the file it returned. */
export interface ProcessingResultFacts {
  protocol: number;
  format: ProcessingOutput['format'];
  width: number;
  height: number;
  /** Developed from the RAW sensor data (the service never uses an embedded preview). */
  fromSensor: boolean;
  /** The service's own statement that it kept no copy of the upload or the result. */
  keptCopy: boolean;
}

export function parseResultFacts(text: string | null): ProcessingResultFacts | null {
  if (!text || text.length > 1024) return null;
  let v: Record<string, unknown>;
  try { v = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
  if (!v || typeof v !== 'object' || v.protocol !== PROCESSING_PROTOCOL) return null;
  if (v.format !== 'jpeg' && v.format !== 'tiff16') return null;
  const size = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 65_535;
  if (!size(v.width) || !size(v.height) || typeof v.fromSensor !== 'boolean' || typeof v.keptCopy !== 'boolean') return null;
  return { protocol: PROCESSING_PROTOCOL, format: v.format, width: v.width as number, height: v.height as number, fromSensor: v.fromSensor, keptCopy: v.keptCopy };
}

/** Whether returned bytes really are the file type promised (JPEG SOI, or a little-endian TIFF). */
export function resultLooksLike(format: ProcessingOutput['format'], bytes: Uint8Array): boolean {
  if (format === 'jpeg') return bytes.byteLength > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return bytes.byteLength > 8 && bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00;
}

/**
 * The bytes of one processing request and the facts of its answer, shared by the app (`src/providers/processingRunner.ts`)
 * and the service (`services/processing/`), so the two can never drift apart. Pure.
 *
 * Request body:  "IFP1" | header length (u32, big-endian) | header (UTF-8 JSON) | the original file's bytes
 * Header:        { protocol, kind, recipe, output, framing? }   -- never a file name, a path, EXIF or any id of the person
 * Answer:        the new file's bytes; its facts in the `x-inflight-result` response header (JSON, see `ProcessingResultFacts`)
 *
 * Two steps, for originals larger than one request may be (Cloud Run: 32 MiB):
 *   1. POST /v1/uploads { bytes }            -> { id, url, method: 'PUT', expiresAt }   (a signed, short-lived address)
 *   2. PUT  <url>  the original's bytes      -> 201
 *   3. POST /v1/jobs  (JSON: the header + { upload: id })  -> { facts, result: { url, bytes, contentType, expiresAt } }
 *   4. GET  <result url>                     -> the new file; the service deletes the upload and the result as it answers
 * The signed addresses carry their own expiry and signature (as a storage bucket's signed URLs do), never the token.
 */
import type { PhotoEdit } from './photoEdits';
import type { PhotoFraming } from './photoFraming';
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
  /** The base frame (Edit's Frame tab); absent = the whole picture. */
  framing?: PhotoFraming;
}

const headerJson = (header: Omit<ProcessingRequestHeader, 'protocol'>, extra: Record<string, unknown> = {}) => JSON.stringify({
  protocol: PROCESSING_PROTOCOL, kind: header.kind, recipe: header.recipe, output: header.output, ...(header.framing ? { framing: header.framing } : {}), ...extra,
});

export function encodeProcessingRequest(header: Omit<ProcessingRequestHeader, 'protocol'>, original: Uint8Array): Uint8Array {
  const json = new TextEncoder().encode(headerJson(header));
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
  const header = checkHeader(parsed as Record<string, unknown>);
  const original = body.subarray(8 + length);
  if (original.byteLength === 0) throw new Error('The photo is missing from the request.');
  return { header, original };
}

function checkHeader(h: Record<string, unknown>): ProcessingRequestHeader {
  if (h.protocol !== PROCESSING_PROTOCOL) throw new Error('This app and the service speak different versions.');
  if (!PROCESSING_JOB_KINDS.includes(h.kind as ProcessingJobKind)) throw new Error('Unknown job kind.');
  if (!h.recipe || typeof h.recipe !== 'object' || Array.isArray(h.recipe)) throw new Error('The edit settings are missing.');
  if (h.framing !== undefined && (!h.framing || typeof h.framing !== 'object' || Array.isArray(h.framing))) throw new Error('The frame is damaged.');
  const kind = h.kind as ProcessingJobKind;
  return {
    protocol: PROCESSING_PROTOCOL, kind, recipe: h.recipe as PhotoEdit, output: normaliseOutput(kind, h.output as Partial<ProcessingOutput>),
    ...(h.framing ? { framing: h.framing as PhotoFraming } : {}),
  };
}

/** An upload id: what the service hands out, and the only thing a job names. */
export const UPLOAD_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** Step 3 of the two-step path: the job, naming an upload instead of carrying the original. */
export function encodeUploadedJob(header: Omit<ProcessingRequestHeader, 'protocol'>, upload: string): string {
  if (!UPLOAD_ID.test(upload)) throw new Error('The upload could not be named.');
  const json = headerJson(header, { upload });
  if (json.length > MAX_REQUEST_HEADER_BYTES) throw new Error('The edit settings are too large to send.');
  return json;
}

export function decodeUploadedJob(text: string): { header: ProcessingRequestHeader; upload: string } {
  if (text.length > MAX_REQUEST_HEADER_BYTES) throw new Error('The request header is damaged.');
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new Error('The request header is damaged.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The request header is damaged.');
  const h = parsed as Record<string, unknown>;
  if (typeof h.upload !== 'string' || !UPLOAD_ID.test(h.upload)) throw new Error('The upload is not named.');
  return { header: checkHeader(h), upload: h.upload };
}

/** Step 1's answer, and step 3's result address. */
export interface SignedAddress { url: string; method: 'PUT' | 'GET'; expiresAt: number }
export interface UploadTicket extends SignedAddress { id: string; method: 'PUT' }
export interface UploadedJobAnswer { facts: ProcessingResultFacts; result: SignedAddress & { method: 'GET'; bytes: number; contentType: string } }

const signedUrl = (v: unknown): v is string => typeof v === 'string' && v.length <= 4096 && /^https?:\/\//.test(v);

export function parseUploadTicket(value: unknown): UploadTicket | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || !UPLOAD_ID.test(v.id) || v.method !== 'PUT' || !signedUrl(v.url) || typeof v.expiresAt !== 'number') return null;
  return { id: v.id, url: v.url, method: 'PUT', expiresAt: v.expiresAt };
}

export function parseUploadedJobAnswer(value: unknown): UploadedJobAnswer | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const facts = parseResultFacts(typeof v.facts === 'object' ? JSON.stringify(v.facts) : null);
  const r = v.result as Record<string, unknown> | undefined;
  if (!facts || !r || typeof r !== 'object' || r.method !== 'GET' || !signedUrl(r.url) || typeof r.expiresAt !== 'number') return null;
  if (typeof r.bytes !== 'number' || !Number.isSafeInteger(r.bytes) || r.bytes <= 0) return null;
  if (r.contentType !== 'image/tiff' && r.contentType !== 'image/jpeg') return null;
  return { facts, result: { url: r.url, method: 'GET', expiresAt: r.expiresAt, bytes: r.bytes, contentType: r.contentType } };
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

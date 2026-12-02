/**
 * The InFlight processing service: a small HTTP endpoint that keeps nothing longer than a job needs.
 *
 *   GET  /v1/about          what it can do (no photo, no person): kinds, limits, concurrency, speed
 *   GET  /healthz           "ok"
 *   POST /v1/process        one original + recipe in (src/core/processingWire.ts), one new file out   (small originals)
 *   POST /v1/uploads        { bytes } -> a signed, short-lived PUT address for one original           (two steps, large)
 *   PUT  /v1/blobs/<key>    the original, to that signed address
 *   POST /v1/jobs           the recipe naming the upload -> facts + a signed GET address for the result
 *   GET  /v1/blobs/<key>    the result, once; the service forgets it as it answers
 *   POST /v1/stages/develop-half  a RAW (or { upload }) -> its half-size 16-bit develop, for edit previews (stages.ts)
 *   GET/POST /v1/analyse    the subject models on a small preview, results only (analyseRoute.ts)
 *
 * Rules it keeps: photos are held in memory only, never written to disk, never logged (not the bytes, the size, the
 * recipe or any error text about the photo); an upload is dropped as soon as its job starts, a result as soon as it is
 * fetched, and both when they expire; a token, when configured, is checked before a single byte of a photo is read
 * (signed addresses carry their own signature instead); as many photos run at once as the pool allows (pool.ts), and
 * more than a few waiting are told the service is busy.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttp2Server } from 'node:http2';
import { timingSafeEqual, createHash } from 'node:crypto';
import { PROCESSING_JOB_KINDS, PROCESSING_PROTOCOL, type ProcessingServiceAbout } from '../../../src/core/processingTarget';
import { decodeUploadedJob, MAX_REQUEST_HEADER_BYTES, RESULT_HEADER, type ProcessingRequestHeader, type UploadedJobAnswer, type UploadTicket } from '../../../src/core/processingWire';
import { ProcessingRefusal, WasmDeveloper, type Developer, type HalfPicture } from './develop';
import { STAGE_HEADER, halfAnswerHeaders } from './stages';
import { processOriginal, readRequest, type ProcessedFile } from './render';
import { AddressSigner, MemoryBlobStore, newId, RESULT_TTL_MS, UPLOAD_TTL_MS } from './uploads';
import { resultObject, TooLargeUpload, uploadObject, type BucketStore } from './bucketStore';
import type { Analyser } from './analyse';
import { handleAnalyse } from './analyseRoute';
import { isRefusal, type Admission, type Refusal, type TicketGate } from './runTickets';
import type { CreditStage } from '../../../src/core/credits';
import { RUN_TICKET_HEADER } from '../../../src/core/runTicket';

export const KEPT_COPY_HEADER = 'x-inflight-kept-copy';
/** Cloud Run's HTTP/1 request limit, less room for headers: the default largest one-request original. */
export const CLOUD_RUN_DIRECT_BYTES = 32 * 1024 * 1024 - 64 * 1024;

/** Whatever processes one photo: the worker pool in production, one in-process developer in tests. */
export interface Processor {
  readonly concurrency: number;
  readonly developer: 'native' | 'wasm';
  readonly msPerMegapixel: number | null;
  /** Measured milliseconds per sensor megapixel of the half-size develop (edit previews), when known. */
  readonly halfMsPerMegapixel?: number | null;
  run(header: ProcessingRequestHeader, original: Uint8Array): Promise<ProcessedFile>;
  /** The half-size develop for edit previews (hybrid pipeline), when this service offers it. */
  developHalf?(original: Uint8Array): Promise<HalfPicture>;
}

/** One developer in this thread, one photo at a time (tests, and the smallest machines). */
export function inProcessProcessor(developer: Developer): Processor {
  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T>(work: () => Promise<T>): Promise<T> => {
    const turn = chain.then(work);
    chain = turn.catch(() => undefined);
    return turn;
  };
  return {
    concurrency: 1, developer: developer.kind, msPerMegapixel: null,
    run: (header, original) => queue(() => processOriginal(header, original, developer)),
    ...(developer instanceof WasmDeveloper ? { developHalf: (original: Uint8Array) => queue(() => developer.develop16Half(original)) } : {}),
  };
}

export interface ProcessingServerOptions {
  /** How photos are processed. Default: the RAW WebAssembly in this thread (`wasm` must then be given). */
  processor?: Processor;
  /** The compiled RAW decoder (src/assets/wasm/kestrel_raw.wasm), for the default processor. */
  wasm?: WebAssembly.Module;
  /** When set, every POST needs `authorization: Bearer <token>`. From the environment, never from code. */
  token?: string | null;
  /** The largest original accepted, in bytes. */
  maxInputBytes: number;
  /** The largest original taken in one POST; larger ones use the two-step upload. Default: all of `maxInputBytes`. */
  directMaxBytes?: number;
  /** Web origins allowed to call from a browser (CORS). Empty: none. */
  allowedOrigins?: readonly string[];
  /** Photos allowed to wait beyond those being processed; more are told the service is busy. Default: 2 per worker. */
  maxWaiting?: number;
  /** Memory for uploads and results waiting to be fetched. Default: 3 originals' worth per worker. */
  blobBudgetBytes?: number;
  /** The address the app reaches this service at, for signed addresses. Default: from the request's Host (local runs). */
  publicUrl?: string | null;
  /**
   * A private Cloud Storage bucket for two-step uploads (bucketStore.ts). With it, originals and results travel by the
   * bucket's own signed URLs, never through this service's request bodies (Cloud Run: 32 MiB), and any instance can run
   * a job. Without it: in this process's memory (uploads.ts), for a service on one computer.
   */
  bucket?: BucketStore | null;
  /** With a bucket: how long after a job answers its result is deleted (default: the download address's life plus a minute). */
  bucketResultMs?: number;
  /**
   * Cloud-run tickets from the control plane (runTickets.ts): accepted in place of the shared token, counted per photo
   * and reported as usage. Absent: only the token.
   */
  tickets?: TicketGate | null;
  /** The subject models for GET/POST /v1/analyse (analyse.ts). Absent: the service does not analyse. */
  analyser?: Analyser | null;
  /**
   * How many instances the platform may run of this service (Cloud Run's max instances), reported in GET /v1/about so
   * the app may send `concurrency` x `instances` photos at once. Only meaningful with a bucket (any instance can then
   * run any job); without one it is reported as 1.
   */
  instances?: number;
  now?: () => number;
}

function digest(value: string) { return createHash('sha256').update(value).digest(); }

function sendJson(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), ...extra });
  res.end(text);
}

/** Never read the rest of an upload that was refused: close once the answer has gone. */
function dropAfter(req: IncomingMessage, res: ServerResponse) { res.on('finish', () => req.destroy()); }

const refuse = (res: ServerResponse, status: number, code: string, message: string, extra: Record<string, string> = {}) =>
  sendJson(res, status, { error: { code, message } }, extra);

/** Reads at most `limit` bytes; resolves null when the body is larger. */
function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array | null> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let total = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      total += chunk.byteLength;
      if (total > limit) { over = true; parts.length = 0; resolve(null); return; }
      parts.push(chunk);
    });
    req.on('end', () => {
      if (over) return;
      // One contiguous buffer of exactly the body, so it can be handed to a worker without a copy.
      const out = new Uint8Array(new ArrayBuffer(total));
      let at = 0;
      for (const part of parts) { out.set(part, at); at += part.byteLength; }
      resolve(out);
    });
    req.on('error', reject);
  });
}

export function createProcessingHandler(options: ProcessingServerOptions) {
  const processor = options.processor ?? (options.wasm ? inProcessProcessor(new WasmDeveloper(options.wasm)) : null);
  if (!processor) throw new Error('The processing service needs a processor or the RAW WebAssembly.');
  const now = options.now ?? Date.now;
  const expected = options.token ? digest(options.token) : null;
  const origins = new Set(options.allowedOrigins ?? []);
  const directMax = Math.min(options.maxInputBytes, options.directMaxBytes ?? options.maxInputBytes);
  const maxActive = processor.concurrency + (options.maxWaiting ?? processor.concurrency * 2);
  const store = new MemoryBlobStore(options.blobBudgetBytes ?? options.maxInputBytes * 3 * processor.concurrency, now);
  const signer = new AddressSigner();
  // Several instances help a two-step upload only when its job can run on any of them, which needs the bucket. A single
  // POST (an analyse preview, a small original) reaches any instance either way.
  const instances = options.bucket ? Math.max(1, Math.min(100, Math.floor(options.instances ?? 1))) : 1;
  const about = (): ProcessingServiceAbout => ({
    service: 'inflight-processing', protocol: PROCESSING_PROTOCOL, kinds: [...PROCESSING_JOB_KINDS], maxInputBytes: options.maxInputBytes, keepsCopies: false,
    concurrency: processor.concurrency, directMaxBytes: directMax, uploads: true,
    msPerMegapixel: processor.msPerMegapixel === null ? null : Math.round(processor.msPerMegapixel),
    ...(processor.halfMsPerMegapixel ? { stageMsPerMegapixel: { 'develop-half': Math.round(processor.halfMsPerMegapixel) } } : {}),
    stages: [...(processor.developHalf ? ['develop-half' as const] : []), ...(options.analyser ? ['analyse' as const] : [])],
    ...(options.analyser ? { models: options.analyser.presentModels() } : {}),
    ...(instances > 1 ? { instances } : {}),
    ...(options.tickets ? { tickets: true } : {}),
  });
  let active = 0;
  const resultTypes = new Map<string, string>();
  const bucket = options.bucket ?? null;
  /** The original of a two-step upload, taken from wherever it waits; it is gone from there whatever happens next. */
  const takeUpload = async (upload: string): Promise<Uint8Array | null> => {
    if (!/^[\w-]{8,64}$/.test(upload)) return null;
    if (!bucket) {
      const bytes = store.take(`u_${upload}`);
      store.remove(`u_${upload}`);
      return bytes;
    }
    try {
      return await bucket.read(uploadObject(upload), options.maxInputBytes);
    } catch (error) {
      if (error instanceof TooLargeUpload) throw new ProcessingRefusal('TOO_LARGE', 'The file is larger than this service accepts.', 413);
      throw new ProcessingRefusal('STORAGE', 'The service could not fetch the photo. Try again later.', 503);
    } finally {
      await bucket.delete(uploadObject(upload)).catch(() => undefined);
    }
  };
  const refusal = (res: ServerResponse, error: unknown) => {
    if (error instanceof ProcessingRefusal) refuse(res, error.status, error.code, error.message, { [KEPT_COPY_HEADER]: 'false' });
    else refuse(res, 500, 'FAILED', 'The service could not process this photo.', { [KEPT_COPY_HEADER]: 'false' });
  };
  const sweeper = setInterval(() => {
    store.sweep(now());
    for (const key of resultTypes.keys()) if (!store.limitOf(key)) resultTypes.delete(key);
  }, 30_000);
  sweeper.unref?.();

  const authorised = (req: IncomingMessage) => {
    if (!expected) return true;
    const header = req.headers.authorization ?? '';
    const match = /^Bearer (.+)$/.exec(header);
    return match ? timingSafeEqual(digest(match[1]), expected) : false;
  };
  /** The shared token, or else a cloud-run ticket for one of `stages`. */
  const admitted = async (req: IncomingMessage, stages: readonly CreditStage[]): Promise<Admission | Refusal> => {
    if (req.headers.authorization || !options.tickets || typeof req.headers[RUN_TICKET_HEADER] !== 'string') {
      return authorised(req) ? { kind: 'token' } : { status: 401, code: 'UNAUTHORISED', message: 'This app is not allowed to use this service.' };
    }
    return options.tickets.admit(req, stages);
  };
  const baseOf = (req: IncomingMessage) => (options.publicUrl ?? `http://${req.headers.host ?? '127.0.0.1'}`).replace(/\/+$/, '');

  /** Runs one photo through the pool, answering a refusal in plain words. Returns the file, or null once refused. */
  const runOne = async (res: ServerResponse, header: ProcessingRequestHeader, original: Uint8Array): Promise<ProcessedFile | null> => {
    try { return await processor.run(header, original); } catch (error) {
      if (error instanceof ProcessingRefusal) refuse(res, error.status, error.code, error.message, { [KEPT_COPY_HEADER]: 'false' });
      else refuse(res, 500, 'FAILED', 'The service could not process this photo.', { [KEPT_COPY_HEADER]: 'false' });
      return null;
    }
  };

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const base: Record<string, string> = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    const origin = req.headers.origin;
    if (origin && origins.has(origin)) {
      Object.assign(base, {
        'access-control-allow-origin': origin, vary: 'origin',
        'access-control-expose-headers': `${RESULT_HEADER}, ${KEPT_COPY_HEADER}, ${STAGE_HEADER}`,
      });
    }
    for (const [key, value] of Object.entries(base)) res.setHeader(key, value);
    const url = new URL(req.url ?? '/', 'http://service.invalid');
    const path = url.pathname;
    const close = { connection: 'close' };

    if (req.method === 'OPTIONS') {
      if (!origin || !origins.has(origin)) { res.writeHead(403); res.end(); return; }
      res.writeHead(204, {
        'access-control-allow-methods': 'GET, POST, PUT', 'access-control-allow-headers': `authorization, content-type, ${RUN_TICKET_HEADER}`, 'access-control-max-age': '600',
      });
      res.end();
      return;
    }
    if (req.method === 'GET' && path === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
    if (req.method === 'GET' && path === '/v1/about') { sendJson(res, 200, about()); return; }

    // ------------------------------------------------ signed addresses: the original in, the result out
    if (path.startsWith('/v1/blobs/')) {
      const key = signer.check(req.method ?? '', path, url.searchParams, now());
      if (!key) { refuse(res, 403, 'ADDRESS', 'This address is not valid or has expired.', close); dropAfter(req, res); return; }
      if (req.method === 'PUT' && key.startsWith('u_')) {
        const limit = store.limitOf(key);
        const declared = Number(req.headers['content-length']);
        if (!limit || (Number.isFinite(declared) && !store.accepts(key, declared))) { refuse(res, 409, 'UPLOAD', 'This upload is not expected.', close); dropAfter(req, res); return; }
        let body: Uint8Array | null;
        try { body = await readBody(req, limit); } catch { if (!res.headersSent) refuse(res, 400, 'UPLOAD', 'The upload did not arrive in full.', close); return; }
        if (!body || !body.byteLength || !store.put(key, body)) { store.remove(key); refuse(res, 413, 'TOO_LARGE', 'The upload is larger than was asked for.', close); return; }
        res.writeHead(201, { 'content-length': 0 });
        res.end();
        return;
      }
      if (req.method === 'GET' && key.startsWith('r_')) {
        const bytes = store.take(key);
        const type = resultTypes.get(key) ?? 'application/octet-stream';
        store.remove(key);
        resultTypes.delete(key);
        if (!bytes) { refuse(res, 410, 'GONE', 'This result has already been fetched or has expired.', { [KEPT_COPY_HEADER]: 'false' }); return; }
        res.writeHead(200, { 'content-type': type, 'content-length': bytes.byteLength, [KEPT_COPY_HEADER]: 'false' });
        res.end(bytes);
        return;
      }
      refuse(res, 405, 'METHOD', 'Not with this address.');
      return;
    }

    if (path === '/v1/analyse') {
      if (!options.analyser) { refuse(res, 404, 'NOT_FOUND', 'This service does not analyse photos.'); return; }
      await handleAnalyse(req, res, { analyser: options.analyser, authorised, readBody, admitted, tickets: options.tickets ?? null });
      return;
    }

    const route = path === '/v1/process' ? 'process' : path === '/v1/uploads' ? 'uploads' : path === '/v1/jobs' ? 'jobs'
      : path === '/v1/stages/develop-half' ? 'develop-half' : null;
    if (!route) { refuse(res, 404, 'NOT_FOUND', 'Nothing here.'); return; }
    if (req.method !== 'POST') { refuse(res, 405, 'METHOD', 'Use POST.', { allow: 'POST' }); return; }
    // Saves take a save or TIFF ticket (checked against the job's own output below), edit previews a preview ticket.
    const admission = await admitted(req, route === 'develop-half' ? ['preview'] : route === 'uploads' ? ['preview', 'save', 'tiff16'] : ['save', 'tiff16']);
    if (isRefusal(admission)) { refuse(res, admission.status, admission.code, admission.message, close); dropAfter(req, res); return; }
    /** One photo of this request against its ticket (a token pays nothing): false once the ticket is used up. */
    const photo = newId();
    const pays = (stage: CreditStage): Refusal | null => {
      if (admission.kind !== 'ticket') return null;
      if (admission.ticket.stage !== stage) return { status: 403, code: 'TICKET_STAGE', message: 'This cloud-run ticket is for other work.' };
      return options.tickets!.claim(admission, photo) ? null : { status: 402, code: 'TICKET_USED', message: 'This cloud-run ticket is used up. Ask for a new one.' };
    };
    const stageOf = (header: ProcessingRequestHeader): CreditStage => (header.kind === 'develop' || header.output.format === 'tiff16' ? 'tiff16' : 'save');

    if (route === 'uploads') {
      const body = await readBody(req, 1024).catch(() => null);
      let bytes = NaN;
      try { bytes = Number((JSON.parse(new TextDecoder().decode(body ?? new Uint8Array())) as { bytes?: unknown }).bytes); } catch { /* below */ }
      if (!Number.isSafeInteger(bytes) || bytes <= 0) { refuse(res, 400, 'BAD_REQUEST', 'Say how large the original is.'); return; }
      if (bytes > options.maxInputBytes) { refuse(res, 413, 'TOO_LARGE', 'The file is larger than this service accepts.'); return; }
      const id = newId();
      const expiresAt = now() + UPLOAD_TTL_MS;
      let ticket: UploadTicket;
      if (bucket) {
        // The bucket's own signed address: the RAW goes there, not through this service.
        let url: string;
        try { url = await bucket.signPut(uploadObject(id), expiresAt); } catch { refuse(res, 503, 'STORAGE', 'The service could not prepare the upload. Try again later.', { 'retry-after': '30' }); return; }
        ticket = { id, url, method: 'PUT', expiresAt };
      } else {
        if (!store.reserve(`u_${id}`, bytes, expiresAt)) { refuse(res, 503, 'BUSY', 'The service is busy. Try again later.', { 'retry-after': '30' }); return; }
        ticket = { id, ...signer.address(baseOf(req), 'PUT', `u_${id}`, expiresAt), method: 'PUT' };
      }
      sendJson(res, 201, ticket);
      return;
    }

    if (active >= maxActive) { refuse(res, 503, 'BUSY', 'The service is busy. Try again later.', { ...close, 'retry-after': '30' }); dropAfter(req, res); return; }
    active += 1;
    try {
      if (route === 'develop-half') {
        if (!processor.developHalf) { refuse(res, 404, 'NOT_OFFERED', 'This service does not make edit previews.', { ...close, [KEPT_COPY_HEADER]: 'false' }); dropAfter(req, res); return; }
        // The RAW in the body (small enough for one request), or the name of a two-step upload as JSON.
        let original: Uint8Array | null;
        if ((req.headers['content-type'] ?? '').startsWith('application/json')) {
          const text = await readBody(req, 1024).catch(() => null);
          let upload = '';
          try { upload = String((JSON.parse(new TextDecoder().decode(text ?? new Uint8Array())) as { upload?: unknown }).upload ?? ''); } catch { /* below */ }
          try { original = await takeUpload(upload); } catch (error) { refusal(res, error); return; }
          if (!original) { refuse(res, 404, 'NO_UPLOAD', 'The upload was not found. It may have expired.', { [KEPT_COPY_HEADER]: 'false' }); return; }
        } else {
          const declared = Number(req.headers['content-length']);
          if (Number.isFinite(declared) && declared > directMax) { refuse(res, 413, 'TOO_LARGE', 'Send this file with a two-step upload.', close); dropAfter(req, res); return; }
          try { original = await readBody(req, directMax); } catch { if (!res.headersSent) refuse(res, 400, 'UPLOAD', 'The upload did not arrive in full.', close); return; }
          if (!original || !original.byteLength) { refuse(res, 413, 'TOO_LARGE', 'Send this file with a two-step upload.', { ...close, [KEPT_COPY_HEADER]: 'false' }); return; }
        }
        const unpaid = pays('preview');
        if (unpaid) { refuse(res, unpaid.status, unpaid.code, unpaid.message, { [KEPT_COPY_HEADER]: 'false' }); return; }
        const finish = options.tickets?.begin(admission, photo) ?? (() => undefined);
        let half: HalfPicture;
        try { half = await processor.developHalf(original); finish(true); } catch (error) {
          finish(false);
          if (error instanceof ProcessingRefusal) refuse(res, error.status, error.code, error.message, { [KEPT_COPY_HEADER]: 'false' });
          else refuse(res, 500, 'FAILED', 'The service could not process this photo.', { [KEPT_COPY_HEADER]: 'false' });
          return;
        }
        original = null;
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': half.picture.byteLength, ...halfAnswerHeaders(half), [KEPT_COPY_HEADER]: 'false' });
        res.end(half.picture);
        return;
      }
      if (route === 'jobs') {
        const text = await readBody(req, MAX_REQUEST_HEADER_BYTES + 1024);
        let job: ReturnType<typeof decodeUploadedJob>;
        try { job = decodeUploadedJob(new TextDecoder().decode(text ?? new Uint8Array())); } catch (error) {
          refuse(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : 'Not an InFlight job.'); return;
        }
        const unpaidJob = pays(stageOf(job.header));
        if (unpaidJob) { refuse(res, unpaidJob.status, unpaidJob.code, unpaidJob.message, { [KEPT_COPY_HEADER]: 'false' }); return; }
        let original: Uint8Array | null;
        try { original = await takeUpload(job.upload); } catch (error) { options.tickets?.unclaim(admission, photo); refusal(res, error); return; }
        if (!original) { options.tickets?.unclaim(admission, photo); refuse(res, 404, 'NO_UPLOAD', 'The upload was not found. It may have expired.', { [KEPT_COPY_HEADER]: 'false' }); return; }
        const finishJob = options.tickets?.begin(admission, photo) ?? (() => undefined);
        const done = await runOne(res, job.header, original);
        finishJob(!!done);
        if (!done) return;
        const id = newId();
        const expiresAt = now() + RESULT_TTL_MS;
        if (bucket) {
          let url: string;
          try {
            await bucket.write(resultObject(id), done.bytes, done.contentType);
            url = await bucket.signGet(resultObject(id), expiresAt);
          } catch {
            await bucket.delete(resultObject(id)).catch(() => undefined);
            refuse(res, 503, 'STORAGE', 'The service could not store the result. Try again later.', { 'retry-after': '30', [KEPT_COPY_HEADER]: 'false' });
            return;
          }
          const answer: UploadedJobAnswer = { facts: done.facts, result: { url, method: 'GET', expiresAt, bytes: done.bytes.byteLength, contentType: done.contentType } };
          // The service deletes the result once its download address has expired. A timer is best effort (Cloud Run may
          // pause or stop an idle instance first), so the bucket's one-day lifecycle rule is the backstop, and the answer
          // never claims the result is gone.
          setTimeout(() => { void bucket.delete(resultObject(id)).catch(() => undefined); }, options.bucketResultMs ?? RESULT_TTL_MS + 60_000).unref();
          sendJson(res, 200, answer, { [KEPT_COPY_HEADER]: 'until-expiry' });
          return;
        }
        if (!store.reserve(`r_${id}`, done.bytes.byteLength, expiresAt) || !store.put(`r_${id}`, done.bytes)) {
          store.remove(`r_${id}`);
          refuse(res, 503, 'BUSY', 'The service is busy. Try again later.', { 'retry-after': '30', [KEPT_COPY_HEADER]: 'false' });
          return;
        }
        resultTypes.set(`r_${id}`, done.contentType);
        const answer: UploadedJobAnswer = {
          facts: done.facts,
          result: { ...signer.address(baseOf(req), 'GET', `r_${id}`, expiresAt), method: 'GET', bytes: done.bytes.byteLength, contentType: done.contentType },
        };
        // Not "false" yet: the result is held until it is fetched (or expires). The GET answer says "false".
        sendJson(res, 200, answer, { [KEPT_COPY_HEADER]: 'until-fetched' });
        return;
      }

      const limit = directMax + MAX_REQUEST_HEADER_BYTES + 8;
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > limit) {
        refuse(res, 413, 'TOO_LARGE', directMax < options.maxInputBytes ? 'Send this file with a two-step upload.' : 'The file is larger than this service accepts.', close);
        dropAfter(req, res);
        return;
      }
      let body: Uint8Array | null;
      try { body = await readBody(req, limit); } catch { if (!res.headersSent) refuse(res, 400, 'UPLOAD', 'The upload did not arrive in full.', close); return; }
      if (!body) { refuse(res, 413, 'TOO_LARGE', 'The file is larger than this service accepts.', { ...close, [KEPT_COPY_HEADER]: 'false' }); return; }
      let request: ReturnType<typeof readRequest>;
      try { request = readRequest(body); } catch (error) {
        const refusal = error as ProcessingRefusal;
        refuse(res, refusal.status ?? 400, refusal.code ?? 'BAD_REQUEST', refusal.message, { [KEPT_COPY_HEADER]: 'false' });
        return;
      }
      if (request.original.byteLength > directMax) {
        refuse(res, 413, 'TOO_LARGE', 'Send this file with a two-step upload.', { [KEPT_COPY_HEADER]: 'false' });
        return;
      }
      const unpaidDirect = pays(stageOf(request.header));
      if (unpaidDirect) { refuse(res, unpaidDirect.status, unpaidDirect.code, unpaidDirect.message, { [KEPT_COPY_HEADER]: 'false' }); return; }
      // A copy of just the original, so the worker gets it without the header (and the request body can go).
      const original = request.original.slice();
      body = null;
      const finishDirect = options.tickets?.begin(admission, photo) ?? (() => undefined);
      const done = await runOne(res, request.header, original);
      finishDirect(!!done);
      if (!done) return;
      res.writeHead(200, {
        'content-type': done.contentType, 'content-length': done.bytes.byteLength,
        [RESULT_HEADER]: JSON.stringify(done.facts), [KEPT_COPY_HEADER]: 'false',
      });
      res.end(done.bytes);
    } finally {
      active -= 1;
    }
  };
  return Object.assign(handler, { close: () => clearInterval(sweeper) });
}

/** HTTP/2 forbids connection-specific headers; the handler's `connection: close` hints are dropped there. */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade']);
function withoutHopByHop(res: ServerResponse): ServerResponse {
  const writeHead = res.writeHead.bind(res) as (status: number, headers?: Record<string, unknown>) => ServerResponse;
  (res as unknown as { writeHead: typeof writeHead }).writeHead = (status, headers) => {
    const clean = headers ? Object.fromEntries(Object.entries(headers).filter(([key]) => !HOP_BY_HOP.has(key.toLowerCase()))) : headers;
    return writeHead(status, clean);
  };
  return res;
}

/**
 * `http2: true` serves cleartext HTTP/2 (h2c, prior knowledge), as Cloud Run sends with `--use-http2`. That is the
 * only way past Cloud Run's 32 MiB HTTP/1 request limit, so the two-step upload of a 45-60 MB RAW reaches this service.
 */
export function createProcessingServer(options: ProcessingServerOptions & { http2?: boolean }): Server {
  const handler = createProcessingHandler(options);
  if (options.http2) {
    const server = createHttp2Server((req, res) => {
      void handler(req as unknown as IncomingMessage, withoutHopByHop(res as unknown as ServerResponse));
    });
    server.setTimeout(15 * 60_000);
    server.on('close', () => handler.close());
    return server as unknown as Server;
  }
  const server = createServer((req, res) => { void handler(req, res); });
  server.requestTimeout = 15 * 60_000;
  server.on('close', () => handler.close());
  return server;
}

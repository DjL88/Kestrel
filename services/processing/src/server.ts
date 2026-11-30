/**
 * The InFlight processing service: a small, stateless HTTP endpoint.
 *
 *   GET  /v1/about    what it can do (no photo, no person)
 *   GET  /healthz     "ok"
 *   POST /v1/process  one original + recipe in (src/core/processingWire.ts), one new file out
 *
 * Rules it keeps: one photo at a time, in memory only, never written to disk, never logged (not the bytes, the size,
 * the recipe or any error text about the photo); every answer after reading a request says `x-inflight-kept-copy: false`,
 * which is true because nothing is kept; a token, when configured, is checked before a single byte of the photo is read.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual, createHash } from 'node:crypto';
import { PROCESSING_JOB_KINDS, PROCESSING_PROTOCOL, type ProcessingServiceAbout } from '../../../src/core/processingTarget';
import { MAX_REQUEST_HEADER_BYTES, RESULT_HEADER } from '../../../src/core/processingWire';
import { processRequest, ProcessingRefusal, RawDecoder } from './render';

export const KEPT_COPY_HEADER = 'x-inflight-kept-copy';

export interface ProcessingServerOptions {
  /** The compiled RAW decoder (src/assets/wasm/kestrel_raw.wasm). */
  wasm: WebAssembly.Module;
  /** When set, every POST needs `authorization: Bearer <token>`. From the environment, never from code. */
  token?: string | null;
  /** The largest original accepted, in bytes. */
  maxInputBytes: number;
  /** Web origins allowed to call from a browser (CORS). Empty: none. */
  allowedOrigins?: readonly string[];
  /** Requests allowed to wait while one is processed; more are told the service is busy. */
  maxWaiting?: number;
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
    req.on('end', () => { if (!over) resolve(new Uint8Array(Buffer.concat(parts, total))); });
    req.on('error', reject);
  });
}

export function createProcessingHandler(options: ProcessingServerOptions) {
  const decoder = new RawDecoder(options.wasm);
  const expected = options.token ? digest(options.token) : null;
  const origins = new Set(options.allowedOrigins ?? []);
  const maxWaiting = options.maxWaiting ?? 2;
  const about: ProcessingServiceAbout = {
    service: 'inflight-processing', protocol: PROCESSING_PROTOCOL, kinds: [...PROCESSING_JOB_KINDS], maxInputBytes: options.maxInputBytes, keepsCopies: false,
  };
  let chain: Promise<unknown> = Promise.resolve();
  let waiting = 0;

  const authorised = (req: IncomingMessage) => {
    if (!expected) return true;
    const header = req.headers.authorization ?? '';
    const match = /^Bearer (.+)$/.exec(header);
    return match ? timingSafeEqual(digest(match[1]), expected) : false;
  };

  return async (req: IncomingMessage, res: ServerResponse) => {
    const base: Record<string, string> = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    const origin = req.headers.origin;
    if (origin && origins.has(origin)) {
      Object.assign(base, {
        'access-control-allow-origin': origin, vary: 'origin',
        'access-control-expose-headers': `${RESULT_HEADER}, ${KEPT_COPY_HEADER}`,
      });
    }
    for (const [key, value] of Object.entries(base)) res.setHeader(key, value);
    const path = (req.url ?? '/').split('?')[0];

    if (req.method === 'OPTIONS') {
      if (!origin || !origins.has(origin)) { res.writeHead(403); res.end(); return; }
      res.writeHead(204, {
        'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '600',
      });
      res.end();
      return;
    }
    if (req.method === 'GET' && path === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
    if (req.method === 'GET' && path === '/v1/about') { sendJson(res, 200, about); return; }
    if (path !== '/v1/process') { refuse(res, 404, 'NOT_FOUND', 'Nothing here.'); return; }
    if (req.method !== 'POST') { refuse(res, 405, 'METHOD', 'Use POST.', { allow: 'POST' }); return; }

    const close = { connection: 'close' };
    if (!authorised(req)) { refuse(res, 401, 'UNAUTHORISED', 'This app is not allowed to use this service.', close); dropAfter(req, res); return; }
    const limit = options.maxInputBytes + MAX_REQUEST_HEADER_BYTES + 8;
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) { refuse(res, 413, 'TOO_LARGE', 'The file is larger than this service accepts.', close); dropAfter(req, res); return; }
    if (waiting >= maxWaiting) { refuse(res, 503, 'BUSY', 'The service is busy. Try again later.', { ...close, 'retry-after': '30' }); dropAfter(req, res); return; }

    waiting += 1;
    const turn = chain.then(async () => {
      try {
        let body: Uint8Array | null = await readBody(req, limit);
        if (!body) { refuse(res, 413, 'TOO_LARGE', 'The file is larger than this service accepts.', { ...close, [KEPT_COPY_HEADER]: 'false' }); return; }
        try {
          const done = await processRequest(body, decoder);
          body = null; // the upload goes as soon as the answer exists
          res.writeHead(200, {
            'content-type': done.contentType, 'content-length': done.bytes.byteLength,
            [RESULT_HEADER]: JSON.stringify(done.facts), [KEPT_COPY_HEADER]: 'false',
          });
          res.end(done.bytes);
        } catch (error) {
          body = null;
          if (error instanceof ProcessingRefusal) refuse(res, error.status, error.code, error.message, { [KEPT_COPY_HEADER]: 'false' });
          else refuse(res, 500, 'FAILED', 'The service could not process this photo.', { [KEPT_COPY_HEADER]: 'false' });
        }
      } catch {
        if (!res.headersSent) refuse(res, 400, 'UPLOAD', 'The upload did not arrive in full.', close);
        else res.destroy();
      } finally {
        waiting -= 1;
      }
    });
    chain = turn.catch(() => undefined);
    await turn;
  };
}

export function createProcessingServer(options: ProcessingServerOptions): Server {
  const handler = createProcessingHandler(options);
  const server = createServer((req, res) => { void handler(req, res); });
  server.requestTimeout = 15 * 60_000;
  return server;
}

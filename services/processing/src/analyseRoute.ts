/**
 * GET  /v1/analyse   what this service can analyse (models present, their versions, photos at once). No photo, no person.
 * POST /v1/analyse   one small preview (IFA1, src/core/analyseWire.ts) in, results only out (JSON).
 *
 * The same rules as /v1/process: the token is checked before a single byte is read; a busy service says so before the
 * bytes are read; the preview stays in memory for this request only; nothing about it is logged; refusals in plain words.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ANALYSE_MAX_HEADER_BYTES, ANALYSE_MAX_IMAGE_BYTES, decodeAnalyseRequest } from '../../../src/core/analyseWire';
import { AnalyseRefusal, type Analyser } from './analyse';

export const KEPT_COPY_HEADER = 'x-inflight-kept-copy';
const LIMIT = 8 + ANALYSE_MAX_HEADER_BYTES + ANALYSE_MAX_IMAGE_BYTES;

export interface AnalyseRouteDeps {
  analyser: Analyser;
  authorised(req: IncomingMessage): boolean;
  readBody(req: IncomingMessage, limit: number): Promise<Uint8Array | null>;
}

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), [KEPT_COPY_HEADER]: 'false', ...extra });
  res.end(text);
}
const refuse = (res: ServerResponse, status: number, code: string, message: string, extra: Record<string, string> = {}) => send(res, status, { error: { code, message } }, extra);
const dropAfter = (req: IncomingMessage, res: ServerResponse) => res.on('finish', () => req.destroy());

export async function handleAnalyse(req: IncomingMessage, res: ServerResponse, deps: AnalyseRouteDeps): Promise<void> {
  const close = { connection: 'close' };
  if (req.method === 'GET') { send(res, 200, await deps.analyser.about()); return; }
  if (req.method !== 'POST') { refuse(res, 405, 'METHOD', 'Use POST.', { allow: 'GET, POST' }); return; }
  if (!deps.authorised(req)) { refuse(res, 401, 'UNAUTHORISED', 'This app is not allowed to use this service.', close); dropAfter(req, res); return; }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > LIMIT) { refuse(res, 413, 'TOO_LARGE', 'Send the small preview, not the photo.', close); dropAfter(req, res); return; }
  const leave = deps.analyser.admit();
  if (!leave) { refuse(res, 503, 'BUSY', 'The service is busy. Try again later.', { ...close, 'retry-after': '5' }); dropAfter(req, res); return; }
  try {
    let body: Uint8Array | null;
    try { body = await deps.readBody(req, LIMIT); } catch { if (!res.headersSent) refuse(res, 400, 'UPLOAD', 'The preview did not arrive in full.', close); return; }
    if (!body) { refuse(res, 413, 'TOO_LARGE', 'Send the small preview, not the photo.', close); return; }
    let request: ReturnType<typeof decodeAnalyseRequest>;
    try { request = decodeAnalyseRequest(body); } catch (error) {
      refuse(res, 400, 'BAD_REQUEST', error instanceof Error ? error.message : 'Not an InFlight analysis request.');
      return;
    }
    try {
      send(res, 200, await deps.analyser.analyse(request.header, request.image));
    } catch (error) {
      if (error instanceof AnalyseRefusal) refuse(res, error.status, error.code, error.message);
      else refuse(res, 500, 'FAILED', 'The service could not analyse this preview.');
    }
  } finally {
    leave();
  }
}

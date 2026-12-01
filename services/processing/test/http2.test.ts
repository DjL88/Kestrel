/**
 * Cleartext HTTP/2 (h2c), as Cloud Run sends with --use-http2: the only way past its 32 MiB HTTP/1 request limit.
 * A stand-in processor, so this runs without the RAW WebAssembly.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connect, type ClientHttp2Session } from 'node:http2';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createProcessingServer, type Processor } from '../src/server';
import { encodeUploadedJob, parseUploadedJobAnswer, parseUploadTicket } from '../../../src/core/processingWire';
import { PROCESSING_PROTOCOL } from '../../../src/core/processingTarget';
import { DEFAULT_EDIT } from '../../../src/core/photoEdits';

const TOKEN = 'h2-test-token';
const header = { kind: 'export' as const, recipe: { ...DEFAULT_EDIT }, output: { format: 'jpeg' as const, longEdge: 10, quality: 0.5 } };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9]);
let received = 0;
const processor: Processor = {
  concurrency: 1, developer: 'wasm', msPerMegapixel: null,
  run: async (_h, original) => {
    received = original.byteLength;
    return { bytes: JPEG, contentType: 'image/jpeg', facts: { protocol: PROCESSING_PROTOCOL, format: 'jpeg', width: 10, height: 7, fromSensor: true, keptCopy: false } } as never;
  },
};

let server: Server;
let session: ClientHttp2Session;
let base = '';

before(async () => {
  server = createProcessingServer({ processor, token: TOKEN, maxInputBytes: 64_000_000, directMaxBytes: 1_000, http2: true });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  session = connect(base);
});
after(() => { session?.close(); return new Promise<void>((resolve) => server.close(() => resolve())); });

function h2(method: string, path: string, body?: Uint8Array | string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const stream = session.request({ ':method': method, ':path': path, ...headers });
    const parts: Buffer[] = [];
    let head: Record<string, unknown> = {};
    stream.on('response', (h) => { head = h; });
    stream.on('data', (chunk: Buffer) => parts.push(chunk));
    stream.on('end', () => resolve({ status: Number(head[':status']), headers: head, body: Buffer.concat(parts) }));
    stream.on('error', reject);
    stream.end(body);
  });
}

test('over h2c: about, a refusal without a token (no connection header error), and a 40 MB two-step upload', async () => {
  const about = await h2('GET', '/v1/about');
  assert.equal(about.status, 200);
  assert.equal(JSON.parse(about.body.toString()).service, 'inflight-processing');

  // The refusal carries `connection: close` over HTTP/1; over HTTP/2 that header must be dropped, not crash the stream.
  const refused = await h2('POST', '/v1/uploads', JSON.stringify({ bytes: 10 }), { 'content-type': 'application/json' });
  assert.equal(refused.status, 401);
  assert.equal(refused.headers.connection, undefined);

  const size = 40 * 1024 * 1024; // above Cloud Run's 32 MiB HTTP/1 limit
  const auth = { authorization: `Bearer ${TOKEN}` };
  const asked = await h2('POST', '/v1/uploads', JSON.stringify({ bytes: size }), { ...auth, 'content-type': 'application/json' });
  assert.equal(asked.status, 201);
  const ticket = parseUploadTicket(JSON.parse(asked.body.toString()));
  assert.ok(ticket);
  const put = await h2('PUT', new URL(ticket.url).pathname + new URL(ticket.url).search, new Uint8Array(size), { 'content-length': String(size) });
  assert.equal(put.status, 201);
  const ran = await h2('POST', '/v1/jobs', encodeUploadedJob(header, ticket.id), { ...auth, 'content-type': 'application/json' });
  assert.equal(ran.status, 200);
  assert.equal(received, size);
  const answer = parseUploadedJobAnswer(JSON.parse(ran.body.toString()));
  assert.ok(answer);
  const got = await h2('GET', new URL(answer.result.url).pathname + new URL(answer.result.url).search);
  assert.equal(got.status, 200);
  assert.deepEqual(new Uint8Array(got.body), JPEG);
});

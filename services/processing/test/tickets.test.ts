import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { IncomingMessage, Server } from 'node:http';
import { createProcessingServer } from '../src/server';
import { parsePinnedKeys, photoDigest, signUsage, TicketGate, UsageReporter, type Admission } from '../src/runTickets';
import { encodeProcessingRequest } from '../../../src/core/processingWire';
import { DEFAULT_EDIT } from '../../../src/core/photoEdits';
import { canonicalJson } from '../../../src/core/signedEnvelope';
import { encodeTicketHeader, RUN_TICKET_HEADER, RUN_TICKET_KIND, type RunTicket } from '../../../src/core/runTicket';
import type { CreditStage } from '../../../src/core/credits';

// Cloud-run tickets at the service (runTickets.ts): a ticket signed by the control plane's key works in place of the
// shared token, for its stage only, until it expires, for at most its count of photos; usage goes back signed.
const WASM = new URL('../../../src/assets/wasm/kestrel_raw.wasm', import.meta.url);
const DNG = new URL('../../../tests/fixtures/synthetic-z8.dng', import.meta.url);
const skip = !existsSync(WASM) && 'the RAW WebAssembly is not built in this checkout (npm run raw:wasm)';
const TOKEN = 'tickets-test-token';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const KEYS = { 'kcp-test': Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64') };
let now = Date.UTC(2026, 11, 2, 12);

const ticketOf = (over: Partial<RunTicket> = {}): RunTicket => ({
  kind: RUN_TICKET_KIND, v: 1, key: 'batch-0001', account: 'a'.repeat(64), stage: 'save', count: 1, runsEach: 5,
  issuedMs: now - 1000, expiresMs: now + 60 * 60 * 1000, ...over,
});
const headerOf = (ticket: RunTicket, key = privateKey) => encodeTicketHeader({
  payload: ticket, keyId: 'kcp-test', signature: sign(null, Buffer.from(canonicalJson(ticket), 'utf8'), key).toString('base64'),
});

const used: { key: string; photos: number; serviceMs: number }[] = [];
const gate = new TicketGate({ keys: KEYS, usage: { add: (key, photos, serviceMs) => used.push({ key, photos, serviceMs }) }, now: () => now });
let server: Server;
let base = '';
before(async () => {
  if (skip) return;
  server = createProcessingServer({ wasm: new WebAssembly.Module(readFileSync(WASM)), token: TOKEN, maxInputBytes: 5_000_000, tickets: gate });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { if (!skip) await new Promise<void>((resolve) => server.close(() => resolve())); });

const job = (format: 'jpeg' | 'tiff16' = 'jpeg') =>
  encodeProcessingRequest({ kind: 'export', recipe: DEFAULT_EDIT, output: { format, longEdge: 48, quality: 0.8 } }, new Uint8Array(readFileSync(DNG)));
const post = (headers: Record<string, string>, body = job()) =>
  fetch(`${base}/v1/process`, { method: 'POST', body: body as BodyInit, headers: { 'content-type': 'application/octet-stream', ...headers } });

test('a ticket works in place of the token, for its stage, for at most its count of photos; the token still works', { skip }, async () => {
  assert.equal((await (await fetch(`${base}/v1/about`)).json()).tickets, true, 'the service says it takes tickets');
  used.length = 0;
  const ok = await post({ [RUN_TICKET_HEADER]: headerOf(ticketOf()) });
  assert.equal(ok.status, 200);
  await ok.arrayBuffer();
  assert.equal(used.length, 1);
  assert.deepEqual([used[0].key, used[0].photos], ['batch-0001', 1]);
  assert.ok(used[0].serviceMs > 0, 'its own measured time');
  const again = await post({ [RUN_TICKET_HEADER]: headerOf(ticketOf()) });
  assert.equal(again.status, 402, 'a one-photo ticket is used up');
  assert.equal((await again.json()).error.code, 'TICKET_USED');
  assert.equal((await post({ [RUN_TICKET_HEADER]: headerOf(ticketOf({ key: 'batch-tiff', stage: 'save' })) }, job('tiff16'))).status, 403, 'a JPEG ticket does not pay for a TIFF');
  assert.equal((await post({ [RUN_TICKET_HEADER]: headerOf(ticketOf({ key: 'batch-prev', stage: 'preview' })) })).status, 403, 'nor does a preview ticket');
  assert.equal((await post({ [RUN_TICKET_HEADER]: headerOf(ticketOf({ key: 'batch-late', expiresMs: now - 1 })) })).status, 401, 'expired');
  const other = generateKeyPairSync('ed25519').privateKey;
  assert.equal((await post({ [RUN_TICKET_HEADER]: headerOf(ticketOf({ key: 'batch-fake' }), other) })).status, 401, 'not the control plane key');
  assert.equal((await post({ [RUN_TICKET_HEADER]: 'not-a-ticket' })).status, 401);
  assert.equal((await post({})).status, 401, 'nothing: refused');
  const token = await post({ authorization: `Bearer ${TOKEN}` });
  assert.equal(token.status, 200, 'the shared token still works and pays nothing');
  await token.arrayBuffer();
  assert.equal(used.length, 1);
});

test('subject models: one preview is one photo, however many models run on it; a failed photo is not paid for', () => {
  const g = new TicketGate({ keys: KEYS, usage: { add: (key, photos, serviceMs) => used.push({ key, photos, serviceMs }) }, now: () => now });
  used.length = 0;
  const a: Admission = { kind: 'ticket', ticket: ticketOf({ key: 'batch-anal', stage: 'analyse', count: 2 }) };
  const p1 = photoDigest(new Uint8Array([1, 2, 3]));
  const p2 = photoDigest(new Uint8Array([4, 5, 6]));
  for (const _ of ['boxes', 'labels', 'outline', 'species']) { assert.equal(g.claim(a, p1), true); g.begin(a, p1)(true); }
  assert.equal(used.reduce((n, u) => n + u.photos, 0), 1, 'four model calls, one photo');
  assert.equal(g.claim(a, p2), true);
  g.begin(a, p2)(false);
  assert.equal(used.reduce((n, u) => n + u.photos, 0), 1, 'the failed one is not counted');
  assert.equal(g.claim(a, p2), true, 'and its place is free again');
  assert.equal(g.claim(a, photoDigest(new Uint8Array([7]))), false, 'two photos, no more');
  assert.equal(g.claim({ kind: 'token' }, p1), true, 'the token pays nothing');
});

test('the gate checks the stage it is asked about', async () => {
  const req = (header: string) => ({ headers: { [RUN_TICKET_HEADER]: header } }) as unknown as IncomingMessage;
  const admitted = await gate.admit(req(headerOf(ticketOf({ stage: 'analyse' }))), ['analyse'] as CreditStage[]);
  assert.equal('kind' in admitted && admitted.kind, 'ticket');
  const refused = await gate.admit(req(headerOf(ticketOf({ stage: 'analyse' }))), ['preview'] as CreditStage[]);
  assert.equal('code' in refused && refused.code, 'TICKET_STAGE');
});

test('usage reports are signed as the control plane checks them, kept on failure and sent again', async () => {
  const sent: { body: string; signature: string }[] = [];
  let fail = true;
  const reporter = new UsageReporter({
    url: 'https://control.invalid/v1/cloud/runs/usage', secret: 's3cret', now: () => now,
    fetch: (async (_url: string, init: RequestInit) => {
      sent.push({ body: String(init.body), signature: (init.headers as Record<string, string>)['x-inflight-signature'] });
      return new Response('{}', { status: fail ? 503 : 200 });
    }) as unknown as typeof fetch,
  });
  reporter.add('batch-0001', 1, 1200.4);
  reporter.add('batch-0001', 2, 800);
  assert.equal(await reporter.flush(), false);
  fail = false;
  assert.equal(await reporter.flush(), true, 'sent again after a failure');
  assert.equal(await reporter.flush(), true, 'nothing left');
  assert.equal(sent.length, 2);
  assert.deepEqual(JSON.parse(sent[1].body), { reports: [{ key: 'batch-0001', photos: 3, serviceMs: 2000 }] });
  const t = Math.floor(now / 1000);
  assert.equal(sent[1].signature, `t=${t},v1=${createHmac('sha256', 's3cret').update(`${t}.${sent[1].body}`).digest('hex')}`);
  assert.equal(signUsage('x', 'k', now), `t=${t},v1=${createHmac('sha256', 'k').update(`${t}.x`).digest('hex')}`);
  assert.deepEqual(parsePinnedKeys('kcp-1=' + KEYS['kcp-test'] + ', bad=xyz,=nokey'), { 'kcp-1': KEYS['kcp-test'] });
});

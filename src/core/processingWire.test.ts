import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_EDIT } from './photoEdits';
import { decodeProcessingRequest, decodeUploadedJob, encodeProcessingRequest, encodeUploadedJob, MAX_REQUEST_HEADER_BYTES, parseResultFacts, parseUploadedJobAnswer, parseUploadTicket, resultLooksLike } from './processingWire';
import { PROCESSING_PROTOCOL } from './processingTarget';

const original = new Uint8Array([1, 2, 3, 4, 5]);

test('a request round-trips its header and the original bytes, with no file name in it', () => {
  const body = encodeProcessingRequest({ kind: 'export', recipe: { ...DEFAULT_EDIT, exposure: 0.5 }, output: { format: 'jpeg', longEdge: 2048, quality: 0.9 } }, original);
  const { header, original: back } = decodeProcessingRequest(body);
  assert.equal(header.kind, 'export');
  assert.equal(header.recipe.exposure, 0.5);
  assert.deepEqual(header.output, { format: 'jpeg', longEdge: 2048, quality: 0.9 });
  assert.deepEqual([...back], [...original]);
  assert.deepEqual(Object.keys(JSON.parse(new TextDecoder().decode(body.subarray(8, body.length - original.length)))).sort(), ['kind', 'output', 'protocol', 'recipe']);
});

test('a develop request is always a full-size 16-bit TIFF, whatever the header asks', () => {
  const body = encodeProcessingRequest({ kind: 'develop', recipe: DEFAULT_EDIT, output: { format: 'jpeg', longEdge: 100, quality: 0.5 } }, original);
  assert.deepEqual(decodeProcessingRequest(body).header.output, { format: 'tiff16', longEdge: null, quality: 1 });
});

test('malformed requests are refused in plain words', () => {
  assert.throws(() => decodeProcessingRequest(new Uint8Array(3)), /Not an InFlight processing request/);
  const good = encodeProcessingRequest({ kind: 'export', recipe: DEFAULT_EDIT, output: { format: 'jpeg', longEdge: null, quality: 0.9 } }, original);
  const lying = good.slice(); new DataView(lying.buffer).setUint32(4, MAX_REQUEST_HEADER_BYTES + 1, false);
  assert.throws(() => decodeProcessingRequest(lying), /damaged/);
  const noPhoto = good.subarray(0, good.length - original.length);
  assert.throws(() => decodeProcessingRequest(noPhoto), /photo is missing/);
  const json = (value: unknown) => {
    const text = new TextEncoder().encode(JSON.stringify(value));
    const out = new Uint8Array(8 + text.length + 1); out.set([0x49, 0x46, 0x50, 0x31]); new DataView(out.buffer).setUint32(4, text.length, false); out.set(text, 8); out[out.length - 1] = 7;
    return out;
  };
  assert.throws(() => decodeProcessingRequest(json({ protocol: 1, kind: 'export', recipe: {} })), /different versions/);
  assert.throws(() => decodeProcessingRequest(json({ protocol: 2, kind: 'upscale', recipe: {} })), /Unknown job kind/);
  assert.throws(() => decodeProcessingRequest(json({ protocol: 2, kind: 'export', recipe: [] })), /edit settings are missing/);
  assert.throws(() => decodeProcessingRequest(json([1])), /damaged/);
});

test('result facts are checked before they are believed', () => {
  const facts = { protocol: 2, format: 'jpeg', width: 64, height: 96, fromSensor: true, keptCopy: false };
  assert.deepEqual(parseResultFacts(JSON.stringify(facts)), facts);
  assert.equal(parseResultFacts(null), null);
  assert.equal(parseResultFacts('{'), null);
  assert.equal(parseResultFacts(JSON.stringify({ ...facts, keptCopy: 'no' })), null);
  assert.equal(parseResultFacts(JSON.stringify({ ...facts, width: 0 })), null);
  assert.equal(parseResultFacts(JSON.stringify({ ...facts, format: 'png' })), null);
});

test('returned bytes must be the promised file type', () => {
  assert.equal(resultLooksLike('jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0])), true);
  assert.equal(resultLooksLike('jpeg', new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0])), false);
  assert.equal(resultLooksLike('tiff16', new Uint8Array([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0])), true);
  assert.equal(resultLooksLike('tiff16', new Uint8Array([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0])), false);
});

test('a two-step job names its upload and carries the frame; addresses are checked before they are used', () => {
  const header = { kind: 'export' as const, recipe: DEFAULT_EDIT, output: { format: 'jpeg' as const, longEdge: null, quality: 0.9 }, framing: { ratio: 1, turns: 0, straighten: 0, x: 0.5, y: 0.5 } as never };
  const text = encodeUploadedJob(header, 'abcdefghijklmnop1234');
  const back = decodeUploadedJob(text);
  assert.equal(back.upload, 'abcdefghijklmnop1234');
  assert.deepEqual(back.header.framing, header.framing);
  assert.equal(back.header.protocol, PROCESSING_PROTOCOL);
  assert.throws(() => encodeUploadedJob(header, '../etc/passwd'), /could not be named/);
  assert.throws(() => decodeUploadedJob(JSON.stringify({ ...JSON.parse(text), upload: 'short' })), /not named/);
  assert.throws(() => decodeUploadedJob('{'), /damaged/);
  // The single-request form carries the frame too.
  const one = decodeProcessingRequest(encodeProcessingRequest(header, new Uint8Array([1, 2, 3])));
  assert.deepEqual(one.header.framing, header.framing);
  assert.deepEqual([...one.original], [1, 2, 3]);

  assert.deepEqual(parseUploadTicket({ id: 'abcdefghijklmnop1234', url: 'https://bucket.example.test/u?sig=1', method: 'PUT', expiresAt: 5 }),
    { id: 'abcdefghijklmnop1234', url: 'https://bucket.example.test/u?sig=1', method: 'PUT', expiresAt: 5 });
  assert.equal(parseUploadTicket({ id: 'abcdefghijklmnop1234', url: 'javascript:alert(1)', method: 'PUT', expiresAt: 5 }), null);
  assert.equal(parseUploadTicket({ id: 'x', url: 'https://a.test', method: 'PUT', expiresAt: 5 }), null);
  const facts = { protocol: PROCESSING_PROTOCOL, format: 'tiff16', width: 10, height: 10, fromSensor: true, keptCopy: false };
  const answer = { facts, result: { url: 'https://a.test/r', method: 'GET', expiresAt: 9, bytes: 600, contentType: 'image/tiff' } };
  assert.deepEqual(parseUploadedJobAnswer(answer), answer);
  assert.equal(parseUploadedJobAnswer({ ...answer, result: { ...answer.result, contentType: 'text/html' } }), null);
  assert.equal(parseUploadedJobAnswer({ ...answer, facts: { ...facts, fromSensor: 'yes' } }), null);
});

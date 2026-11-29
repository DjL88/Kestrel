import test from 'node:test';
import assert from 'node:assert/strict';
import { LabelStore, MemoryBackend } from '../lib/store.js';
import { buildExport, parseExport, summarise } from '../lib/exchange.js';
import { readExif, readSize } from '../lib/exif.js';
import { exifJpeg } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { createStaticServer } from '../serve.mjs';
import { APP_VERSION } from '../lib/version.js';

let t = 0;
const now = () => new Date(Date.UTC(2026, 10, 29, 10, 0, t++)).toISOString();
const base = (n, extra = {}) => ({ mode: 'judge', itemId: `i_${n}`, hash: `h${n}`, srcHash: `s${n}`, width: 800, height: 600, thumbWidth: 256, thumbHeight: 192, captured: '2026-03-01T12:00:00', variants: [{ pos: 0, key: 'orig', params: {} }], verdict: 'good', picked: null, ms: 1200, ...extra });

test('export then import gives the same answers, and importing twice adds nothing', async () => {
  const a = await new LabelStore(new MemoryBackend(), { sessionId: 'sa', now }).load();
  for (let i = 0; i < 5; i++) await a.addVerdict(base(i, { verdict: i % 2 ? 'bad' : 'good' }));
  await a.undoLast();
  const ex = buildExport(a.rawRecords(), { now: new Date(Date.UTC(2026, 10, 29, 11, 22, 33)) });
  assert.equal(ex.jsonlName, 'inflight-swipe-20261129-112233.jsonl');
  const parsed = parseExport(ex.jsonl);
  assert.equal(parsed.header.format, 'inflight-swipe/1');
  assert.equal(parsed.bad, 0);
  const b = await new LabelStore(new MemoryBackend(), { sessionId: 'sb', now }).load();
  assert.equal(await b.importRecords(parsed.records), parsed.records.length);
  assert.deepEqual(b.effective(), a.effective());
  assert.equal(await b.importRecords(parsed.records), 0);
  assert.equal(JSON.parse(ex.summary).verdicts, 4);
  assert.equal(summarise(a.rawRecords()).byMode.judge.good, 2);
});

test('a damaged line is counted and skipped, other lines still load', () => {
  const text = '{"type":"header","format":"inflight-swipe/1"}\nnot json\n{"type":"verdict","id":"r1","mode":"judge"}\n{"type":"other"}\n';
  const p = parseExport(text);
  assert.equal(p.records.length, 1); assert.equal(p.bad, 2);
  assert.equal(parseExport('{"type":"header","format":"something-else"}').header, null);
});

test('EXIF: orientation and capture date are read; GPS is never read', () => {
  const bytes = exifJpeg({ orientation: 6, date: '2026:03:01 12:34:56', width: 4000, height: 3000, gps: true });
  const e = readExif(bytes);
  assert.deepEqual(e, { orientation: 6, captured: '2026-03-01T12:34:56' });
  assert.deepEqual(readSize(bytes, 6), { width: 3000, height: 4000 });
  assert.deepEqual(readSize(bytes, 1), { width: 4000, height: 3000 });
  assert.deepEqual(readExif(exifJpeg({ gps: false })), { orientation: 1, captured: null });
  assert.deepEqual(readExif(new Uint8Array([1, 2, 3, 4])), { orientation: 1, captured: null });
});

test('EXIF is found inside a HEIC-like container too', () => {
  const jpeg = exifJpeg({ orientation: 3, date: '2025:12:24 08:00:01' });
  const tiff = jpeg.subarray(12, 12 + 120);
  const heic = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, ...new Array(40).fill(0), 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]);
  assert.deepEqual(readExif(heic), { orientation: 3, captured: '2025-12-24T08:00:01' });
});

test('sw.js and the app agree on the version', () => {
  assert.match(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), new RegExp(`const VERSION = '${APP_VERSION}'`));
  assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version, APP_VERSION);
});

test('the app files make no network calls and use no libraries', () => {
  const files = ['app.js', 'sw.js', 'lib/prepare.js', 'lib/store.js', 'lib/exchange.js', 'lib/cards.js', 'lib/pack.js', 'lib/draw.js', 'lib/order.js', 'lib/stats.js', 'index.html'];
  for (const f of files) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\/(?!www\.w3\.org)/.test(src.replace(/\/\/.*$/gm, '')) || f === 'sw.js', `${f} contains a network call`);
  }
  assert.ok(!/<script[^>]+src="https?:/.test(readFileSync(new URL('../index.html', import.meta.url), 'utf8')));
});

test('the static server stays inside the folder and hides tests and notes', async () => {
  const server = createStaticServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const code = async (p) => (await fetch(base + p)).status;
  assert.equal(await code('/'), 200);
  assert.equal(await code('/lib/colour.js'), 200);
  assert.equal(await code('/../../package.json'), 404);
  assert.equal(await code('/%2e%2e/%2e%2e/package.json'), 404);
  assert.equal(await code('/test/helpers.mjs'), 404);
  assert.equal(await code('/README.md'), 404);
  server.close();
});

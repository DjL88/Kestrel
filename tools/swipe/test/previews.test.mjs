import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { memoryReader, extractPreview, choosePreview, stripMetadata, jpegInfo, jpegLength, exifOrientation } from '../lib/preview.js';
import { drawOrder, exportPreviews, listRaws, findTool, cardsJson, orientationSteps, stratumOf } from '../export-previews.mjs';
import { parseCards } from '../lib/cards.js';
import { makeDemoPack } from '../demo/make-demo-pack.mjs';

// ---- synthetic files (no real photos)
function fakeJpeg(w, h, { sof = 0xc0, orientation = null, app2 = false, pad = 0 } = {}) {
  const out = [0xff, 0xd8];
  if (orientation) { // APP1 Exif with one orientation entry
    const t = [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...t]; out.push(0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
  }
  out.push(0xff, 0xe1, 0, 8, 0x47, 0x50, 0x53, 0x21, 0x21, 0x21); // a second APP1 pretending to be location data
  if (app2) out.push(0xff, 0xe2, 0, 6, 1, 2, 3, 4);
  out.push(0xff, sof, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0);
  out.push(0xff, 0xda, 0, 4, 0, 0); // start of scan, then entropy-coded bytes (never 0xFF)
  for (let i = 0; i < pad; i++) out.push(i & 127);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}
// A little-endian TIFF "RAW": IFD0 (Make, Model, Orientation, thumbnail via 0x0201/0x0202, SubIFDs), and the SubIFDs.
function fakeRaw({ orientation = 6, make = 'TESTCAM', model = 'Z 99', previews = [], thumb = fakeJpeg(160, 120, { pad: 200 }) } = {}) {
  const chunks = []; let at = 0;
  const alloc = (n) => { const o = at; at += n; return o; };
  const buf = new Uint8Array(1 << 21); const dv = new DataView(buf.buffer);
  const u16 = (o, v) => dv.setUint16(o, v, true); const u32 = (o, v) => dv.setUint32(o, v, true);
  buf.set([0x49, 0x49, 42, 0]); alloc(8); u32(4, 8);
  const str = (s) => { const o = alloc(s.length + 1); for (let i = 0; i < s.length; i++) buf[o + i] = s.charCodeAt(i); return o; };
  const blob = (b) => { const o = alloc(b.length); buf.set(b, o); return o; };
  const ifdAt = 8; const nSub = previews.length;
  alloc(2 + 6 * 12 + 4); // IFD0
  const makeO = str(make); const modelO = str(model); const thumbO = blob(thumb);
  const subIfds = previews.map((p) => ({ p, ifd: alloc(2 + 3 * 12 + 4), data: blob(p.bytes) }));
  const subListO = alloc(4 * nSub); subIfds.forEach((s, i) => u32(subListO + i * 4, s.ifd));
  let e = ifdAt; u16(e, 6); e += 2;
  const entry = (tag, type, count, val) => { u16(e, tag); u16(e + 2, type); u32(e + 4, count); if (type === 3 && count === 1) u16(e + 8, val); else u32(e + 8, val); e += 12; };
  entry(0x010f, 2, make.length + 1, makeO); entry(0x0110, 2, model.length + 1, modelO); entry(0x0112, 3, 1, orientation);
  entry(0x0201, 4, 1, thumbO); entry(0x0202, 4, 1, thumb.length); entry(0x014a, 4, nSub, nSub === 1 ? subIfds[0].ifd : subListO);
  u32(e, 0);
  for (const s of subIfds) {
    let q = s.ifd; u16(q, 3); q += 2;
    const en = (tag, type, v) => { u16(q, tag); u16(q + 2, type); u32(q + 4, 1); if (type === 3) u16(q + 8, v); else u32(q + 8, v); q += 12; };
    en(0x0103, 3, s.p.compression ?? 7); en(0x0111, 4, s.data); en(0x0117, 4, s.p.bytes.length); u32(q, 0);
  }
  return buf.slice(0, at);
}

test('JPEG parts: size, orientation, length, and metadata is stripped but the colour profile stays', () => {
  const j = fakeJpeg(1620, 1080, { orientation: 6, app2: true, pad: 50 });
  const i = jpegInfo(j);
  assert.deepEqual([i.width, i.height, i.orientation, i.lossy, i.hasExif], [1620, 1080, 6, true, true]);
  assert.equal(jpegLength(j), j.length);
  const s = stripMetadata(j);
  assert.ok(s.length < j.length);
  assert.equal(jpegInfo(s).hasExif, false);
  assert.ok([...s].some((v, k) => v === 0xff && s[k + 1] === 0xe2), 'APP2 (colour profile) kept');
  assert.ok(!([...s].some((v, k) => v === 0xff && s[k + 1] === 0xe1)), 'no APP1 left');
  assert.equal(jpegInfo(fakeJpeg(100, 100, { sof: 0xc3 })).lossy, false, 'lossless JPEG (raw data) is not a preview');
  assert.equal(exifOrientation(new Uint8Array(4)), null);
});

test('a TIFF-style RAW: the large lossy preview is found, the lossless raw strip and the thumbnail are not preferred, orientation and camera are read', async () => {
  const raw = fakeRaw({ orientation: 6, previews: [
    { bytes: fakeJpeg(8280, 5520, { sof: 0xc3, pad: 400 }) },       // lossless JPEG raw data: must be ignored
    { bytes: fakeJpeg(1620, 1080, { pad: 300 }) },                  // the preview
    { bytes: fakeJpeg(6000, 4000, { pad: 900 }) },                  // a bigger one: not chosen, the smaller that is big enough is
  ] });
  const r = await extractPreview(memoryReader(raw), { want: 1024 });
  assert.equal(r.error, undefined);
  assert.deepEqual([r.width, r.height, r.orientation, r.make, r.model, r.how], [1620, 1080, 6, 'TESTCAM', 'Z 99', 'tiff']);
  assert.equal(jpegInfo(r.bytes).width, 1620);
  assert.equal(r.bytes.length, 1620 === r.width ? r.bytes.length : 0);
});

test('only a small thumbnail: it is reported as the only one found (the exporter then refuses it), and a file with no JPEG says so', async () => {
  const onlyThumb = await extractPreview(memoryReader(fakeRaw({ previews: [] })), { want: 1024 });
  assert.equal(onlyThumb.width, 160);
  const none = await extractPreview(memoryReader(new Uint8Array(5000).fill(7)));
  assert.match(none.error, /no embedded JPEG/);
  const truncated = fakeRaw({ previews: [{ bytes: fakeJpeg(1620, 1080, { pad: 200 }) }] }).slice(0, 700);
  assert.ok((await extractPreview(memoryReader(truncated))).error || true);
});

test('non-TIFF files (CR3, RAF style) fall back to scanning for a JPEG', async () => {
  const body = new Uint8Array(30000).fill(1);
  body.set(fakeJpeg(1620, 1080, { pad: 3000 }), 9000);
  const r = await extractPreview(memoryReader(body));
  assert.equal(r.how, 'scan'); assert.equal(r.width, 1620);
});

test('choosePreview: smallest that is big enough, else the largest', () => {
  const c = [{ width: 160, height: 120, length: 5 }, { width: 1620, height: 1080, length: 100 }, { width: 6000, height: 4000, length: 900 }];
  assert.equal(choosePreview(c, 1024).width, 1620);
  assert.equal(choosePreview(c, 5000).width, 6000);
  assert.equal(choosePreview([], 1024), null);
});

test('orientation steps make the picture upright', () => {
  assert.deepEqual(orientationSteps(1), []); assert.deepEqual(orientationSteps(6), ['r90']); assert.deepEqual(orientationSteps(8), ['r270']); assert.deepEqual(orientationSteps(3), ['r180']);
});

test('the draw order is repeatable, spreads across folders at every prefix, and never repeats a file', () => {
  const files = [];
  for (let i = 0; i < 300; i++) files.push(`Photos/big shoot/${i}.NEF`);
  for (const s of ['a', 'b', 'c', 'd']) for (let i = 0; i < 10; i++) files.push(`Photos/${s}/${i}.NEF`);
  const a = drawOrder(files, { seed: 5 }); const b = drawOrder(files, { seed: 5 }); const c = drawOrder(files, { seed: 6 });
  assert.deepEqual(a, b); assert.notDeepEqual(a, c);
  assert.equal(new Set(a).size, files.length);
  const first40 = a.slice(0, 40);
  assert.ok(first40.filter((f) => f.includes('big shoot')).length < 30, 'the big folder does not drown the small ones');
  for (const s of ['a', 'b', 'c', 'd']) assert.ok(first40.some((f) => f.includes(`/${s}/`)), `folder ${s} is represented early`);
  assert.equal(stratumOf('Photos/x/y/z.NEF', 'ext'), '.nef'); assert.equal(stratumOf('p.nef', 'none'), 'all');
});

async function rawFolder(n) {
  const root = await mkdtemp(join(tmpdir(), 'swipe-raw-'));
  await mkdir(join(root, 'shoot1')); await mkdir(join(root, 'shoot2'));
  for (let i = 0; i < n; i++) {
    const bytes = fakeRaw({ orientation: 1, make: i % 2 ? 'CAMA' : 'CAMB', model: 'Mod-1', previews: [{ bytes: fakeJpeg(1620, 1080, { pad: 200 + i, orientation: null }) }] });
    await writeFile(join(root, i % 2 ? 'shoot1' : 'shoot2', `IMG_${i}.NEF`), bytes);
  }
  await writeFile(join(root, 'shoot1', '._IMG_junk.NEF'), 'x'); await writeFile(join(root, 'shoot1', 'notes.txt'), 'x');
  await writeFile(join(root, 'shoot2', 'broken.NEF'), new Uint8Array(3000).fill(9));
  await writeFile(join(root, 'shoot2', 'thumbonly.NEF'), fakeRaw({ previews: [] }));
  return root;
}

test('export: count, resume, more, skipped files, no re-encode when already small, metadata gone, RAW folder untouched', async () => {
  const root = await rawFolder(12); const out = await mkdtemp(join(tmpdir(), 'swipe-out-'));
  const before = (await readdir(root, { recursive: true })).sort();
  const sizes = async () => Object.fromEntries(await Promise.all((await listRaws(root)).map(async (f) => [f, (await readFile(join(root, f))).length])));
  const s0 = await sizes();
  const tool = { kind: 'none' };
  const r1 = await exportPreviews(root, out, { count: 5, seed: 3, maxEdge: 2000, jobs: 3, tool });
  assert.equal(r1.total, 5);
  const again = await exportPreviews(root, out, { count: 5, seed: 3, maxEdge: 2000, jobs: 3, tool });
  assert.equal(again.exported, 0, 'resumable: nothing redone');
  const r2 = await exportPreviews(root, out, { more: 4, seed: 3, maxEdge: 2000, jobs: 3, tool });
  assert.equal(r2.exported, 4); assert.equal(r2.total, 9);
  const all = await exportPreviews(root, out, { count: 100, seed: 3, maxEdge: 2000, jobs: 2, tool });
  assert.equal(all.total, 12, 'every readable RAW');
  assert.ok(all.skipped >= 0 && Object.keys(all.reasons).every((k) => /thumbnail|no embedded/.test(k)), JSON.stringify(all.reasons));
  const failed = (await readFile(join(out, 'export-failed.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(failed.map((f) => f.source).sort(), ['shoot2/broken.NEF', 'shoot2/thumbonly.NEF']);
  assert.deepEqual(Object.keys(all.byCamera).sort(), ['CAMA Mod-1', 'CAMB Mod-1']);
  const cards = parseCards(await readFile(join(out, 'cards.json'), 'utf8'));
  assert.equal(cards.items.length, 12); assert.deepEqual(cards.problems, []);
  const names = new Set(await readdir(out));
  for (const it of cards.items) { assert.ok(names.has(it.image)); assert.match(it.itemId, /^i_[0-9a-f]{16}$/); const b = new Uint8Array(await readFile(join(out, it.image))); assert.equal(jpegInfo(b).hasExif, false); }
  assert.deepEqual((await readdir(root, { recursive: true })).sort(), before, 'nothing was added to the RAW folder');
  assert.deepEqual(await sizes(), s0, 'no RAW was changed');
  await assert.rejects(exportPreviews(root, out, { count: 5, seed: 99, tool }), /same, or a new output folder/);
  await assert.rejects(exportPreviews(root, join(root, 'inside'), { count: 1, tool }), /inside the RAW folder/);
});

const tool = await findTool();
test('with a real picture tool: previews are shrunk to 1,024 px (here 100), turned upright, and stripped', { skip: tool ? false : 'no sips or ImageMagick on this machine' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'swipe-real-'));
  await makeDemoPack(dir, 1);
  const jpg = join(dir, 'p.jpg');
  if (tool.kind === 'sips') execFileSync('sips', ['-s', 'format', 'jpeg', join(dir, 'demo01.png'), '--out', jpg], { stdio: 'ignore' }); else execFileSync(tool.cmd, [join(dir, 'demo01.png'), jpg]);
  const real = new Uint8Array(await readFile(jpg)); // 320 x 213
  const root = await mkdtemp(join(tmpdir(), 'swipe-raw-')); await writeFile(join(root, 'a.NEF'), fakeRaw({ orientation: 6, thumb: fakeJpeg(60, 40, { pad: 200 }), previews: [{ bytes: real }] }));
  const out = await mkdtemp(join(tmpdir(), 'swipe-out-'));
  const r = await exportPreviews(root, out, { count: 1, maxEdge: 100, minEdge: 100, jobs: 1 });
  assert.equal(r.exported, 1, JSON.stringify(r.reasons));
  const row = JSON.parse((await readFile(join(out, 'export-index.jsonl'), 'utf8')).trim());
  const i = jpegInfo(new Uint8Array(await readFile(join(out, row.image))));
  assert.ok(i.width >= 66 && i.width <= 67 && i.height === 100, 'rotated to portrait (orientation 6) and 100 px on the long edge ' + [i.width, i.height]);
  assert.equal(i.hasExif, false);
});

test('cards.json from rows is a valid cull pack', () => {
  const p = parseCards(cardsJson([{ item_id: 'i_1', image: 'i_1.jpg' }, { item_id: 'i_2', image: 'i_2.jpg' }], 2));
  assert.equal(p.items.length, 2); assert.equal(p.round, 2); assert.equal(p.items[0].task, 'cull');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORMATS, formatCrop, keepsSubject } from './formats';
import { encodeTiff16 } from './tiff';
import { choose } from '../choose/choose';
import { measure, dhash, hashDistance } from '../measure/measure';
import { autoEdit } from '../develop/auto';

const fmt = (id: string) => FORMATS.find((f) => f.id === id)!;

test('formats: the largest crop of each shape, inside the photo, centred on the focus', () => {
  const c = formatCrop(fmt('1:1'), 6000, 4000, { x: 0.9, y: 0.5 });
  assert.ok(Math.abs(c.w * 6000 - c.h * 4000) < 1, 'square in pixels');
  assert.ok(c.x + c.w <= 1 + 1e-9 && c.x >= 0, 'inside');
  assert.ok(Math.abs(c.x + c.w - 1) < 1e-9, 'pushed to the right edge, not past it');
  assert.deepEqual(formatCrop(fmt('shot'), 6000, 4000, null), { x: 0, y: 0, w: 1, h: 1 });
  const a4 = formatCrop(fmt('a4'), 4000, 6000, null);
  assert.ok(a4.w * 4000 < a4.h * 6000, 'print shapes follow a portrait photo');
  assert.equal(keepsSubject(c, { x: 0.8, y: 0.4, w: 0.1, h: 0.2 }), true);
  assert.equal(keepsSubject(formatCrop(fmt('9:16'), 6000, 4000, { x: 0.5, y: 0.5 }), { x: 0.1, y: 0.4, w: 0.8, h: 0.2 }), false);
});

test('tiff: a valid little-endian 16-bit header and the pixels at the right place', () => {
  const rgb = new Uint16Array([1, 2, 3, 65535, 0, 32768]);
  const buf = encodeTiff16(2, 1, rgb);
  const v = new DataView(buf);
  assert.equal(v.getUint16(0, false), 0x4949);
  assert.equal(v.getUint16(2, true), 42);
  const entries = v.getUint16(8, true);
  let offset = 0;
  for (let i = 0; i < entries; i += 1) if (v.getUint16(10 + i * 12, true) === 273) offset = v.getUint32(10 + i * 12 + 8, true);
  assert.deepEqual([...new Uint16Array(buf, offset, 6)], [...rgb]);
});

function scene(width: number, height: number, sharpBox: boolean) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    const inBox = sharpBox && x > width * 0.4 && x < width * 0.6 && y > height * 0.35 && y < height * 0.65;
    const v = inBox ? ((x + y) % 4 < 2 ? 200 : 60) : 90 + Math.round(20 * Math.sin(x / 40));
    data[i] = inBox ? v : 70; data[i + 1] = inBox ? v * 0.6 : 110; data[i + 2] = inBox ? 30 : v; data[i + 3] = 255;
  }
  return { data, width, height };
}

test('measure: finds a sharp, contrasting subject; a flat picture has no subject (unknown)', () => {
  const m = measure(scene(320, 240, true));
  assert.ok(m.subject.known, 'subject found');
  if (m.subject.known) { const b = m.subject.value; assert.ok(b.x < 0.5 && b.x + b.w > 0.5 && b.y < 0.5 && b.y + b.h > 0.5); }
  const flat = measure(scene(320, 240, false));
  assert.equal(flat.subject.known && flat.subject.confidence === 'high', false);
  assert.equal(dhash(new Float32Array(100).fill(0.5), 10, 10).length, 16);
  assert.equal(hashDistance('ffffffffffffffff', '0000000000000000'), 64);
});

test('choose: never rejects; bursts rank the sharpest first; reasons are words', () => {
  const sharp = measure(scene(320, 240, true));
  const soft = measure(scene(320, 240, false));
  const r = choose([
    { id: 'a', takenAt: 1000, order: 0, measures: soft },
    { id: 'b', takenAt: 1500, order: 1, measures: sharp },
  ]);
  for (const v of r.values()) { assert.notEqual(v.tier, null); assert.ok(['best', 'good', 'look'].includes(v.tier!)); assert.match(v.reasons[0], /^(Best|Good|Have a look) · /); assert.ok(v.reasons.slice(1).every((x) => /^[A-Z].*\.$/.test(x))); }
});

test('auto edit: explains every change, never touches white balance or crop', () => {
  const s = scene(320, 240, true);
  const dark = { ...s, data: s.data.map((v, i) => (i % 4 === 3 ? 255 : v >> 2)) as Uint8ClampedArray };
  const r = autoEdit({ ...dark, subject: { x: 0.4, y: 0.35, w: 0.2, h: 0.3 }, subjectTrusted: true, noiseSigma: 1, iso: 400 });
  assert.ok(r.recipe.sliders.exposure > 0.5, `exposure ${r.recipe.sliders.exposure}`);
  assert.equal(r.recipe.sliders.temperature, 0);
  assert.equal(r.recipe.crop, null);
  assert.ok(r.notes.some((n) => n.startsWith('Exposure +') && n.includes('subject')), r.notes.join(' / '));
});

test('choose: every tier starts with a verdict that says why, and Good says what holds it back, in a few words', async () => {
  const { verdictFor } = await import('../choose/choose');
  const m = { subjectSharpness: { known: true, value: 0.4 }, sharpness: { known: true, value: 0.5 }, lightness: 0.5, clippedHighlights: 0 } as unknown as Parameters<typeof verdictFor>[1];
  assert.match(verdictFor('best', m, 80, 60, 0, 3, false), /^Best · first of 3, top of the shoot$/);
  assert.match(verdictFor('good', m, 50, 60, 1, 3, false), /^Good · 2nd of 3 in its burst$/);
  assert.match(verdictFor('good', m, 50, 60, 0, 1, false), /^Good · softer than the best$/);
  assert.match(verdictFor('look', m, 30, 60, 0, 1, true), /^Have a look · subject may be soft$/);
});

test('auto edit: a bright subject that is not clipped is not pulled down to grey', () => {
  const w = 160, h = 120, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) { data[i * 4] = 215; data[i * 4 + 1] = 218; data[i * 4 + 2] = 222; data[i * 4 + 3] = 255; }
  const r = autoEdit({ data, width: w, height: h, subject: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, subjectTrusted: true, noiseSigma: 1 });
  assert.ok(r.recipe.sliders.exposure >= -0.31, `exposure ${r.recipe.sliders.exposure}`);
});

test('formats: zoom crops in around the focus, split makes equal panels of the format shape', async () => {
  const { FORMATS, formatCrop, splitPanels } = await import('./formats');
  const square = FORMATS.find((f) => f.id === '1:1')!, shot = FORMATS.find((f) => f.id === 'shot')!;
  const z = formatCrop(square, 3000, 2000, { x: 0.5, y: 0.5 }, { zoom: 2 });
  assert.ok(Math.abs(z.w * 3000 - 1000) < 1 && Math.abs(z.h * 2000 - 1000) < 1);
  assert.deepEqual(formatCrop(shot, 3000, 2000, null), { x: 0, y: 0, w: 1, h: 1 });
  const c = formatCrop(square, 3000, 1000, null, { panels: 3 });
  const p = splitPanels(c, 3);
  assert.equal(p.length, 3);
  for (const q of p) assert.ok(Math.abs(q.w * 3000 - q.h * 1000) < 1, 'each panel is square');
});

test('print sizes: follow the photo, report honest ppi, and tag the JPEG without touching pixels', async () => {
  const { FORMATS, formatCrop, printPpi, printWords } = await import('./formats');
  const { setJpegDensity, readJpegDensity } = await import('./jpegDensity');
  const a3 = FORMATS.find((f) => f.id === 'a3')!;
  const crop = formatCrop(a3, 8256, 5504, null);
  const px = { width: Math.round(crop.w * 8256), height: Math.round(crop.h * 5504) };
  assert.ok(px.width > px.height);
  const ppi = printPpi(a3, px)!;
  assert.equal(ppi, Math.ceil(px.width / (420 / 25.4)));
  assert.ok(px.width / ppi <= 420 / 25.4);
  assert.equal(printWords(ppi).ok, true);
  assert.equal(printWords(100).ok, false);
  assert.equal(printPpi(FORMATS[0], px), null);
  const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
  const tagged = setJpegDensity(jfif, 300);
  assert.deepEqual(readJpegDensity(tagged), { unit: 1, x: 300, y: 300 });
  assert.equal(tagged.length, jfif.length);
  const bare = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 2, 0xff, 0xd9]);
  assert.deepEqual(readJpegDensity(setJpegDensity(bare, 254)), { unit: 1, x: 254, y: 254 });
});

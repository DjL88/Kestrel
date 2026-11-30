import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { readJpegInfo, writePhotobookPdf, type PhotobookPage } from './pdfPhotobook';
import type { PhotobookPageSize } from './collagePixels';

// Synthetic flat-colour JPEGs made for this test (no real photographs).
const b64 = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));
const RGB_16x12 = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCzRRRXwR9sf//Z');
const RGB_8x8 = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDhqKKK/Sj5I//Z');
const GRAY_4x4 = b64('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/wAALCAAEAAQBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/ACv/2Q==');

/** A small independent PDF reader: checks the xref, every object offset and stream length, and lists pages. */
function parsePdf(bytes: Uint8Array) {
  const s = Buffer.from(bytes).toString('latin1');
  assert.match(s, /^%PDF-1\.4\n/);
  assert.match(s, /%%EOF\n$/);
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)?.[1]);
  assert.equal(s.slice(startxref, startxref + 5), 'xref\n');
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(startxref));
  assert.ok(head);
  const size = Number(head[1]);
  const rows = s.slice(startxref + head[0].length).split('\n').slice(0, size);
  assert.equal(rows[0], '0000000000 65535 f ');
  const objects = new Map<number, string>();
  for (let id = 1; id < size; id++) {
    const m = /^(\d{10}) 00000 n $/.exec(rows[id]);
    assert.ok(m, `xref row ${id}`);
    const offset = Number(m[1]);
    assert.equal(s.slice(offset, offset + `${id} 0 obj\n`.length), `${id} 0 obj\n`, `object ${id} sits at its xref offset`);
    const dictEnd = s.indexOf('\nendobj\n', offset);
    let body = s.slice(offset, dictEnd);
    const len = /\/Length (\d+) >>\nstream\n/.exec(body);
    if (len) {
      const dataStart = offset + body.indexOf('stream\n') + 7;
      const dataEnd = dataStart + Number(len[1]);
      assert.equal(s.slice(dataEnd, dataEnd + 10), '\nendstream', `stream ${id} has its declared length`);
      body = s.slice(offset, dataStart) + '[' + Number(len[1]) + ' bytes]';
    }
    objects.set(id, body);
  }
  const trailer = /trailer\n<< \/Size (\d+) \/Root (\d+) 0 R >>/.exec(s);
  assert.ok(trailer);
  assert.equal(Number(trailer[1]), size);
  const catalog = objects.get(Number(trailer[2]))!;
  const pagesRef = Number(/\/Pages (\d+) 0 R/.exec(catalog)![1]);
  const pagesObj = objects.get(pagesRef)!;
  const kids = [...pagesObj.slice(pagesObj.indexOf('/Kids')).matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  const count = Number(/\/Count (\d+)/.exec(pagesObj)![1]);
  const boxes = (body: string, name: string) => /\[([^\]]+)\]/.exec(body.slice(body.indexOf('/' + name)))![1].split(' ').map(Number);
  const pages = kids.map((id) => {
    const body = objects.get(id)!;
    assert.match(body, /\/Type \/Page\b/);
    return { media: boxes(body, 'MediaBox'), bleed: boxes(body, 'BleedBox'), trim: boxes(body, 'TrimBox'), body };
  });
  const images = [...objects.values()].filter((b) => b.includes('/Subtype /Image')).map((b) => ({
    width: Number(/\/Width (\d+)/.exec(b)![1]), height: Number(/\/Height (\d+)/.exec(b)![1]), filter: /\/Filter \/(\w+)/.exec(b)![1],
    colour: /\/ColorSpace \/(\w+)/.exec(b)![1], length: Number(/\/Length (\d+)/.exec(b)![1]),
  }));
  return { count, pages, images, objects };
}

test('the synthetic JPEG headers read back their true size and channels', () => {
  assert.deepEqual([readJpegInfo(RGB_16x12).width, readJpegInfo(RGB_16x12).height, readJpegInfo(RGB_16x12).components], [16, 12, 3]);
  assert.equal(readJpegInfo(GRAY_4x4).components, 1);
  assert.throws(() => readJpegInfo(new Uint8Array([1, 2, 3, 4])), /photobook\.jpeg\.notJpeg/);
  assert.throws(() => readJpegInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])), /photobook\.jpeg\.noFrameHeader/);
});

test('three-page A4 photobook with 3 mm bleed parses back: xref, page count, boxes, images at real size', () => {
  const pages: PhotobookPage[] = [
    { backgroundColour: '#ffffff', gap: 2, frames: [{ x: 0, y: 0, w: 50, h: 100, image: { jpeg: RGB_16x12 } }, { x: 50, y: 0, w: 50, h: 100, image: { jpeg: RGB_8x8 } }] },
    { backgroundColour: '#202020', backgroundImage: { jpeg: RGB_8x8 }, frames: [{ x: 10, y: 10, w: 80, h: 80, image: { jpeg: GRAY_4x4 }, zoom: 2, panX: 0.5 }] },
    { backgroundColour: '#336699', frames: [{ x: 10, y: 10, w: 30, h: 30, image: null }] },
  ];
  const out = writePhotobookPdf(pages, { size: 'a4', bleedMm: 3 });
  if (process.env.KESTREL_PHOTOBOOK_OUT) writeFileSync(process.env.KESTREL_PHOTOBOOK_OUT, out.bytes);
  const pdf = parsePdf(out.bytes);
  assert.equal(pdf.count, 3);
  assert.equal(pdf.pages.length, 3);
  const mm = (v: number) => Math.round(v * 25.4 / 72 * 100) / 100;
  for (const p of pdf.pages) {
    assert.deepEqual(p.media.map(mm), [0, 0, 216, 303]);
    assert.deepEqual(p.bleed, p.media);
    assert.deepEqual(p.trim.map(mm), [3, 3, 213, 300]);
  }
  // Each distinct JPEG stored once, unchanged, at its own pixel size.
  assert.equal(out.imageCount, 3);
  assert.deepEqual(pdf.images.map((i) => [i.width, i.height, i.filter, i.colour, i.length]).sort(), [
    [16, 12, 'DCTDecode', 'DeviceRGB', RGB_16x12.length], [4, 4, 'DCTDecode', 'DeviceGray', GRAY_4x4.length], [8, 8, 'DCTDecode', 'DeviceRGB', RGB_8x8.length],
  ].sort());
  assert.ok(Buffer.from(out.bytes).includes(Buffer.from(RGB_16x12)), 'JPEG bytes embedded verbatim');
  // Tiny images in big frames: every frame warned, background reported but not warned.
  assert.deepEqual(out.warnings.map((w) => [w.page, w.frame, w.key]), [[1, 1, 'photobook.frame.upsized'], [1, 2, 'photobook.frame.upsized'], [2, 1, 'photobook.frame.upsized']]);
  assert.equal(out.reports[1].length, 2);
  // With a gap, frames sit inside the trim; the content stream draws each image clipped to its frame.
  assert.match(Buffer.from(out.bytes).toString('latin1'), /re W n [\d.]+ 0 0 [\d.]+ [\d.]+ [\d.-]+ cm \/Im\d Do Q/);
});

test('every offered page size and the frame clip into bleed', () => {
  const sizes: [PhotobookPageSize, number, number][] = [['a4', 210, 297], ['a3', 297, 420], ['20x20cm', 200, 200], ['30x30cm', 300, 300], ['8x10in', 203.2, 254]];
  for (const [size, w, h] of sizes) {
    const out = writePhotobookPdf([{ backgroundColour: '#ffffff', frames: [{ x: 0, y: 0, w: 100, h: 100, image: { jpeg: RGB_8x8 } }] }], { size });
    const pdf = parsePdf(out.bytes);
    assert.deepEqual(pdf.pages[0].media.map((v) => Math.round(v * 25.4 / 72 * 10) / 10), [0, 0, w, h], size);
    assert.equal(pdf.count, 1);
  }
  const bled = writePhotobookPdf([{ backgroundColour: '#ffffff', frames: [{ x: 0, y: 0, w: 100, h: 100, image: { jpeg: RGB_8x8 } }] }], { size: '20x20cm', bleedMm: 3 });
  const content = Buffer.from(bled.bytes).toString('latin1');
  assert.match(content, /q 0 0 583\.937 583\.937 re W n/, 'a full-page frame clips to the whole bleed box');
});

test('refuses inputs that cannot make a valid file, with keys', () => {
  const frame = { x: 0, y: 0, w: 50, h: 50, image: { jpeg: RGB_8x8 } };
  assert.throws(() => writePhotobookPdf([], { size: 'a4' }), /photobook\.pageCount/);
  assert.throws(() => writePhotobookPdf([{ backgroundColour: '#fff', frames: [] }], { size: 'a4' }), /photobook\.page\.badColour/);
  assert.throws(() => writePhotobookPdf([{ backgroundColour: '#ffffff', frames: [{ ...frame, x: 60 }] }], { size: 'a4' }), /photobook\.frame\.outsidePage/);
  assert.throws(() => writePhotobookPdf([{ backgroundColour: '#ffffff', frames: [frame] }], { size: 'a4', bleedMm: 11 }), /photobook\.bleed/);
  assert.throws(() => writePhotobookPdf([{ backgroundColour: '#ffffff', frames: [{ ...frame, image: { jpeg: new Uint8Array([0, 1]) } }] }], { size: 'a4' }), /photobook\.jpeg\.notJpeg/);
});

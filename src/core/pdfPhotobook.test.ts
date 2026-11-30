import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { displayedJpegSize, readJpegInfo, writePhotobookPdf, type PhotobookPage } from './pdfPhotobook';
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

/** Insert a synthetic APP1 Exif segment (one IFD0 entry: Orientation) straight after SOI. */
function withOrientation(jpeg: Uint8Array, orientation: number, littleEndian = true): Uint8Array {
  const tiff = new Uint8Array(26);
  const v = new DataView(tiff.buffer);
  tiff.set(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]);
  v.setUint16(2, 42, littleEndian); v.setUint32(4, 8, littleEndian); v.setUint16(8, 1, littleEndian);
  v.setUint16(10, 0x0112, littleEndian); v.setUint16(12, 3, littleEndian); v.setUint32(14, 1, littleEndian); v.setUint16(18, orientation, littleEndian);
  const body = [...Buffer.from('Exif\0\0', 'latin1'), ...tiff];
  const len = body.length + 2;
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...body, ...jpeg.subarray(2)]);
}
/** Header-only copy with a different SOF0 size, for the pixel arithmetic (the writer reads the header, never decodes). */
function withHeaderSize(jpeg: Uint8Array, width: number, height: number): Uint8Array {
  const out = Uint8Array.from(jpeg);
  const at = Buffer.from(out).indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(at > 0);
  out[at + 5] = height >> 8; out[at + 6] = height & 0xff; out[at + 7] = width >> 8; out[at + 8] = width & 0xff;
  return out;
}

test('EXIF Orientation is read from APP1 in both byte orders; absent or out of range reads as 1', () => {
  assert.equal(readJpegInfo(RGB_16x12).orientation, 1);
  assert.equal(readJpegInfo(withOrientation(RGB_16x12, 6)).orientation, 6);
  assert.equal(readJpegInfo(withOrientation(RGB_16x12, 8, false)).orientation, 8);
  assert.equal(readJpegInfo(withOrientation(RGB_16x12, 9)).orientation, 1);
  const info = readJpegInfo(withOrientation(RGB_16x12, 6));
  assert.deepEqual([info.width, info.height], [16, 12], 'stored size is unchanged');
  assert.deepEqual(displayedJpegSize(info), { width: 12, height: 16 });
});

test('rotated JPEGs (Orientation 6 and 8) are placed upright, cover the frame, and are judged on their shown size', () => {
  // A portrait frame on a 20 × 20 cm page: 100 × 200 mm. The 16 × 12 stored photo shows as 12 × 16 portrait.
  const place = (jpeg: Uint8Array) => {
    const out = writePhotobookPdf([{ backgroundColour: '#ffffff', frames: [{ x: 0, y: 0, w: 50, h: 100, image: { jpeg } }] }], { size: '20x20cm' });
    const m = /re W n ([-\d. ]+) cm \/Im0 Do Q/.exec(Buffer.from(out.bytes).toString('latin1'));
    assert.ok(m);
    const [a, b, c, d, e, f] = m[1].trim().split(' ').map(Number);
    const at = (u: number, v: number) => [a * u + c * v + e, b * u + d * v + f];
    const corners = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
    const bbox = { left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
    return { out, matrix: [a, b, c, d], bbox, storedTopLeft: at(0, 1), storedTopRight: at(1, 1) };
  };
  const frameW = 100 * 72 / 25.4, frameH = 200 * 72 / 25.4;
  const near = (x: number, y: number) => Math.abs(x - y) < 0.01;

  const plain = place(RGB_16x12);
  assert.ok(plain.matrix[0] > 0 && plain.matrix[3] > 0 && plain.matrix[1] === 0 && plain.matrix[2] === 0);
  assert.ok(near((plain.bbox.right - plain.bbox.left) / (plain.bbox.top - plain.bbox.bottom), 16 / 12), 'no tag: drawn landscape as stored');

  for (const [orientation, topLeftAt, topRightAt] of [[6, 'top-right', 'bottom-right'], [8, 'bottom-left', 'top-left']] as const) {
    const r = place(withOrientation(RGB_16x12, orientation));
    const w = r.bbox.right - r.bbox.left, h = r.bbox.top - r.bbox.bottom;
    assert.ok(near(w / h, 12 / 16), `orientation ${orientation}: drawn portrait (${w} × ${h})`);
    assert.ok(r.bbox.left <= 1e-3 && r.bbox.right >= frameW - 1e-3 && r.bbox.bottom <= 1e-3 && r.bbox.top >= frameH - 1e-3, 'covers the frame');
    const corner = (p: number[]) => `${near(p[1], r.bbox.top) ? 'top' : near(p[1], r.bbox.bottom) ? 'bottom' : '?'}-${near(p[0], r.bbox.left) ? 'left' : near(p[0], r.bbox.right) ? 'right' : '?'}`;
    assert.equal(corner(r.storedTopLeft), topLeftAt, `orientation ${orientation}: stored top-left corner`);
    assert.equal(corner(r.storedTopRight), topRightAt, `orientation ${orientation}: stored top-right corner`);
    assert.deepEqual(r.out.reports[0][0].sourcePx, { width: 12, height: 16 });
    assert.ok(Buffer.from(r.out.bytes).includes(Buffer.from(withOrientation(RGB_16x12, orientation))), 'bytes still embedded verbatim');
  }
});

test('a frame that runs into the bleed is judged at the size drawn, bleed included', () => {
  // 2363 px across 200 mm is 300.1 ppi; across the 206 mm drawn with 3 mm bleed it is 291.3 ppi, so it must warn.
  const jpeg = withHeaderSize(RGB_8x8, 2363, 2363);
  const page = (): PhotobookPage[] => [{ backgroundColour: '#ffffff', frames: [{ x: 0, y: 0, w: 100, h: 100, image: { jpeg } }] }];
  const noBleed = writePhotobookPdf(page(), { size: '20x20cm' });
  assert.equal(noBleed.reports[0][0].effectivePpi, 300.1);
  assert.deepEqual(noBleed.warnings, []);
  const bled = writePhotobookPdf(page(), { size: '20x20cm', bleedMm: 3 });
  const report = bled.reports[0][0];
  assert.ok(Math.abs(report.frameMm.width - 206) < 1e-6 && Math.abs(report.frameMm.height - 206) < 1e-6);
  assert.equal(report.effectivePpi, 291.3);
  assert.equal(report.status, 'collage.pixels.upsized');
  assert.deepEqual(bled.warnings.map((w) => [w.page, w.frame, w.key, w.effectivePpi]), [[1, 1, 'photobook.frame.upsized', 291.3]]);
  // A frame inside the trim (gap) does not touch the bleed, so its size is unchanged.
  const inset = writePhotobookPdf([{ backgroundColour: '#ffffff', frames: [{ x: 10, y: 10, w: 50, h: 50, image: { jpeg } }] }], { size: '20x20cm', bleedMm: 3 });
  assert.ok(Math.abs(inset.reports[0][0].frameMm.width - 100) < 1e-6);
});

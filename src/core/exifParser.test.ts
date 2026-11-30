import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractEmbeddedJpegFromRawBuffer,
  formatAperture,
  formatCameraLabel,
  formatFocalLength,
  formatShutterSpeed,
  isNikonEmbeddedPreviewFile,
  validExifPositiveNumber,
  validExifDimension,
  validExifIso,
  validExifCaptureTimestamp,
  readEmbeddedRating,
} from './exifParser';

test('EXIF formatting returns blank strings when values are missing', () => {
  assert.equal(formatShutterSpeed(undefined), '');
  assert.equal(formatAperture(undefined), '');
  assert.equal(formatFocalLength(undefined), '');
  assert.equal(formatCameraLabel(undefined, undefined), undefined);
});

test('EXIF formatting formats Nikon settings accurately', () => {
  assert.equal(formatShutterSpeed(1 / 2500), '1/2500s');
  assert.equal(formatShutterSpeed(0.5), '0.5s');
  assert.equal(formatAperture(5.6), 'f/5.6');
  assert.equal(formatAperture(4), 'f/4');
  assert.equal(formatFocalLength(600), '600mm');
  assert.equal(formatCameraLabel('NIKON CORPORATION', 'NIKON Z 8'), 'NIKON Z 8');
  assert.equal(formatCameraLabel('Nikon', 'Z 5II'), 'Nikon Z 5II');
});

test('corrupt EXIF shutter speeds cannot produce unsafe or infinite fractions', () => {
  assert.equal(formatShutterSpeed(Number.MIN_VALUE), '');
  assert.equal(formatShutterSpeed(1e-20), '');
  assert.equal(formatShutterSpeed(1 / 2500), '1/2500s');
  assert.equal(formatShutterSpeed(0.5), '0.5s');
});

test('extractEmbeddedJpegFromRawBuffer finds largest embedded JPEG preview stream', () => {
  const bytes = new Uint8Array(6000);
  // Fake NEF header bytes
  bytes[0] = 0x4d;
  bytes[1] = 0x4d;
  // Embedded preview JPEG starting at offset 100, length 5000 (> 4096 threshold)
  bytes[100] = 0xff;
  bytes[101] = 0xd8;
  bytes[102] = 0xff;
  bytes[103] = 0xe1; // APP1 is a valid marker after SOI
  bytes[5098] = 0xff;
  bytes[5099] = 0xd9;

  const extracted = extractEmbeddedJpegFromRawBuffer(bytes.buffer);
  assert.ok(extracted !== null);
  assert.equal(extracted.isEmbeddedPreviewOnly, true);
  assert.equal(extracted.bytes.length, 5000);
  assert.equal(extracted.bytes[0], 0xff);
  assert.equal(extracted.bytes[1], 0xd8);
});

test('NEF preview scan ignores invalid SOI marker candidates', () => {
  for (const marker of [0x00, 0xff, 0xd8, 0xd9]) {
    const bytes = new Uint8Array(5200);
    bytes.set([0xff, 0xd8, 0xff, marker], 100);
    bytes.set([0xff, 0xd9], 5098);
    assert.equal(extractEmbeddedJpegFromRawBuffer(bytes.buffer), null, `marker ${marker.toString(16)}`);
  }
  const bytes = new Uint8Array(5200);
  bytes.set([0xff, 0xd8, 0xff, 0xe1], 100);
  bytes.set([0xff, 0xd9], 5098);
  assert.equal(extractEmbeddedJpegFromRawBuffer(bytes.buffer)?.bytes.length, 5000);
});

test('embedded XMP ratings and reject flags are parsed from a JPEG segment', async () => {
  const { parseImageExif } = await import('./exifParser');
  function jpeg(rating: number): Blob {
    const xml = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      `<rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="${rating}"/></rdf:RDF></x:xmpmeta>`;
    const packet = Buffer.from('http://ns.adobe.com/xap/1.0/\0' + xml);
    const segmentSize = packet.length + 2;
    const bytes = Buffer.concat([Buffer.from([255, 216, 255, 225, segmentSize >> 8, segmentSize & 255]), packet, Buffer.from([255, 217])]);
    // exifr uses a byte reader in Node instead of the browser Blob reader.
    return bytes as unknown as Blob;
  }
  assert.equal((await parseImageExif(jpeg(4), 'rating.jpg')).rating, 4);
  const rejected = await parseImageExif(jpeg(-1), 'rejected.jpg');
  assert.equal(rejected.rating, undefined);
  assert.equal(rejected.rejectedByMetadata, true);
});

test('a JPEG given as a Blob where there is no FileReader (Node: the calibration kit) still has its capture time', async () => {
  const { parseImageExif } = await import('./exifParser');
  const { readFileSync } = await import('node:fs');
  const bytes = readFileSync(new URL('../../tests/fixtures/exif-photo.jpg', import.meta.url));
  const meta = await parseImageExif(new Blob([bytes]), 'DSC_0007.jpg');
  assert.equal(typeof meta.capturedAtMs, 'number', 'one untimed JPEG used to put a whole shoot back into file order');
});

test('Nikon NEF and NRW filenames share the embedded-preview route', () => {
  assert.equal(isNikonEmbeddedPreviewFile('Z8_0001.NEF'), true);
  assert.equal(isNikonEmbeddedPreviewFile('COOLPIX_0001.nrw'), true);
  assert.equal(isNikonEmbeddedPreviewFile('photo.nef.jpg'), false);
  assert.equal(isNikonEmbeddedPreviewFile('photo.jpg'), false);
  assert.equal(isNikonEmbeddedPreviewFile('photo.dng'), false);
});

test('NRW metadata never claims full RAW decoding, including parse failure', async () => {
  const { parseImageExif } = await import('./exifParser');
  const metadata = await parseImageExif(new Blob([new Uint8Array(8)]), 'NIKON.NRW');
  assert.equal(metadata.formatLabel, 'NRW RAW');
  assert.equal(metadata.isEmbeddedPreviewOnly, true);
});

test('rejects corrupt numeric EXIF values instead of displaying impossible camera settings', () => {
  for (const invalid of [NaN, Infinity, -Infinity, 0, -1, '8256', null, undefined]) {
    assert.equal(validExifPositiveNumber(invalid), undefined);
    assert.equal(validExifDimension(invalid), undefined);
  }
  assert.equal(validExifPositiveNumber(5.6), 5.6);
  assert.equal(validExifPositiveNumber(8256), 8256);
  assert.equal(validExifDimension(8256), 8256);
  assert.equal(validExifDimension(5504), 5504);
  assert.equal(validExifDimension(8256.5), undefined);
  assert.equal(validExifDimension(65_535), 65_535);
  for (const corrupt of [65_536, 100_000, Number.MAX_SAFE_INTEGER]) {
    assert.equal(validExifDimension(corrupt), undefined, `oversized EXIF axis ${corrupt}`);
  }
  assert.equal(validExifDimension(Number.MAX_SAFE_INTEGER + 1), undefined);
  assert.equal(formatFocalLength(Infinity), '');
});


test('malformed camera make/model values do not crash EXIF formatting', () => {
  assert.equal(formatCameraLabel({ invalid: true }, 'NIKON Z 8'), 'NIKON Z 8');
  assert.equal(formatCameraLabel('NIKON CORPORATION', ['Z 5II']), 'NIKON CORPORATION');
  assert.equal(formatCameraLabel(123, null), undefined);
  assert.equal(formatCameraLabel('  Nikon  ', '  Z 5II  '), 'Nikon Z 5II');
});

test('Nikon camera identity ignores TIFF NUL terminators and control bytes', () => {
  assert.equal(formatCameraLabel('NIKON CORPORATION\0', 'NIKON Z 8\0'), 'NIKON Z 8');
  assert.equal(formatCameraLabel('Nikon\t', 'Z 5II\n'), 'Nikon Z 5II');
  assert.equal(formatCameraLabel('\0\n', '\0'), undefined);
});

test('capture timestamp falls back when DateTimeOriginal is malformed', () => {
  const original = new Date('2026-11-15T10:00:00Z');
  const created = new Date('2026-11-15T10:01:00Z');
  assert.equal(validExifCaptureTimestamp(original, created), original.getTime());
  assert.equal(validExifCaptureTimestamp(new Date(NaN), created), created.getTime());
  assert.equal(validExifCaptureTimestamp('invalid', created), created.getTime());
  assert.equal(validExifCaptureTimestamp(undefined, created), created.getTime());
  assert.equal(validExifCaptureTimestamp(new Date(NaN), 'invalid'), undefined);
});

test('malformed XMP rating falls back to TIFF without overriding valid XMP decisions', () => {
  assert.deepEqual(readEmbeddedRating('not-a-rating', 4), { rating: 4 });
  assert.deepEqual(readEmbeddedRating(9, '3'), { rating: 3 });
  assert.deepEqual(readEmbeddedRating(undefined, -1), { rejectedByMetadata: true });
  assert.deepEqual(readEmbeddedRating(-1, 5), { rejectedByMetadata: true });
  assert.deepEqual(readEmbeddedRating(2, 5), { rating: 2 });
  assert.deepEqual(readEmbeddedRating('invalid', 8), {});
});


test('Nikon ISO metadata rejects fractional, unsafe and non-numeric values', () => {
  for (const invalid of [NaN, Infinity, -Infinity, 0, -1, 640.5, '640', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validExifIso(invalid), undefined);
  }
  assert.equal(validExifIso(64), 64);
  assert.equal(validExifIso(6400), 6400);
  assert.equal(validExifIso(102400), 102400);
});

test('a RAW thumbnail directory never sets the photo size, and quarter-turn orientations swap it', async () => {
  const { recordedDimensions, isQuarterTurn } = await import('./exifParser.ts');
  // A Nikon NEF's first directory is a 160 × 120 reduced-resolution thumbnail: a 4:3 shape for a 3:2 sensor.
  assert.deepEqual(recordedDimensions({ SubfileType: 1, ImageWidth: 160, ImageHeight: 120 }, undefined, true), {});
  // A DNG whose first directory is the full-resolution image is believed, turned by its orientation.
  assert.deepEqual(recordedDimensions({ SubfileType: 0, ImageWidth: 96, ImageHeight: 64, Orientation: 'Rotate 90 CW' }, undefined, true), { width: 64, height: 96 });
  // EXIF pixel dimensions win over the first directory; a JPEG's directory size is kept.
  assert.deepEqual(recordedDimensions({ ImageWidth: 160, ImageHeight: 120 }, { ExifImageWidth: 6000, ExifImageHeight: 4000 }, true), { width: 6000, height: 4000 });
  assert.deepEqual(recordedDimensions({ SubfileType: 1, ImageWidth: 300, ImageHeight: 200 }, undefined, false), { width: 300, height: 200 });
  assert.equal(isQuarterTurn(6), true);
  assert.equal(isQuarterTurn(3), false);
  assert.equal(isQuarterTurn('Mirror horizontal and rotate 270 CW'), true);
  assert.equal(isQuarterTurn('Rotate 180'), false);
});

test('a Nikon Z 8 NEF names its lens (CC0 sample; skipped when the samples are not fetched)', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const sample = new URL('../../raw-samples/Nikon_Z8_high_efficiency_low.NEF', import.meta.url);
  if (!existsSync(sample)) return;
  const head = readFileSync(sample).subarray(0, 1024 * 1024);
  const { parseImageExif } = await import('./exifParser');
  const metadata = await parseImageExif(new Blob([head]), 'Nikon_Z8_high_efficiency_low.NEF');
  assert.equal(metadata.lens, 'NIKKOR Z 14-24mm f/2.8 S', 'read from the same 1 MiB head the import reads');
  assert.equal(metadata.formatLabel, 'NEF RAW');
});

// ---- Canon CR3, Fujifilm RAF and Panasonic RW2: ISO (and camera) from containers exifr does not read itself.

type Entry = [tag: number, type: 3 | 4 | 2 | 5, value: number | string | [number, number]];
/** A little-endian TIFF with one directory (and an optional EXIF directory behind tag 0x8769). `magic` 0x2a or 0x55 (RW2). */
function tiff(ifd0: Entry[], exif: Entry[] = [], magic = 0x2a): Uint8Array<ArrayBuffer> {
  const out: number[] = [0x49, 0x49, magic, 0, 8, 0, 0, 0];
  const dirs: Entry[][] = exif.length ? [[...ifd0, [0x8769, 4, 0]], exif] : [ifd0];
  const dirSize = (d: Entry[]) => 2 + d.length * 12 + 4;
  let extraAt = 8 + dirs.reduce((s, d) => s + dirSize(d), 0);
  const extra: number[] = [];
  const u16 = (a: number[], v: number) => a.push(v & 255, (v >> 8) & 255);
  const u32 = (a: number[], v: number) => a.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  dirs.forEach((d, k) => {
    const sorted = [...d].sort((a, b) => a[0] - b[0]);
    u16(out, sorted.length);
    for (const [tag, type, value] of sorted) {
      u16(out, tag); u16(out, type);
      if (tag === 0x8769) { u32(out, 1); u32(out, 8 + dirSize(dirs[0])); continue; }
      if (type === 2) { const s = `${value}\0`; u32(out, s.length); u32(out, extraAt + extra.length); for (const c of s) extra.push(c.charCodeAt(0)); continue; }
      if (type === 5) { const [n, dd] = value as [number, number]; u32(out, 1); u32(out, extraAt + extra.length); u32(extra, n); u32(extra, dd); continue; }
      u32(out, 1); if (type === 3) { u16(out, value as number); u16(out, 0); } else u32(out, value as number);
    }
    u32(out, 0);
    void k;
  });
  return new Uint8Array([...out, ...extra]);
}
const be32 = (v: number) => [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255];

test('a Fujifilm RAF reads its ISO and camera from the embedded JPEG; the size stays unknown (it is the preview size)', async () => {
  const { parseImageExif } = await import('./exifParser');
  const exifTiff = tiff([[0x10f, 2, 'FUJIFILM'], [0x110, 2, 'X-T5']], [[0x8827, 3, 6400], [0x829a, 5, [1, 250]]]);
  const jpeg = [0xff, 0xd8, 0xff, 0xe1, ...[(exifTiff.length + 8) >> 8, (exifTiff.length + 8) & 255], ...'Exif\0\0'.split('').map((c) => c.charCodeAt(0)), ...exifTiff, 0xff, 0xd9];
  const header = new Uint8Array(160);
  header.set('FUJIFILMCCD-RAW 0201FF383501'.split('').map((c) => c.charCodeAt(0)), 0);
  header.set(be32(160), 84); header.set(be32(jpeg.length), 88);
  const meta = await parseImageExif(new Blob([header, new Uint8Array(jpeg)]), 'DSCF0001.RAF');
  assert.equal(meta.iso, 6400);
  assert.equal(meta.camera, 'FUJIFILM X-T5');
  assert.equal(meta.exposureSeconds, 1 / 250);
  assert.equal(meta.width, undefined);
});

test('a Canon CR3 reads its ISO, camera and capture time from the CMT boxes', async () => {
  const { parseImageExif } = await import('./exifParser');
  const cmt1 = tiff([[0x10f, 2, 'Canon'], [0x110, 2, 'Canon EOS R5']]);
  const cmt2 = tiff([[0x8827, 3, 12800], [0x9003, 2, '2021:05:15 13:03:47'], [0x829d, 5, [56, 10]]]);
  const box = (name: string, body: Uint8Array) => [...be32(body.length + 8), ...name.split('').map((c) => c.charCodeAt(0)), ...body];
  const file = new Uint8Array([...box('ftyp', new Uint8Array([0x63, 0x72, 0x78, 0x20, 0, 0, 0, 1])), ...box('moov', new Uint8Array([...box('CMT1', cmt1), ...box('CMT2', cmt2)]))]);
  const meta = await parseImageExif(new Blob([file]), 'IMG_0001.CR3');
  assert.equal(meta.iso, 12800);
  assert.equal(meta.camera, 'Canon EOS R5');
  assert.equal(meta.apertureF, 5.6);
  const taken = new Date(meta.capturedAtMs!);
  assert.deepEqual([taken.getFullYear(), taken.getMonth(), taken.getDate(), taken.getHours(), taken.getMinutes()], [2021, 4, 15, 13, 3]);
});

test('a Panasonic RW2 reads its ISO from the main directory tag 0x17', async () => {
  const { parseImageExif } = await import('./exifParser');
  const file = tiff([[0x17, 3, 3200], [0x10f, 2, 'Panasonic'], [0x110, 2, 'DC-S5']], [], 0x55);
  const meta = await parseImageExif(new Blob([file]), 'P1000001.RW2');
  assert.equal(meta.iso, 3200);
  assert.equal(meta.camera, 'Panasonic DC-S5');
});

test('CC0 CR3, RAF and RW2 samples read their ISO (skipped when the samples are not fetched)', async () => {
  const { existsSync, readFileSync } = await import('node:fs');
  const { parseImageExif } = await import('./exifParser');
  for (const [name, iso] of [['Canon_EOS_R5_RAW_ISO_100_crop_nodual.CR3', 100], ['DSCF0022.RAF', 125], ['dc-s5_6k4k.RW2', 640]] as const) {
    const sample = new URL(`../../raw-samples/${name}`, import.meta.url);
    if (!existsSync(sample)) continue;
    assert.equal((await parseImageExif(new Blob([readFileSync(sample)]), name)).iso, iso, name);
  }
});

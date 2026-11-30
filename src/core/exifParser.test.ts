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

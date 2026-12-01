import assert from 'node:assert/strict';
import test from 'node:test';
import exifr from 'exifr';
import { encodeJpeg } from './jpegEncode';
import { readColourTag, tagSrgbJpegBytes } from './iccEmbed';
import { exportExifTiff, withExifJpeg } from './exportExif';

const picture = () => {
  const data = new Uint8ClampedArray(24 * 16 * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = (i / 4) % 200; data[i + 1] = 120; data[i + 2] = 60; data[i + 3] = 255; }
  return encodeJpeg({ width: 24, height: 16, data }, 90);
};

const details = {
  camera: 'Nikon Z 8', lens: 'NIKKOR Z 180-600mm f/5.6-6.3 VR', exposureTime: 1 / 2000, fNumber: 6.3, iso: 1600, focalLength: 600,
  capture: { original: '2026:05:14 07:21:09', offsetOriginal: '+01:00' },
};

test('camera details read back exactly as written, with Orientation 1 and no location', async () => {
  const exported = new Date(Date.UTC(2026, 11, 1, 10, 30, 0));
  const jpeg = withExifJpeg(tagSrgbJpegBytes(picture()), exportExifTiff(details, exported));
  const read = await exifr.parse(Buffer.from(jpeg), { tiff: true, exif: true, gps: true, translateValues: false, reviveValues: false });
  assert.equal(read.Model, 'Nikon Z 8');
  assert.equal(read.LensModel, 'NIKKOR Z 180-600mm f/5.6-6.3 VR');
  assert.equal(read.ExposureTime, 1 / 2000);
  assert.equal(read.FNumber, 6.3);
  assert.equal(read.ISO, 1600);
  assert.equal(read.FocalLength, 600);
  assert.equal(read.DateTimeOriginal, '2026:05:14 07:21:09', 'the camera clock as the camera wrote it');
  assert.equal(read.OffsetTimeOriginal, '+01:00');
  assert.equal(read.ModifyDate, '2026:12:01 10:30:00', 'DateTime (0x0132, ModifyDate in exifr): when the export was made');
  assert.equal(read.Orientation, 1, 'exported pixels are upright');
  assert.equal(read.Software, 'InFlight');
  assert.equal(read.latitude, undefined);
  assert.equal(read.GPSLatitude, undefined, 'no location');
  assert.equal(readColourTag(jpeg).kind, 'icc', 'the sRGB profile stays');
});

test('what the original did not say is left out, never guessed', async () => {
  const jpeg = withExifJpeg(picture(), exportExifTiff({ camera: 'Canon EOS R5' }, new Date(0)));
  const read = await exifr.parse(Buffer.from(jpeg), { tiff: true, exif: true, translateValues: false, reviveValues: false });
  assert.equal(read.Model, 'Canon EOS R5');
  for (const tag of ['LensModel', 'ExposureTime', 'FNumber', 'ISO', 'FocalLength', 'DateTimeOriginal', 'OffsetTimeOriginal']) assert.equal(read[tag], undefined, tag);
  // An offset without its date is never written.
  const offsetOnly = withExifJpeg(picture(), exportExifTiff({ capture: { offsetOriginal: '+02:00' } }, new Date(0)));
  const again = await exifr.parse(Buffer.from(offsetOnly), { exif: true, translateValues: false, reviveValues: false });
  assert.equal(again?.OffsetTimeOriginal, undefined);
});

test('the Exif block goes after JFIF, the coded picture is untouched, and a second call adds nothing', () => {
  const plain = picture();
  const tiff = exportExifTiff(details, new Date(0));
  const jpeg = withExifJpeg(plain, tiff);
  assert.deepEqual([...jpeg.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xe0], 'JFIF APP0 stays first');
  const app0End = 2 + 2 + ((plain[4] << 8) | plain[5]);
  assert.deepEqual([...jpeg.subarray(app0End, app0End + 2)], [0xff, 0xe1]);
  assert.deepEqual(jpeg.subarray(app0End + 10 + tiff.length), plain.subarray(app0End), 'everything after is the encoder’s own bytes');
  assert.equal(withExifJpeg(jpeg, tiff), jpeg);
});

test('awkward values are dropped rather than written wrongly', async () => {
  const jpeg = withExifJpeg(picture(), exportExifTiff({ camera: 'Café\u0000Cam', iso: 0, fNumber: Number.NaN, exposureTime: -1, focalLength: Infinity }, new Date(0)));
  const read = await exifr.parse(Buffer.from(jpeg), { tiff: true, exif: true, translateValues: false, reviveValues: false });
  assert.equal(read.Model, 'CafCam');
  for (const tag of ['ISO', 'FNumber', 'ExposureTime', 'FocalLength']) assert.equal(read[tag], undefined, tag);
  assert.throws(() => withExifJpeg(new Uint8Array([1, 2, 3, 4]), new Uint8Array(8)), /invalid/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import exifr from 'exifr';
import { encodeJpeg } from '../../core/jpegEncode';
import { tagSrgbJpegBytes } from '../../core/iccEmbed';
import { withCameraDetails } from './cameraDetails';

const jpeg = () => new Blob([tagSrgbJpegBytes(encodeJpeg({ width: 8, height: 8, data: new Uint8ClampedArray(256).fill(140) }, 90)) as BlobPart], { type: 'image/jpeg' });

test("a saved JPEG gets the photo's own camera details; other files are left as they are", async () => {
  const exif = { model: 'Nikon Z 8', lens: 'NIKKOR Z 24-120mm f/4 S', iso: 400, exposureTime: 1 / 250, fNumber: 8, focalLength: 50, orientation: 6, capture: { original: '2025:08:02 18:04:55' } };
  const out = await withCameraDetails(jpeg(), exif, new Date(0));
  const read = await exifr.parse(Buffer.from(await out.arrayBuffer()), { tiff: true, exif: true, translateValues: false, reviveValues: false });
  assert.equal(read.Model, 'Nikon Z 8');
  assert.equal(read.LensModel, 'NIKKOR Z 24-120mm f/4 S');
  assert.equal(read.DateTimeOriginal, '2025:08:02 18:04:55');
  assert.equal(read.Orientation, 1, "the original's orientation 6 is not copied: the exported pixels are upright");
  const tiff = new Blob([new Uint8Array([0x49, 0x49, 42, 0])], { type: 'image/tiff' });
  assert.equal(await withCameraDetails(tiff, exif), tiff);
});

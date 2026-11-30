import assert from 'node:assert/strict';
import test from 'node:test';
import { extractMidJpegPreview, extractMidRawPreview, shownJpegSize } from './nefPreview';

/** A minimal baseline JPEG of the given size (headers only, synthetic): start, frame, scan, a little data, the end. */
function jpeg(width: number, height: number, filler = 64): Uint8Array<ArrayBuffer> {
  const sof = [0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const sos = [0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0];
  return Uint8Array.from([0xff, 0xd8, ...sof, ...sos, ...new Array(filler).fill(0x55), 0xff, 0xd9]);
}

/** A TIFF-style RAW laid out like a Nikon Z 8: thumbnail, 1,620 px preview, then the start of the full-size one. */
function syntheticRaw(orientation: number | null = null): Uint8Array<ArrayBuffer> {
  const file = new Uint8Array(3 * 1024 * 1024);
  if (orientation) {
    // One directory entry: Orientation (0x0112, SHORT).
    file.set([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0]);
  } else file.set([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  file.set(jpeg(640, 424, 4000), 98 * 1024);
  file.set(jpeg(1620, 1080, 9000), 430 * 1024);
  // The full-size preview starts here and runs past what is read: never taken.
  file.set(jpeg(8256, 5504, 100).subarray(0, 40), 900 * 1024);
  return file;
}

test('a RAW gives its 1,620 px embedded JPEG as the mid preview, not the thumbnail or the full-size one', async () => {
  const mid = await extractMidRawPreview(new Blob([syntheticRaw()]));
  assert.ok(mid);
  assert.deepEqual(await shownJpegSize(mid!), { width: 1620, height: 1080 });
});

test('the mid preview is turned by the RAW\'s orientation, like every other preview', async () => {
  const mid = await extractMidRawPreview(new Blob([syntheticRaw(6)]));
  assert.ok(mid);
  assert.deepEqual(await shownJpegSize(mid!), { width: 1080, height: 1620 }, 'a portrait frame shows upright');
});

test('a RAW with only a thumbnail has no mid preview (the caller keeps the thumbnail)', async () => {
  const file = new Uint8Array(400 * 1024);
  file.set([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  file.set(jpeg(640, 424, 4000), 98 * 1024);
  assert.equal(await extractMidRawPreview(new Blob([file])), null);
});

/** A camera JPEG: the main 8,256 x 5,504 picture, then (as Nikon Z bodies write them) 640 and 1,620 px copies. */
function cameraJpeg(extra: Uint8Array[] = [jpeg(640, 424, 2000), jpeg(1620, 1080, 6000)]): Uint8Array<ArrayBuffer> {
  const main = jpeg(8256, 5504, 200_000);
  const size = main.length + extra.reduce((sum, e) => sum + e.length, 0);
  const file = new Uint8Array(size);
  file.set(main, 0);
  let at = main.length;
  for (const e of extra) { file.set(e, at); at += e.length; }
  return file;
}

test('a camera JPEG gives its own 1,620 px copy from its end, the same shape as the main picture', async () => {
  const mid = await extractMidJpegPreview(new Blob([cameraJpeg()]));
  assert.ok(mid);
  assert.deepEqual(await shownJpegSize(mid!), { width: 1620, height: 1080 });
});

test('a JPEG with no copy, or only a copy of another shape (a crop), is decoded as it is', async () => {
  assert.equal(await extractMidJpegPreview(new Blob([cameraJpeg([])])), null);
  assert.equal(await extractMidJpegPreview(new Blob([cameraJpeg([jpeg(1600, 1600, 6000)])])), null, 'a square crop is not the frame');
  assert.equal(await extractMidJpegPreview(new Blob([jpeg(1600, 1067, 6000)])), null, 'a picture already this small is measured as it is');
});

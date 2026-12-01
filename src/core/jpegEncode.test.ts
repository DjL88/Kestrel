import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import jpeg from 'jpeg-js';
import { encodeJpeg, jpegQualityPercent } from './jpegEncode';

/** A deterministic synthetic picture with gradients, hard colour edges and noise (no photographs). */
function picture(width: number, height: number, seed = 1) {
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    const edge = ((x >> 3) + (y >> 3)) % 2 ? 200 : 30;
    data[i] = (x * 255) / Math.max(1, width - 1) + rand() * 6;
    data[i + 1] = x > width / 2 ? edge : (y * 255) / Math.max(1, height - 1);
    data[i + 2] = (x * y) % 256;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

test('the same bytes as jpeg-js 0.4.4 (the encoder the service used), at odd sizes and every kind of quality', () => {
  for (const [w, h] of [[1, 1], [13, 7], [64, 64], [301, 199], [8, 1000]] as const) {
    const img = picture(w, h, w * 31 + h);
    for (const q of [1, 10, 49, 50, 75, 92, 100]) {
      const ours = encodeJpeg(img, q);
      const theirs = jpeg.encode({ data: img.data, width: w, height: h }, q).data as Uint8Array;
      assert.ok(Buffer.from(ours).equals(Buffer.from(theirs)), `${w}x${h} q${q}`);
    }
  }
});

test('pinned: a change to the encoder changes every saved JPEG, so it must be deliberate', () => {
  const digest = createHash('sha256').update(encodeJpeg(picture(301, 199, 7), 92)).digest('hex');
  assert.equal(digest, 'f4f30d46af099238e609d75a766faa541559f104f14e8bb80cae7700b11dccbf');
});

test('decodes back close to the picture, and the app\'s quality maps as the service always did', () => {
  const img = picture(160, 120, 3);
  const back = jpeg.decode(encodeJpeg(img, 92), { useTArray: true });
  let sum = 0;
  for (let i = 0; i < img.data.length; i += 4) for (let c = 0; c < 3; c += 1) sum += Math.abs(back.data[i + c] - img.data[i + c]);
  const mean = sum / (img.data.length * 0.75);
  assert.ok(mean < 6, String(mean));
  assert.equal(jpegQualityPercent(0.92), 92);
  assert.equal(jpegQualityPercent(1.4), 100);
  assert.throws(() => encodeJpeg({ width: 0, height: 4, data: new Uint8Array(0) }, 90));
  assert.throws(() => encodeJpeg({ width: 4, height: 4, data: new Uint8Array(8) }, 90));
});

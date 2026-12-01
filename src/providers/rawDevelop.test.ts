import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateRawExtension } from './rawDevelop';

test('accepts Nikon and other native RAW extensions case-insensitively', () => {
  for (const extension of ['NEF', 'nrw', 'Cr3', 'arw', 'raf', 'dng', 'orf', 'rw2', 'pef', 'srw', '3fr']) {
    assert.equal(validateRawExtension(extension), extension.toLowerCase());
  }
});

test('rejects unsupported and path-like extensions rather than treating them as NEF', () => {
  for (const extension of ['', 'jpg', 'jpeg', 'tiff', 'unknown', '../nef', 'nef/../../tmp', '.nef', 'nef\\\\', 'n-e-f', 'nef\\u0000']) {
    assert.throws(() => validateRawExtension(extension), /not supported/);
  }
});

test('rejects misleadingly long suffixes rather than truncating them', () => {
  for (const extension of ['nefgarbage', 'cr3backup', 'NEF.jpeg']) {
    assert.throws(() => validateRawExtension(extension), /not supported/);
  }
});

test('the native half develop\'s answer: the full develop\'s size, then the picture', async () => {
  const { splitHalfAnswer } = await import('./rawDevelop');
  const picture = new Uint8Array([2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0]);
  const answer = new Uint8Array(8 + picture.length);
  new DataView(answer.buffer).setUint32(0, 8256, true);
  new DataView(answer.buffer).setUint32(4, 5504, true);
  answer.set(picture, 8);
  const split = splitHalfAnswer(answer.buffer);
  assert.deepEqual(split.fullSize, { width: 8256, height: 5504 });
  assert.deepEqual(new Uint8Array(split.picture), picture);
  // An unknown full size (0 × 0) says so rather than guess.
  new DataView(answer.buffer).setUint32(0, 0, true);
  assert.equal(splitHalfAnswer(answer.buffer).fullSize, null);
  assert.throws(() => splitHalfAnswer(new ArrayBuffer(4)));
});

test('Android sends a native develop the file as base64; elsewhere as bytes', async () => {
  const { nativeFileArgument, fileBase64 } = await import('./rawDevelop');
  const bytes = new Uint8Array(0x8000 * 3 * 2 + 7).map((_, index) => (index * 31 + 7) & 0xff);
  const file = new Blob([bytes]);
  const expected = Buffer.from(bytes).toString('base64');
  assert.equal(await fileBase64(file), expected);
  assert.deepEqual(await nativeFileArgument(file, true), { base64: expected });
  const sent = await nativeFileArgument(file, false);
  assert.ok(sent instanceof Uint8Array);
  assert.deepEqual(Array.from(sent as Uint8Array), Array.from(bytes));
});

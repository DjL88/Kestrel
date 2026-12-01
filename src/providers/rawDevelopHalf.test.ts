import assert from 'node:assert/strict';
import test from 'node:test';
import { splitSizedRgb16 } from './rawDevelop';

// The desktop app's half develop (src-tauri `develop_raw_rgb16_half`) answers with the full develop's size (u32 LE
// width, height) ahead of the picture in `rgb16_bytes` layout (its own u32 LE width, height, then samples).
test('the half develop reply splits into the full size and the picture, byte for byte', () => {
  const picture = new Uint8Array(8 + 2 * 1 * 3 * 2);
  const head = new DataView(picture.buffer);
  head.setUint32(0, 2, true); head.setUint32(4, 1, true);
  picture.set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 8);
  const sized = new Uint8Array(8 + picture.length);
  new DataView(sized.buffer).setUint32(0, 8256, true);
  new DataView(sized.buffer).setUint32(4, 5504, true);
  sized.set(picture, 8);
  const { picture: out, fullSize } = splitSizedRgb16(sized.buffer);
  assert.deepEqual(fullSize, { width: 8256, height: 5504 });
  assert.deepEqual(new Uint8Array(out), picture);
});

test('a reply too short to hold a picture is refused; an unknown full size is null', () => {
  assert.throws(() => splitSizedRgb16(new ArrayBuffer(10)));
  const sized = new Uint8Array(8 + 20);
  assert.equal(splitSizedRgb16(sized.buffer).fullSize, null);
});

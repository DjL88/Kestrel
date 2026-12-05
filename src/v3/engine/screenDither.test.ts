import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ditherRgb16ToRgba8 } from '../../core/rgb16Output';
import { rgb16ToRgba } from '../../core/master16';

// Regression for the owner's blotchy-sky report: V3's on-screen copy was rounded to 8 bits with no dither, so a smooth
// sky (under one 8-bit level across hundreds of pixels) became flat plateaus with one-level steps. The V2 export path
// already dithered; V3's editWorker now does too.
test('a smooth sky does not turn into plateaus on the V3 screen copy', () => {
  const width = 900, height = 64;
  const data = new Uint16Array(width * height * 3);
  // 3 8-bit levels spread over 900 columns, like a clear sky or a blurred background.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) data[(y * width + x) * 3 + c] = Math.round((120 + (3 * x) / (width - 1)) * 257);
  const picture = { width, height, data };
  const widest = (rgba: Uint8ClampedArray) => {
    let best = 1;
    for (let y = 0; y < height; y += 8) {
      let run = 1;
      for (let x = 1; x < width; x++) { run = rgba[(y * width + x) * 4] === rgba[(y * width + x - 1) * 4] ? run + 1 : 1; best = Math.max(best, run); }
    }
    return best;
  };
  assert.ok(widest(rgb16ToRgba(picture)) > 250, 'plain rounding makes wide plateaus');
  assert.ok(widest(ditherRgb16ToRgba8(picture)) < 40, 'dithered copy has none');
});

test('every V3 display conversion of an edited picture is dithered, never plainly rounded', () => {
  const source = readFileSync(new URL('./editWorker.ts', import.meta.url), 'utf8');
  const plain = source.split('\n').filter((line) => /rgb16ToRgba\(/.test(line) && !/import/.test(line));
  // Only the two analysis copies (subject finding on a 640 px copy) may use plain rounding.
  assert.equal(plain.length, 2, plain.join('\n'));
  assert.ok(plain.every((line) => /rgb16ToRgba\(small\)/.test(line)));
});

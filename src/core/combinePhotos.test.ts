import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combineCountProblem, combineFilename, combineFits, combineLimits, combineRefusal, combineWarnings, keptPercent,
  rgb16ToRgba16, rgba16ToRgb16, rgba8ToRgba16,
} from './combinePhotos.ts';
import { MAX_PANO_FRAMES, MIN_PANO_FRAMES } from './panorama.ts';
import { MAX_STACK_FRAMES, MIN_STACK_FRAMES } from './focusStack.ts';
import { encodePng16, isPng16RgbHead, PNG_HEAD_BYTES } from './png16.ts';

test('the limits are the stitcher’s and the stacker’s own', () => {
  assert.deepEqual(combineLimits('panorama'), { min: MIN_PANO_FRAMES, max: MAX_PANO_FRAMES });
  assert.deepEqual(combineLimits('focus-stack'), { min: MIN_STACK_FRAMES, max: MAX_STACK_FRAMES });
  assert.equal(combineCountProblem('panorama', 1), 'too-few');
  assert.equal(combineCountProblem('panorama', MAX_PANO_FRAMES + 1), 'too-many');
  assert.equal(combineCountProblem('panorama', 3), null);
  assert.equal(combineCountProblem('focus-stack', MAX_PANO_FRAMES + 1), null, 'a stack takes more frames than a panorama');
});

test('the new photo’s name says what it is and never takes a name already here', () => {
  assert.equal(combineFilename('coast_0012.jpg', 'panorama', 4), 'coast_0012-pano4.png');
  assert.equal(combineFilename('heron_0012.NEF', 'focus-stack', 5), 'heron_0012-stack5.png');
  assert.equal(combineFilename('coast_1.png', 'panorama', 3, new Set(['coast_1-pano3.png'])), 'coast_1-pano3-2.png');
  assert.equal(combineFilename('coast_1.png', 'panorama', 3, new Set(['coast_1-pano3.png', 'coast_1-pano3-2.png'])), 'coast_1-pano3-3.png');
  assert.equal(combineFilename('.jpg', 'panorama', 2), 'photo-pano2.png');
});

test('the work must fit the device whole: refused, never shrunk', () => {
  const computer = 120_000_000, iphone = 16_777_216;
  assert.equal(combineFits(8256, 5504, 3, computer), true, 'three 45 MP frames on a computer');
  assert.equal(combineFits(8256, 5504, 12, computer), false, 'twelve 45 MP frames are too many');
  assert.equal(combineFits(4032, 3024, 4, iphone), true);
  assert.equal(combineFits(8256, 5504, 2, iphone), false, 'one 45 MP frame is already larger than an iPhone draws');
  assert.equal(combineFits(0, 100, 2, computer), false);
  assert.equal(combineFits(100, 100, 2, Number.NaN), false);
});

test('pixel layouts: RAW RGB16 to RGBA16, 8-bit widened, and the stack’s RGBA16 back to RGB16', () => {
  const rgb = new Uint16Array([1, 2, 3, 65535, 0, 300]);
  const rgba = rgb16ToRgba16(rgb, 2, 1);
  assert.deepEqual([...rgba], [1, 2, 3, 65535, 65535, 0, 300, 65535]);
  assert.deepEqual([...rgba16ToRgb16(rgba, 2, 1)], [...rgb]);
  assert.deepEqual([...rgba8ToRgba16(new Uint8ClampedArray([0, 1, 255, 128]))], [0, 257, 65535, 128 * 257]);
  assert.throws(() => rgb16ToRgba16(rgb, 3, 1));
  assert.throws(() => rgba16ToRgb16(rgba, 1, 1));
});

test('the crop note rounds to a whole percent between 1 and 100', () => {
  assert.equal(keptPercent({ width: 900, height: 280, fullWidth: 940, fullHeight: 300 }), 89);
  assert.equal(keptPercent({ width: 10, height: 10, fullWidth: 10, fullHeight: 10 }), 100);
  assert.equal(keptPercent({ width: 1, height: 1, fullWidth: 10_000, fullHeight: 10_000 }), 1);
  assert.equal(keptPercent({ width: 1, height: 1, fullWidth: 0, fullHeight: 0 }), 1);
});

test('refusals keep the photo they are about; warnings are at most two, each once, without the quiet ones', () => {
  assert.deepEqual(combineRefusal({ ok: false, reason: 'unrelated', frameNumber: 3 }), { reason: 'unrelated', frameNumber: 3 });
  assert.deepEqual(combineRefusal({ ok: false, reason: 'vertical' }), { reason: 'vertical' });
  assert.deepEqual(combineWarnings([
    { code: 'focal-estimated' }, { code: 'large-crop' }, { code: 'local-fallback', frameIndex: 1 },
    { code: 'exposure-differs' }, { code: 'exposure-differs' }, { code: 'frame-unused', frameIndex: 2 }, { code: 'seams-visible' },
  ]), [{ code: 'exposure-differs' }, { code: 'frame-unused', frameNumber: 3 }]);
  assert.deepEqual(combineWarnings([]), []);
});

test('a 16-bit RGB PNG is known by its header (the kind a panorama or stack is saved as); others are not', async () => {
  const png = new Uint8Array(await (await encodePng16({ width: 2, height: 1, data: new Uint16Array([0, 1, 2, 3, 4, 5]) })).arrayBuffer());
  assert.equal(isPng16RgbHead(png.subarray(0, PNG_HEAD_BYTES)), true);
  const eightBit = png.slice(0, PNG_HEAD_BYTES); eightBit[24] = 8;
  assert.equal(isPng16RgbHead(eightBit), false);
  const rgba = png.slice(0, PNG_HEAD_BYTES); rgba[25] = 6;
  assert.equal(isPng16RgbHead(rgba), false);
  const interlaced = png.slice(0, PNG_HEAD_BYTES); interlaced[28] = 1;
  assert.equal(isPng16RgbHead(interlaced), false);
  assert.equal(isPng16RgbHead(new Uint8Array([0xff, 0xd8, 0xff])), false);
});

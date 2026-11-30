import assert from 'node:assert/strict';
import test from 'node:test';
import { developRawFor, rgb16Size, WORKING_EDGE, type RawDevelops } from './rawSource';

/** A 16-bit picture header in the decoder's layout (pixels left empty: only the size is read here). */
function picture(width: number, height: number): ArrayBuffer {
  const buffer = new ArrayBuffer(8 + 6);
  const view = new DataView(buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  return buffer;
}

/** Fake develops that count their calls: a 45 MP frame (8256 × 5504) and its half (4128 × 2752) unless told otherwise. */
function develops(full = picture(8256, 5504), half = picture(4128, 2752)) {
  const calls = { full: 0, half: 0 };
  const d: RawDevelops = {
    full: async () => { calls.full += 1; return full; },
    half: async () => { calls.half += 1; return half; },
  };
  return { d, calls, full, half };
}

test('rgb16Size reads width and height from the decoder header, and refuses a buffer too short or a zero size', () => {
  assert.deepEqual(rgb16Size(picture(4128, 2752)), { width: 4128, height: 2752 });
  assert.equal(rgb16Size(new ArrayBuffer(4)), null);
  assert.equal(rgb16Size(picture(0, 10)), null);
});

test('an edit preview opens the half-size develop only, and does not claim its size is the original size', async () => {
  const { d, calls, half } = develops();
  const opened = await developRawFor(false, d);
  assert.equal(opened.develop, 'half');
  assert.equal(opened.buffer, half);
  assert.deepEqual(calls, { full: 0, half: 1 });
  assert.equal(opened.pixels, null, 'unknown until a full develop has run: never the half size, never a doubled guess');
});

test('an edit preview says the full size once a full develop of the photo has given it', async () => {
  const { d } = develops();
  const opened = await developRawFor(false, d, { width: 8256, height: 5504 });
  assert.equal(opened.develop, 'half');
  assert.deepEqual(opened.pixels, { width: 8256, height: 5504 });
});

test('an export always opens the full develop and reports its full size', async () => {
  const { d, calls, full } = develops();
  const opened = await developRawFor(true, d, null);
  assert.equal(opened.develop, 'full');
  assert.equal(opened.buffer, full);
  assert.deepEqual(calls, { full: 1, half: 0 }, 'an export is never made from the half develop');
  assert.deepEqual(opened.pixels, { width: 8256, height: 5504 });
});

test('a half develop shorter than the working copy is developed again at full size, so the preview is never smaller', async () => {
  // A 12 MP frame: its half (2120 px) would give a working copy smaller than the full develop gives.
  const { d, calls, full } = develops(picture(4240, 2832), picture(2120, 1416));
  assert.ok(2120 < WORKING_EDGE);
  const opened = await developRawFor(false, d);
  assert.deepEqual(calls, { full: 1, half: 1 });
  assert.equal(opened.develop, 'full');
  assert.equal(opened.buffer, full);
  assert.deepEqual(opened.pixels, { width: 4240, height: 2832 });
});

test('a sensor the half develop does not cover (full size back) is used as it is, its size still not claimed', async () => {
  // X-Trans: the half develop returns the full picture; nothing in it says so, so the size stays unknown.
  const { d, calls } = develops(picture(6240, 4160), picture(6240, 4160));
  const opened = await developRawFor(false, d);
  assert.deepEqual(calls, { full: 0, half: 1 });
  assert.equal(opened.pixels, null);
});

test('a failed develop is passed on, not hidden', async () => {
  const d: RawDevelops = { full: async () => picture(10, 10), half: async () => { throw new Error('msgDevelopTimedOut'); } };
  await assert.rejects(developRawFor(false, d), /msgDevelopTimedOut/);
});

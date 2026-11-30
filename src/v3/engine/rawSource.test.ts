import assert from 'node:assert/strict';
import test from 'node:test';
import { developRawFor, HALF_MIN_EDGE, rgb16Size, WORKING_EDGE, type RawDevelops } from './rawSource';

/** A 16-bit picture header in the decoder's layout (pixels left empty: only the size is read here). */
function picture(width: number, height: number): ArrayBuffer {
  const buffer = new ArrayBuffer(8 + 6);
  const view = new DataView(buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  return buffer;
}

/**
 * Fake develops that count their calls: a 45 MP frame (8256 × 5504) and its half (4128 × 2752) unless told otherwise.
 * The half develop says the full develop's size, as the decoder does (`fullSize`, null for a decoder too old to say).
 */
function develops(full = picture(8256, 5504), half = picture(4128, 2752), fullSize: { width: number; height: number } | null = rgb16Size(full)) {
  const calls = { full: 0, half: 0 };
  const d: RawDevelops = {
    full: async () => { calls.full += 1; return full; },
    half: async () => { calls.half += 1; return { picture: half, fullSize }; },
  };
  return { d, calls, full, half };
}

test('rgb16Size reads width and height from the decoder header, and refuses a buffer too short or a zero size', () => {
  assert.deepEqual(rgb16Size(picture(4128, 2752)), { width: 4128, height: 2752 });
  assert.equal(rgb16Size(new ArrayBuffer(4)), null);
  assert.equal(rgb16Size(picture(0, 10)), null);
});

test('an edit preview opens the half-size develop only, and says the original’s full size the decoder gave with it', async () => {
  const { d, calls, half } = develops();
  const opened = await developRawFor(false, d);
  assert.equal(opened.develop, 'half');
  assert.equal(opened.buffer, half);
  assert.deepEqual(calls, { full: 0, half: 1 });
  assert.deepEqual(opened.pixels, { width: 8256, height: 5504 }, 'the full develop’s size, never the half size');
});

test('the decoder’s size wins over a remembered one; a remembered one stands in only for a decoder too old to say', async () => {
  const told = await developRawFor(false, develops().d, { width: 1, height: 1 });
  assert.deepEqual(told.pixels, { width: 8256, height: 5504 });
  const old = await developRawFor(false, develops(undefined, undefined, null).d, { width: 8256, height: 5504 });
  assert.deepEqual(old.pixels, { width: 8256, height: 5504 });
  const unknown = await developRawFor(false, develops(undefined, undefined, null).d);
  assert.equal(unknown.pixels, null, 'an old decoder with nothing remembered: unknown, never a doubled guess');
});

test('an export always opens the full develop and reports its full size', async () => {
  const { d, calls, full } = develops();
  const opened = await developRawFor(true, d, null);
  assert.equal(opened.develop, 'full');
  assert.equal(opened.buffer, full);
  assert.deepEqual(calls, { full: 1, half: 0 }, 'an export is never made from the half develop');
  assert.deepEqual(opened.pixels, { width: 8256, height: 5504 });
});

test('a 12 or 16 MP half develop a little shorter than the working copy is kept: no second, full develop', async () => {
  // 16 MP (4928 px: half 2464) and 12 MP (4240 px: half 2120). Developing again at full size would make these edits
  // slower than before the half develop, for a review picture at most a fifth larger.
  for (const [full, half] of [[picture(4928, 3264), picture(2464, 1632)], [picture(4240, 2832), picture(2120, 1416)]]) {
    const { d, calls } = develops(full, half);
    const opened = await developRawFor(false, d);
    assert.deepEqual(calls, { full: 0, half: 1 });
    assert.equal(opened.develop, 'half');
    assert.equal(opened.buffer, half);
    assert.deepEqual(opened.pixels, rgb16Size(full));
  }
});

test('a half develop shorter than HALF_MIN_EDGE (a small sensor) is developed again at full size', async () => {
  // An 8 MP frame: its half (1752 px) is well under the working copy.
  const { d, calls, full } = develops(picture(3504, 2336), picture(1752, 1168));
  assert.ok(1752 < HALF_MIN_EDGE && HALF_MIN_EDGE < WORKING_EDGE);
  const opened = await developRawFor(false, d);
  assert.deepEqual(calls, { full: 1, half: 1 });
  assert.equal(opened.develop, 'full');
  assert.equal(opened.buffer, full);
  assert.deepEqual(opened.pixels, { width: 3504, height: 2336 });
});

test('once a small sensor\'s full size is known, an edit runs the full develop alone, not the half one first', async () => {
  const { d, calls } = develops(picture(3504, 2336), picture(1752, 1168));
  const opened = await developRawFor(false, d, { width: 3504, height: 2336 });
  assert.deepEqual(calls, { full: 1, half: 0 });
  assert.equal(opened.develop, 'full');
});
test('a sensor the half develop does not cover (full size back) is used as it is, with its own size', async () => {
  // X-Trans: the half develop returns the full picture, and the decoder says so (full size = the picture's).
  const { d, calls } = develops(picture(6240, 4160), picture(6240, 4160));
  const opened = await developRawFor(false, d);
  assert.deepEqual(calls, { full: 0, half: 1 });
  assert.deepEqual(opened.pixels, { width: 6240, height: 4160 });
});

test('a failed develop is passed on, not hidden', async () => {
  const d: RawDevelops = { full: async () => picture(10, 10), half: async () => { throw new Error('msgDevelopTimedOut'); } };
  await assert.rejects(developRawFor(false, d), /msgDevelopTimedOut/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  developRawFor, HALF_MIN_EDGE, halfMinEdgeFor, MAX_WORKING_EDGE, rgb16Size, screenFitEdge, WORKING_EDGE, workingEdgeFor, type RawDevelops,
} from './rawSource';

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

// ---- Sized to the screen: never an enlarged working copy at Fit ----------------------------------------------------

test('screenFitEdge: the picture fitted to the whole screen in device pixels, either way up', () => {
  const z8 = { width: 8256, height: 5504 };
  // The owner's laptop: 1,920 × 1,080 CSS at 150% = 2,880 × 1,620 device pixels. A 3:2 frame fits by height: 2430 px.
  assert.equal(screenFitEdge(z8, { width: 2880, height: 1620 }), 2430);
  assert.equal(screenFitEdge({ width: 5504, height: 8256 }, { width: 2880, height: 1620 }), 2430, 'upright: the screen turned');
  assert.equal(screenFitEdge(z8, { width: 3840, height: 2160 }), 3240, '4K');
  assert.equal(screenFitEdge(z8, { width: 5120, height: 2880 }), 4320, '5K');
  assert.equal(screenFitEdge(z8, null), 0);
  assert.equal(screenFitEdge(null, { width: 2880, height: 1620 }), 0);
  assert.equal(screenFitEdge(z8, { width: 0, height: 1620 }), 0);
});

test('workingEdgeFor: 2560 px or the screen\'s Fit edge, up to MAX_WORKING_EDGE and the picture itself', () => {
  const z8 = { width: 8256, height: 5504 };
  assert.equal(workingEdgeFor(z8, null), WORKING_EDGE, 'unknown screen: as before');
  assert.equal(workingEdgeFor(z8, { width: 2880, height: 1620 }), WORKING_EDGE, 'the owner\'s screen needs 2430: 2560 already covers it');
  assert.equal(workingEdgeFor(z8, { width: 3840, height: 2160 }), 3240, '4K at Fit full screen: never enlarged');
  assert.equal(workingEdgeFor(z8, { width: 5120, height: 2880 }), 4320, '5K: enough real pixels for Fit');
  assert.equal(workingEdgeFor(z8, { width: 6016, height: 3384 }), 5076, '6K');
  assert.equal(workingEdgeFor(z8, { width: 10000, height: 8000 }), MAX_WORKING_EDGE, 'extreme screens retain a memory bound');
  assert.equal(workingEdgeFor({ width: 3000, height: 2000 }, { width: 3840, height: 2160 }), 3000, 'never past the picture');
  assert.equal(workingEdgeFor({ width: 1200, height: 800 }, null), 1200, 'a small picture stays its size');
});

test('a half develop is kept only when it is big enough for this screen at Fit', async () => {
  const fourK = { width: 3840, height: 2160 };
  // 45 MP on 4K: half 4128 ≥ 3240: kept.
  const big = develops();
  assert.equal((await developRawFor(false, big.d, null, fourK)).develop, 'half');
  assert.deepEqual(big.calls, { full: 0, half: 1 });
  // 16 MP on 4K: half 2464 < the 3240 this screen shows at Fit: developed again at full size (4928 px).
  const mid = develops(picture(4928, 3264), picture(2464, 1632));
  const opened = await developRawFor(false, mid.d, null, fourK);
  assert.equal(opened.develop, 'full');
  assert.deepEqual(mid.calls, { full: 1, half: 1 });
  // …and once its size is known, the full develop runs alone on that screen.
  const again = develops(picture(4928, 3264), picture(2464, 1632));
  assert.equal((await developRawFor(false, again.d, { width: 4928, height: 3264 }, fourK)).develop, 'full');
  assert.deepEqual(again.calls, { full: 1, half: 0 });
  // 16 MP on the owner's 2880 × 1620 screen: Fit shows 2446 px, the half has 2464: kept.
  const owner = develops(picture(4928, 3264), picture(2464, 1632));
  assert.equal((await developRawFor(false, owner.d, null, { width: 2880, height: 1620 })).develop, 'half');
  assert.equal(halfMinEdgeFor({ width: 4928, height: 3264 }, { width: 2880, height: 1620 }), 2446);
  // 24 MP on 4K: even a 7% shortfall must use the full develop, never enlarge missing detail.
  const z6 = develops(picture(6048, 4024), picture(3024, 2012));
  assert.equal((await developRawFor(false, z6.d, null, fourK)).develop, 'full');
  assert.deepEqual(z6.calls, { full: 1, half: 1 });
  const z6Known = develops(picture(6048, 4024), picture(3024, 2012));
  assert.equal((await developRawFor(false, z6Known.d, { width: 6048, height: 4024 }, fourK)).develop, 'full');
  assert.deepEqual(z6Known.calls, { full: 1, half: 0 });
  // 45 MP on 5K: Fit needs 4320 real pixels, so 4128 is insufficient.
  const z8 = develops();
  assert.equal((await developRawFor(false, z8.d, { width: 8256, height: 5504 }, { width: 5120, height: 2880 })).develop, 'full');
  assert.deepEqual(z8.calls, { full: 1, half: 0 });
  // 24 MP on 5K: full develop too; export continues to open the full source on every screen.
  const z6On5k = develops(picture(6048, 4024), picture(3024, 2012));
  assert.equal((await developRawFor(false, z6On5k.d, { width: 6048, height: 4024 }, { width: 5120, height: 2880 })).develop, 'full');
  assert.deepEqual(z6On5k.calls, { full: 1, half: 0 });
  assert.equal(halfMinEdgeFor({ width: 4928, height: 3264 }, null), HALF_MIN_EDGE, 'unknown screen: as before');
});


test('half preview acceptance never falls below display demand within the working bound', () => {
  for (const full of [{ width: 6048, height: 4024 }, { width: 8256, height: 5504 }, { width: 3000, height: 4000 }]) {
    for (const screen of [{ width: 2880, height: 1620 }, { width: 3840, height: 2160 }, { width: 5120, height: 2880 }, { width: 6016, height: 3384 }]) {
      const demand = Math.min(Math.max(full.width, full.height), MAX_WORKING_EDGE, screenFitEdge(full, screen));
      assert.ok(halfMinEdgeFor(full, screen) >= demand, `${JSON.stringify({ full, screen })} must not upscale a half develop`);
    }
  }
  assert.equal(halfMinEdgeFor({ width: 1200, height: 800 }, { width: 5120, height: 2880 }), 1200, 'never demand more pixels than the original records');
});

test('a fine-line RGB16 target retains recorded contrast when a half develop cannot cover the display', async () => {
  const { parseRgb16, shrinkRgb16 } = await import('../../core/master16');
  const frame = (width: number, height: number, lines: boolean) => {
    const buffer = new ArrayBuffer(8 + width * height * 6);
    const header = new DataView(buffer);
    header.setUint32(0, width, true); header.setUint32(4, height, true);
    const data = new Uint16Array(buffer, 8);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      // Two sensor columns become one uniform half-size pixel: detail lost there cannot be sharpened back.
      const value = lines ? (x % 2 ? 50000 : 10000) : 30000;
      data.fill(value, (y * width + x) * 3, (y * width + x + 1) * 3);
    }
    return buffer;
  };
  const full = frame(6048, 64, true), half = frame(3024, 32, false);
  const original = full.slice(0);
  const screen = { width: 3240, height: 2160 };
  const { d, calls } = develops(full, half);
  const opened = await developRawFor(false, d, { width: 6048, height: 64 }, screen);
  assert.equal(opened.develop, 'full');
  assert.deepEqual(calls, { full: 1, half: 0 });
  const fitted = shrinkRgb16(parseRgb16(opened.buffer), workingEdgeFor(opened.pixels, screen));
  assert.equal(fitted.width, 3240, 'enough measured pixels for the fitted display');
  let low = 65535, high = 0;
  for (const value of fitted.data) { low = Math.min(low, value); high = Math.max(high, value); }
  assert.ok(high - low > 1000, `recorded fine-line contrast survives downsampling: ${high - low}`);
  assert.deepEqual(new Uint8Array(full), new Uint8Array(original), 'the sensor source is immutable');
});

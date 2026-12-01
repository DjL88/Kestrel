import assert from 'node:assert/strict';
import test from 'node:test';
import { HELD_PIECE_BYTES, readHeldPicture } from './rawDevelop';

test('a held picture read in pieces is the same bytes in the same order', async () => {
  const length = HELD_PIECE_BYTES * 2 + 12345;
  const held = new Uint8Array(length);
  for (let i = 0; i < length; i += 4099) held[i] = (i / 4099) % 256;
  const asked: Array<[number, number]> = [];
  const picture = await readHeldPicture(7, length, async (offset, size) => { asked.push([offset, size]); return held.slice(offset, offset + size).buffer; }, async () => { throw new Error('not dropped'); });
  assert.deepEqual(new Uint8Array(picture), held);
  assert.deepEqual(asked.sort((a, b) => a[0] - b[0]), [[0, HELD_PIECE_BYTES], [HELD_PIECE_BYTES, HELD_PIECE_BYTES], [HELD_PIECE_BYTES * 2, 12345]]);
});

test('a short or failed piece fails the read and lets the picture go', async () => {
  for (const take of [async () => new ArrayBuffer(0), async () => { throw new Error('gone'); }]) {
    let dropped = 0;
    await assert.rejects(readHeldPicture(1, 100, take, async () => { dropped += 1; }));
    assert.equal(dropped, 1);
  }
  await assert.rejects(readHeldPicture(1, 0, async () => new ArrayBuffer(1), async () => undefined), /empty/);
});

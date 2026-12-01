import assert from 'node:assert/strict';
import test from 'node:test';
import { rangedMeasureInputs, type BlobLike, type RangedOriginal } from './rangedMeasure';

/** A Blob-like view of `bytes` that counts how many bytes were read. */
function counted(bytes: Uint8Array, reads: { bytes: number }, start = 0, end = bytes.length): BlobLike {
  return {
    size: end - start,
    slice(a = 0, b = end - start) { return counted(bytes, reads, start + a, start + Math.min(b, end - start)); },
    async arrayBuffer() { reads.bytes += end - start; return bytes.slice(start, end).buffer; },
  };
}

const original = new Uint8Array(8 * 1024 * 1024).map((_, i) => i % 251);

function opener(state: { closed: number; changed?: boolean; reads: { bytes: number } }): () => Promise<RangedOriginal> {
  return async () => ({
    blob: counted(original, state.reads),
    async done() { state.closed += 1; if (state.changed) throw new Error('Linked original changed while it was read.'); },
  });
}

const slicePreview = (from: number, to: number) => async (file: Blob) => new Blob([await file.slice(from, to).arrayBuffer()]);

test('reads only the EXIF head and the previews, never the whole original', async () => {
  const state = { closed: 0, reads: { bytes: 0 } };
  const inputs = await rangedMeasureInputs(opener(state), 'A.NEF', 1234, { mid: slicePreview(2_000_000, 2_600_000), chain: [slicePreview(100, 20_000)] }, 1024 * 1024);
  assert.equal(inputs.head.size, 1024 * 1024);
  assert.equal(inputs.head.name, 'A.NEF');
  assert.equal(inputs.head.lastModified, 1234);
  assert.deepEqual(new Uint8Array(await inputs.head.arrayBuffer()), original.slice(0, 1024 * 1024), 'the head is the file\'s own first bytes');
  assert.deepEqual(new Uint8Array(await inputs.prefetched.mid!.arrayBuffer()), original.slice(2_000_000, 2_600_000));
  assert.equal(inputs.prefetched.preview!.size, 19_900);
  assert.ok(state.reads.bytes < 2 * 1024 * 1024, `read ${state.reads.bytes} bytes of ${original.length}`);
  assert.equal(state.closed, 1);
});

test('the preview chain is tried in order, as the worker does', async () => {
  const state = { closed: 0, reads: { bytes: 0 } };
  const order: string[] = [];
  const step = (label: string, answer: boolean) => async (file: Blob) => { order.push(label); return answer ? new Blob([await file.slice(0, 10).arrayBuffer()]) : null; };
  const inputs = await rangedMeasureInputs(opener(state), 'B.NEF', 0, { mid: async () => null, chain: [step('thumb', false), step('large', true), step('small', true)] }, 1024);
  assert.deepEqual(order, ['thumb', 'large']);
  assert.equal(inputs.prefetched.mid, null);
  assert.equal(inputs.prefetched.preview!.size, 10);
});

test('an extractor that fails is treated as "none", as in the worker', async () => {
  const state = { closed: 0, reads: { bytes: 0 } };
  const boom = async () => { throw new Error('bad IFD'); };
  const inputs = await rangedMeasureInputs(opener(state), 'C.NEF', 0, { mid: boom, chain: [boom] }, 1024);
  assert.deepEqual(inputs.prefetched, { mid: null, preview: null });
});

test('a file that changed while it was read is refused, and the handle is always released', async () => {
  const state = { closed: 0, changed: true, reads: { bytes: 0 } };
  await assert.rejects(rangedMeasureInputs(opener(state), 'D.NEF', 0, { mid: async () => null, chain: [] }, 1024), /changed/);
  assert.equal(state.closed, 1);
  const broken = { closed: 0, reads: { bytes: 0 } };
  const failing = async (): Promise<RangedOriginal> => ({ blob: { size: 10, slice() { throw new Error('io'); }, async arrayBuffer() { return new ArrayBuffer(0); } }, async done() { broken.closed += 1; } });
  await assert.rejects(rangedMeasureInputs(failing, 'E.NEF', 0, { mid: async () => null, chain: [] }, 1024), /io/);
  assert.equal(broken.closed, 1);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeRunAnswer, encodePutRequest, encodeRunRequest } from './nativeModelWire';

const header = (bytes: Uint8Array) => {
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  return { json: JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))), rest: bytes.subarray(4 + length) };
};

test('a run request names its session, each input with its type and dims, then the bytes in order', () => {
  const request = encodeRunRequest(7, {
    pixel_values: { data: new Float32Array([1.5, -2]), dims: [1, 2] },
    input_labels: { data: new BigInt64Array([3n]), dims: [1, 1] },
  }, ['pred_masks']);
  const { json, rest } = header(request);
  assert.deepEqual(json, {
    session: 7,
    inputs: [{ name: 'pixel_values', type: 'f32', dims: [1, 2] }, { name: 'input_labels', type: 'i64', dims: [1, 1] }],
    outputs: ['pred_masks'],
  });
  assert.equal(rest.byteLength, 2 * 4 + 8);
  assert.deepEqual([...new Float32Array(rest.slice(0, 8).buffer)], [1.5, -2]);
  assert.equal(new BigInt64Array(rest.slice(8).buffer)[0], 3n);
});

test('a view into a larger buffer sends only its own bytes', () => {
  const big = new Float32Array([9, 8, 7, 6]);
  const { rest } = header(encodeRunRequest(1, { x: { data: big.subarray(1, 3), dims: [2] } }));
  assert.deepEqual([...new Float32Array(rest.slice().buffer)], [8, 7]);
});

test('a put request carries the graph, the file name and digest, then the file', () => {
  const { json, rest } = header(encodePutRequest('a'.repeat(64), 'model.onnx', 'b'.repeat(64), new Uint8Array([1, 2, 3])));
  assert.deepEqual(json, { graphSha256: 'a'.repeat(64), name: 'model.onnx', sha256: 'b'.repeat(64) });
  assert.deepEqual([...rest], [1, 2, 3]);
});

/** An answer as the native side writes it (kestrel_vision::session::encode_outputs). */
function answer(runMs: unknown, outputs: { name: string; dims: number[]; data: number[] }[], extra = 0): Uint8Array {
  const head = new TextEncoder().encode(JSON.stringify({ runMs, outputs: outputs.map(({ name, dims }) => ({ name, dims })) }));
  const floats = new Float32Array(outputs.flatMap((o) => o.data));
  const out = new Uint8Array(4 + head.length + floats.byteLength + extra);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(new Uint8Array(floats.buffer), 4 + head.length);
  return out;
}

test('an answer is read back into float32 outputs with their dims and the run time', () => {
  const read = decodeRunAnswer(answer(12, [{ name: 'logits', dims: [1, 2], data: [0.5, 4] }, { name: 'boxes', dims: [1], data: [-1] }]).buffer as ArrayBuffer);
  assert.equal(read.runMs, 12);
  assert.deepEqual([...read.outputs.logits.data], [0.5, 4]);
  assert.deepEqual(read.outputs.logits.dims, [1, 2]);
  assert.deepEqual([...read.outputs.boxes.data], [-1]);
});

test('a short, padded or malformed answer is refused, never passed off as a result', () => {
  const good = answer(1, [{ name: 'x', dims: [2], data: [1, 2] }]);
  assert.throws(() => decodeRunAnswer(good.slice(0, good.length - 1)), /cut short/);
  assert.throws(() => decodeRunAnswer(answer(1, [{ name: 'x', dims: [2], data: [1, 2] }], 4)), /unexpected bytes/);
  assert.throws(() => decodeRunAnswer(answer(1, [{ name: 'x', dims: [-1], data: [] }])), /malformed/);
  assert.throws(() => decodeRunAnswer(new Uint8Array(2)), /nothing/);
  assert.equal(decodeRunAnswer(answer('soon', [])).runMs, null);
});

test('a kept input is named with no bytes; outputs to keep go in the header', () => {
  const request = encodeRunRequest(3, {
    'image_embeddings.0': { kept: 'photo-1', output: 'image_embeddings.0' },
    input_points: { data: new Float32Array([4, 5]), dims: [1, 1, 1, 2] },
  }, ['pred_masks'], { key: 'photo-2', outputs: ['image_embeddings.0'] });
  const { json, rest } = header(request);
  assert.deepEqual(json.inputs, [
    { name: 'image_embeddings.0', kept: 'photo-1', output: 'image_embeddings.0' },
    { name: 'input_points', type: 'f32', dims: [1, 1, 1, 2] },
  ]);
  assert.deepEqual(json.keep, { key: 'photo-2', outputs: ['image_embeddings.0'] });
  assert.equal(rest.byteLength, 8, 'only the points cross');
});

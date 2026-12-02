import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModelSession, createNativeSession, nativeModelThreads, type NativeGraph } from './nativeSession';
import type { OffThreadSession } from './offThreadSession';
import type { OptionalModel } from '../core/optionalModels';

const MODEL = {
  id: 'sam21-hiera-tiny', name: 'Subject outline', files: {
    encoder: { url: '', sha256: 'e'.repeat(64), bytes: 3, file: 'enc.onnx' },
    encoderdata: { url: '', sha256: 'd'.repeat(64), bytes: 2, file: 'enc.onnx_data' },
  },
} as unknown as OptionalModel;
const PACK: NativeGraph = { model: MODEL, graph: 'encoder', external: [{ role: 'encoderdata', path: 'vision_encoder_int8.onnx_data' }] };

/** An answer as the native side writes it. */
function answer(outputs: { name: string; dims: number[]; data: number[] }[]): ArrayBuffer {
  const head = new TextEncoder().encode(JSON.stringify({ runMs: 9, outputs: outputs.map(({ name, dims }) => ({ name, dims })) }));
  const floats = new Float32Array(outputs.flatMap((o) => o.data));
  const out = new Uint8Array(4 + head.length + floats.byteLength);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  out.set(new Uint8Array(floats.buffer), 4 + head.length);
  return out.buffer;
}
const headerOf = (body: Uint8Array) => JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + new DataView(body.buffer, body.byteOffset).getUint32(0, true))));

test('first use: the missing checked files go over once under the names the graph uses, then the session opens and runs', async () => {
  const calls: { command: string; args: unknown }[] = [];
  let kept = false;
  const invoke = async <T>(command: string, args?: unknown): Promise<T> => {
    calls.push({ command, args });
    if (command === 'native_model_open') {
      return (kept ? { id: 4, inputs: ['pixel_values'], outputs: ['image_embeddings.0', 'extra'], loadMs: 120, threads: 3 } : { missing: ['e'.repeat(64), 'd'.repeat(64)] }) as T;
    }
    if (command === 'native_model_put') { if (headerOf(args as Uint8Array).sha256 === 'd'.repeat(64)) kept = true; return undefined as T; }
    if (command === 'native_model_run') return answer([{ name: 'image_embeddings.0', dims: [1, 2], data: [0.25, -1] }]) as T;
    return undefined as T;
  };
  const read: string[] = [];
  const session = await createNativeSession('sam21-hiera-tiny.encoder', PACK, async (role) => { read.push(role); return new Uint8Array(role === 'encoder' ? 3 : 2); },
    { invoke, threads: 3, outputs: ['image_embeddings.0'] });
  assert.equal(session.where, 'native');
  const open = calls[0].args as { graph: { name: string; sha256: string }; files: { name: string; sha256: string }[]; threads: number };
  assert.deepEqual(open.graph, { name: 'enc.onnx', sha256: 'e'.repeat(64) });
  assert.deepEqual(open.files, [{ name: 'vision_encoder_int8.onnx_data', sha256: 'd'.repeat(64) }]);
  assert.equal(open.threads, 3);
  const puts = calls.filter((c) => c.command === 'native_model_put').map((c) => headerOf(c.args as Uint8Array));
  assert.deepEqual(puts, [
    { graphSha256: 'e'.repeat(64), name: 'enc.onnx', sha256: 'e'.repeat(64) },
    { graphSha256: 'e'.repeat(64), name: 'vision_encoder_int8.onnx_data', sha256: 'd'.repeat(64) },
  ]);
  assert.deepEqual(read, ['encoder', 'encoderdata']);
  const out = await session.run({ pixel_values: { data: new Float32Array(4), dims: [1, 4] } });
  assert.deepEqual([...out['image_embeddings.0'].data], [0.25, -1]);
  const run = calls.find((c) => c.command === 'native_model_run')!.args as Uint8Array;
  assert.equal(headerOf(run).session, 4);
  assert.deepEqual(headerOf(run).outputs, ['image_embeddings.0']);
  session.release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(calls.some((c) => c.command === 'native_model_close' && (c.args as { id: number }).id === 4));
  await assert.rejects(session.run({ pixel_values: { data: new Float32Array(4), dims: [1, 4] } }), /let go/);
});

test('a pack the installer carries: the native side is told each file\'s installer name and nothing is read into the page', async () => {
  const calls: { command: string; args: unknown }[] = [];
  const invoke = async <T>(command: string, args?: unknown): Promise<T> => {
    calls.push({ command, args });
    if (command === 'native_model_open') return { id: 7, inputs: ['pixel_values'], outputs: ['image_embeddings.0'], loadMs: 80, threads: 4 } as T;
    return undefined as T;
  };
  const read: string[] = [];
  const session = await createNativeSession('sam21-hiera-tiny.encoder', PACK, async (role) => { read.push(role); return new Uint8Array(0); },
    { invoke, threads: 4, inInstaller: true });
  const open = calls[0].args as { graph: unknown; files: unknown };
  assert.deepEqual(open.graph, { name: 'enc.onnx', sha256: 'e'.repeat(64), resource: 'enc.onnx' });
  assert.deepEqual(open.files, [{ name: 'vision_encoder_int8.onnx_data', sha256: 'd'.repeat(64), resource: 'enc.onnx_data' }]);
  assert.deepEqual(read, [], 'no file is read into the page');
  assert.equal(calls.filter((c) => c.command === 'native_model_put').length, 0);
  session.release();
});

test('an output the caller reads that does not come back is an error, never an empty result', async () => {
  const invoke = async <T>(command: string): Promise<T> => (command === 'native_model_open'
    ? { id: 1, inputs: ['x'], outputs: ['y'], loadMs: 1, threads: 1 } : answer([{ name: 'other', dims: [1], data: [1] }])) as T;
  const session = await createNativeSession('rfdetr-nano-fp16', { model: MODEL, graph: 'encoder' }, async () => new Uint8Array(3), { invoke, outputs: ['logits'] });
  await assert.rejects(session.run({ x: { data: new Float32Array(1), dims: [1] } }), /did not answer logits/);
});

test('createModelSession: native in the desktop app; the WebAssembly session elsewhere and whenever native cannot open', async () => {
  const wasm = { where: 'worker' } as unknown as OffThreadSession;
  let made = 0;
  const makeWasm = async () => { made += 1; return wasm; };
  const failing = async <T>(): Promise<T> => { throw new Error('Could not find an implementation for ConvInteger(10)'); };
  const warn = console.warn; console.warn = () => {};
  try {
    assert.equal(await createModelSession('siglip2-base-p16-224-int8', PACK, async () => new Uint8Array(0), makeWasm, { here: false, invoke: failing }), wasm);
    assert.equal(await createModelSession('siglip2-base-p16-224-int8', PACK, async () => new Uint8Array(0), makeWasm, { here: true, invoke: failing }), wasm);
  } finally { console.warn = warn; }
  assert.equal(made, 2);
  const ok = async <T>(command: string): Promise<T> => (command === 'native_model_open' ? { id: 2, inputs: [], outputs: [], loadMs: 1, threads: 2 } : undefined) as T;
  const native = await createModelSession('siglip2-base-p16-224-int8', PACK, async () => new Uint8Array(0), makeWasm, { here: true, invoke: ok });
  assert.equal(native.where, 'native');
  assert.equal(made, 2, 'the WebAssembly session is not made when native opens');
});

test('native threads: the import lane of the core budget with a photo on screen, 1 to 4', () => {
  assert.equal(nativeModelThreads(4), 1);
  assert.equal(nativeModelThreads(8), 2);
  assert.equal(nativeModelThreads(32), 4);
  assert.equal(nativeModelThreads(2), 1);
  // Unknown core count. Not `undefined`: that takes the default, this machine's cores (2-core Cloud Build gave 1).
  assert.equal(nativeModelThreads(null), 1);
});

test('runNative: a reading is kept under a key, later taps refer to it with no bytes, and "not kept" reaches the caller', async () => {
  const sent: Uint8Array[] = [];
  let kept = true;
  const invoke = async <T>(command: string, args?: unknown): Promise<T> => {
    if (command === 'native_model_open') return { id: 5, inputs: [], outputs: [], loadMs: 1, threads: 4 } as T;
    if (command === 'native_model_run') {
      sent.push(args as Uint8Array);
      if (!kept) throw 'not kept: sam21-reading-1';
      return answer([{ name: 'pred_masks', dims: [1], data: [1] }]) as T;
    }
    return undefined as T;
  };
  const session = await createNativeSession('sam21-hiera-tiny.decoder', { model: MODEL, graph: 'encoder' }, async () => new Uint8Array(3), { invoke });
  await session.runNative({ pixel_values: { data: new Float32Array(4), dims: [1, 4] } }, { keep: { key: 'sam21-reading-1', outputs: ['image_embeddings.0'] } });
  assert.deepEqual(headerOf(sent[0]).keep, { key: 'sam21-reading-1', outputs: ['image_embeddings.0'] });
  await session.runNative({ 'image_embeddings.0': { kept: 'sam21-reading-1', output: 'image_embeddings.0' }, input_points: { data: new Float32Array([1, 2]), dims: [1, 1, 1, 2] } });
  const tap = sent[1];
  assert.equal(tap.byteLength - 4 - new DataView(tap.buffer, tap.byteOffset).getUint32(0, true), 8, 'only the points cross');
  kept = false;
  await assert.rejects(session.runNative({ 'image_embeddings.0': { kept: 'sam21-reading-1', output: 'image_embeddings.0' } }), /not kept/);
});

/**
 * Where V3 develops a RAW: the desktop app's native command (through the provider, mocked here), the browser's
 * WebAssembly decoder, or nowhere.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevelopService, pipelineDevelops, type DevelopDeps } from './developService';
import { RawDevelopTimedOut } from '../../providers/rawWasm';

function fakes(native: boolean, web: boolean, nativeResult?: Promise<ArrayBuffer>, nativeHalfResult?: Promise<{ picture: ArrayBuffer; fullSize: { width: number; height: number } | null }>) {
  const calls: string[] = [];
  const deps: DevelopDeps = {
    native: () => native,
    web: () => web,
    developNative: async () => { calls.push('native'); return nativeResult ? nativeResult : new ArrayBuffer(16); },
    developNativeHalf: async () => { calls.push('native-half'); return nativeHalfResult ? nativeHalfResult : { picture: new ArrayBuffer(12), fullSize: { width: 6000, height: 4000 } }; },
    developWasm: async (_file, options) => { calls.push(`wasm:${options.timeoutMs ?? '-'}`); return new ArrayBuffer(32); },
    developWasmHalf: async (_file, options) => { calls.push(`wasm-half:${options.timeoutMs ?? '-'}`); return { picture: new ArrayBuffer(8), fullSize: { width: 40, height: 30 } }; },
  };
  return { deps, calls };
}

const raw = new Blob([new Uint8Array(8)]);

test('the desktop app develops with the native command, never the WebAssembly decoder', async () => {
  const { deps, calls } = fakes(true, true);
  const develop = createDevelopService(deps);
  assert.equal(develop.route(), 'native');
  assert.equal(develop.canDevelop(), true);
  const buffer = await develop.developFull(raw, { timeoutMs: 1000 });
  assert.equal(buffer.byteLength, 16);
  assert.deepEqual(calls, ['native']);
});

test('the browser develops with WebAssembly, keeping its time limit', async () => {
  const { deps, calls } = fakes(false, true);
  const develop = createDevelopService(deps);
  assert.equal(develop.route(), 'wasm');
  const buffer = await develop.developFull(raw, { timeoutMs: 1234 });
  assert.equal(buffer.byteLength, 32);
  assert.deepEqual(calls, ['wasm:1234']);
});

test('the half-size develop is WebAssembly\'s half in the browser, and the native half develop on desktop', async () => {
  const desktop = fakes(true, true);
  const native = await createDevelopService(desktop.deps).developHalf(raw, { timeoutMs: 1000 });
  assert.deepEqual(desktop.calls, ['native-half'], 'never the full develop for an edit, never WebAssembly beside it');
  assert.equal(native.picture.byteLength, 12);
  assert.deepEqual(native.fullSize, { width: 6000, height: 4000 });
  const browser = fakes(false, true);
  const half = await createDevelopService(browser.deps).developHalf(raw, { timeoutMs: 1234 });
  assert.deepEqual(browser.calls, ['wasm-half:1234']);
  assert.deepEqual(half.fullSize, { width: 40, height: 30 });
});

test('the buffer is handed back as the decoder gave it (no copy)', async () => {
  const given = new ArrayBuffer(24);
  const { deps } = fakes(true, false, Promise.resolve(given));
  assert.equal(await createDevelopService(deps).developFull(raw), given);
});

test('a native develop past its limit says it timed out', async () => {
  const { deps } = fakes(true, false, new Promise<ArrayBuffer>(() => { /* never answers */ }));
  await assert.rejects(createDevelopService(deps).developFull(raw, { timeoutMs: 5 }), (error: unknown) => error instanceof RawDevelopTimedOut);
});

test('with no decoder a develop refuses plainly', async () => {
  const { deps } = fakes(false, false);
  const develop = createDevelopService(deps);
  assert.equal(develop.route(), 'none');
  assert.equal(develop.canDevelop(), false);
  await assert.rejects(develop.developFull(raw), /cannot develop RAW/);
});

test('desktop: a failed native develop is developed once with WebAssembly, and the caller is told', async () => {
  const { deps, calls } = fakes(true, true, Promise.reject(new Error('unsupported camera')));
  const told: unknown[] = [];
  const buffer = await createDevelopService(deps).developFull(raw, { timeoutMs: 1000, onFallback: (error) => told.push(error) });
  assert.equal(buffer.byteLength, 32, 'the WebAssembly picture, the same output contract');
  assert.deepEqual(calls, ['native', 'wasm:1000'], 'one fallback, with the same time limit; our own option is not passed on');
  assert.equal(told.length, 1);
  assert.match(String(told[0]), /unsupported camera/);
});

test('desktop: a native timeout never starts WASM or a second native decode until the real call settles', async () => {
  let finish!: (buffer: ArrayBuffer) => void;
  const pending = new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
  const { deps, calls } = fakes(true, true, pending);
  const develop = createDevelopService(deps);
  let told = 0;
  const options = { timeoutMs: 5, onFallback: () => { told += 1; } };
  await assert.rejects(develop.developFull(raw, options), RawDevelopTimedOut);
  await assert.rejects(develop.developHalf(raw, options), RawDevelopTimedOut);
  let linkedStarted = false;
  await assert.rejects(develop.developFullFrom(async () => { linkedStarted = true; return new ArrayBuffer(24); }, async () => raw, options), RawDevelopTimedOut);
  assert.equal(linkedStarted, false);
  assert.deepEqual(calls, ['native']);
  assert.equal(told, 0);
  finish(new ArrayBuffer(16));
  await pending;
  await new Promise((resolve) => setTimeout(resolve, 0));
  const next = await develop.developHalf(raw, { timeoutMs: 1000 });
  assert.equal(next.picture.byteLength, 12);
  assert.deepEqual(calls, ['native', 'native-half']);
});

test('desktop: a late native rejection lifts the quarantine without starting a fallback for the timed-out request', async () => {
  let fail!: (reason: Error) => void;
  const pending = new Promise<ArrayBuffer>((_, reject) => { fail = reject; });
  const { deps, calls } = fakes(true, true, pending);
  const develop = createDevelopService(deps);
  await assert.rejects(develop.developFull(raw, { timeoutMs: 5 }), RawDevelopTimedOut);
  fail(new Error('late native failure'));
  await pending.catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal((await develop.developHalf(raw)).picture.byteLength, 12);
  assert.deepEqual(calls, ['native', 'native-half']);
});

test('desktop half: a failed native develop falls back to WebAssembly\'s quick half develop', async () => {
  const { deps, calls } = fakes(true, true, undefined, Promise.reject(new Error('IPC error')));
  let told = 0;
  const half = await createDevelopService(deps).developHalf(raw, { timeoutMs: 1000, onFallback: () => { told += 1; } });
  assert.deepEqual(calls, ['native-half', 'wasm-half:1000']);
  assert.deepEqual(half.fullSize, { width: 40, height: 30 });
  assert.equal(told, 1);
});

test('when both decoders fail the develop fails, after exactly one fallback (never a loop)', async () => {
  const { deps, calls } = fakes(true, true, Promise.reject(new Error('native failed')));
  deps.developWasm = async () => { calls.push('wasm'); throw new Error('wasm failed too'); };
  let told = 0;
  await assert.rejects(createDevelopService(deps).developFull(raw, { onFallback: () => { told += 1; } }), /wasm failed too/);
  assert.deepEqual(calls, ['native', 'wasm']);
  assert.equal(told, 1);
});

test('no WebAssembly decoder here: the native error stands and nobody is told of a fallback', async () => {
  const { deps, calls } = fakes(true, false, Promise.reject(new Error('native failed')));
  let told = 0;
  await assert.rejects(createDevelopService(deps).developFull(raw, { onFallback: () => { told += 1; } }), /native failed/);
  assert.deepEqual(calls, ['native']);
  assert.equal(told, 0);
});

test('a working native develop never touches WebAssembly or the fallback, and the browser path is unchanged', async () => {
  const desktop = fakes(true, true);
  let told = 0;
  await createDevelopService(desktop.deps).developFull(raw, { onFallback: () => { told += 1; } });
  assert.deepEqual(desktop.calls, ['native']);
  const browser = fakes(false, true);
  await createDevelopService(browser.deps).developFull(raw, { timeoutMs: 7, onFallback: () => { told += 1; } });
  await createDevelopService(browser.deps).developHalf(raw, { timeoutMs: 7, onFallback: () => { told += 1; } });
  assert.deepEqual(browser.calls, ['wasm:7', 'wasm-half:7']);
  assert.equal(told, 0);
});

test('the pipeline runs its own half develop only where edits use WebAssembly: never beside the native develop', () => {
  assert.equal(pipelineDevelops('wasm'), true, 'browser, phone, tablet: unchanged');
  assert.equal(pipelineDevelops('native'), false, 'desktop app: its WebAssembly half develop would never be used');
  assert.equal(pipelineDevelops('none'), false);
});

test('the apps develop edit previews with the native half develop; when it fails, WebAssembly\'s half, once', async () => {
  const half = { picture: new ArrayBuffer(24), fullSize: { width: 8256, height: 5504 } };
  const ok = fakes(true, true);
  const okCalls = ok.calls;
  const withHalf: DevelopDeps = { ...ok.deps, developNativeHalf: async () => { okCalls.push('native-half'); return half; } };
  assert.equal(await createDevelopService(withHalf).developHalf(raw, { timeoutMs: 1000 }), half);
  assert.deepEqual(okCalls, ['native-half'], 'the full native develop is not used for a preview');

  const failing = fakes(true, true);
  const told: unknown[] = [];
  const broken: DevelopDeps = { ...failing.deps, developNativeHalf: async () => { failing.calls.push('native-half'); throw new Error('unknown command'); } };
  const fallback = await createDevelopService(broken).developHalf(raw, { timeoutMs: 1000, onFallback: (error) => told.push(error) });
  assert.deepEqual(failing.calls, ['native-half', 'wasm-half:1000'], 'an older phone build without the command falls back to WebAssembly');
  assert.equal(told.length, 1);
  assert.deepEqual(fallback.fullSize, { width: 40, height: 30 });
});

test('a desktop develop from disk never reads the original into the page; WebAssembly reads it only as the fallback', async () => {
  const { deps, calls } = fakes(true, true);
  const develop = createDevelopService(deps);
  let reads = 0;
  const original = async () => { reads += 1; return raw; };
  const buffer = await develop.developFullFrom(async () => { calls.push('native-at'); return new ArrayBuffer(24); }, original, { timeoutMs: 1000 });
  assert.equal(buffer.byteLength, 24);
  assert.equal(reads, 0);
  assert.deepEqual(calls, ['native-at']);

  const told: unknown[] = [];
  const fellBack = await develop.developFullFrom(async () => { throw new Error('native failed'); }, original, { timeoutMs: 1000, onFallback: (e) => told.push(e) });
  assert.equal(fellBack.byteLength, 32);
  assert.equal(reads, 1);
  assert.equal(told.length, 1);
});

test('a develop from disk where there is no native decoder reads the original and develops it as before', async () => {
  const { deps, calls } = fakes(false, true);
  const develop = createDevelopService(deps);
  const buffer = await develop.developFullFrom(async () => { throw new Error('never called'); }, async () => raw, { timeoutMs: 7 });
  assert.equal(buffer.byteLength, 32);
  assert.deepEqual(calls, ['wasm:7']);
});

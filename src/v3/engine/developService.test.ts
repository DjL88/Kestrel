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
    developWasmRecovery: async (_file, ev, half, options) => {
      calls.push(`wasm-recovery:${ev}:${half ? 'half' : 'full'}:${options.timeoutMs ?? '-'}:${'recoveryEv' in options ? 'leaked' : 'clean'}`);
      return { picture: new ArrayBuffer(half ? 4 : 64), fullSize: { width: 40, height: 30 } };
    },
    developWasmRecoveryFrom: async (_file, ev, seed, options) => {
      calls.push(`wasm-recovery-from:${ev}:${seed.picture.byteLength}:${seed.settings.byteLength}:${'recoverySeed' in options ? 'leaked' : 'clean'}`);
      return { picture: new ArrayBuffer(6), fullSize: { width: 40, height: 30 } };
    },
    developNativeRecovery: async (_file, ev, half) => { calls.push(`native-recovery:${ev}:${half ? 'half' : 'full'}`); return { picture: new ArrayBuffer(half ? 2 : 128), fullSize: half ? { width: 40, height: 30 } : null }; },
    recoveryOffset: async () => { calls.push('offset'); return -1.5; },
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

test('the recovery develop: native on desktop (half for edits, full for exports), WebAssembly in the browser; absent or 0 is the usual route', async () => {
  for (const native of [true, false]) {
    const { deps, calls } = fakes(native, true);
    const develop = createDevelopService(deps);
    const half = await develop.developHalf(raw, { recoveryEv: -1.25, timeoutMs: 50 });
    assert.equal(half.picture.byteLength, native ? 2 : 4);
    assert.deepEqual(half.fullSize, { width: 40, height: 30 });
    assert.equal((await develop.developFull(raw, { recoveryEv: -1.25 })).byteLength, native ? 128 : 64);
    assert.equal(await develop.recoveryOffset(raw), -1.5);
    await develop.developFull(raw, { recoveryEv: 0 });
    await develop.developFull(raw, {});
    assert.deepEqual(calls, native
      ? ['native-recovery:-1.25:half', 'native-recovery:-1.25:full', 'offset', 'native', 'native']
      : ['wasm-recovery:-1.25:half:50:clean', 'wasm-recovery:-1.25:full:-:clean', 'offset', 'wasm:-', 'wasm:-']);
  }
});

test('desktop: a failed native recovery develop falls back once to WebAssembly, and says so', async () => {
  const { deps, calls } = fakes(true, true);
  deps.developNativeRecovery = async () => { calls.push('native-recovery'); throw new Error('bridge'); };
  const told: unknown[] = [];
  const develop = createDevelopService(deps);
  assert.equal((await develop.developHalf(raw, { recoveryEv: -1, onFallback: (e) => told.push(e) })).picture.byteLength, 4);
  assert.deepEqual(calls, ['native-recovery', 'wasm-recovery:-1:half:-:clean']);
  assert.equal(told.length, 1);
});

test('no WebAssembly decoder: the native recovery develop still runs, its failure stands, and no offset is offered', async () => {
  const { deps, calls } = fakes(true, false);
  const develop = createDevelopService(deps);
  assert.equal((await develop.developFull(raw, { recoveryEv: -1 })).byteLength, 128);
  deps.developNativeRecovery = async () => { throw new Error('bridge'); };
  await assert.rejects(develop.developFull(raw, { recoveryEv: -1 }), /bridge/);
  assert.equal(await develop.recoveryOffset(raw), null);
  assert.deepEqual(calls, ['native-recovery:-1:full']);
  const none = createDevelopService(fakes(false, false).deps);
  await assert.rejects(none.developFull(raw, { recoveryEv: -1 }), /cannot bring highlights back/);
});

test('a kept default half develop and its frame settings: the browser half recovery is made from them; the native route, full size and no seed are unchanged', async () => {
  const seed = { picture: new ArrayBuffer(10), settings: new ArrayBuffer(3) };
  const web = fakes(false, true);
  const develop = createDevelopService(web.deps);
  assert.equal((await develop.developHalf(raw, { recoveryEv: -2, recoverySeed: seed })).picture.byteLength, 6);
  await develop.developFull(raw, { recoveryEv: -2, recoverySeed: seed });
  await develop.developHalf(raw, { recoveryEv: -2 });
  assert.deepEqual(web.calls, ['wasm-recovery-from:-2:10:3:clean', 'wasm-recovery:-2:full:-:clean', 'wasm-recovery:-2:half:-:clean']);
  const desktop = fakes(true, true);
  await createDevelopService(desktop.deps).developHalf(raw, { recoveryEv: -2, recoverySeed: seed });
  assert.deepEqual(desktop.calls, ['native-recovery:-2:half']);
});

test('a recovery export from disk: the app develops the linked original with the highlights back; WebAssembly recovery is the fallback', async () => {
  const { deps, calls } = fakes(true, true);
  const develop = createDevelopService(deps);
  let reads = 0;
  const original = async () => { reads += 1; return raw; };
  const told: unknown[] = [];
  const fellBack = await develop.developFullFrom(async () => { throw new Error('native failed'); }, original, { recoveryEv: -1.5, onFallback: (e) => told.push(e) });
  assert.equal(fellBack.byteLength, 64, 'the WebAssembly recovery develop, not the default one');
  assert.deepEqual(calls, ['wasm-recovery:-1.5:full:-:clean']);
  assert.equal(reads, 1);
  assert.equal(told.length, 1);
});

test('a native preparation deadline does not invoke the decoder or fall back to WASM', async () => {
  const { invokeNativeDevelop } = await import('../../providers/rawDevelop');
  const { deps, calls } = fakes(true, true);
  let finish!: (bytes: ArrayBuffer) => void;
  const reading = new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
  const file = { size: 16, arrayBuffer: () => { calls.push('reading'); return reading; } } as unknown as Blob;
  const invoke = async <T,>() => { calls.push('native IPC'); return new ArrayBuffer(16) as T; };
  deps.developNative = (raw, signal) => invokeNativeDevelop('develop_raw_rgb16', raw, { invoke, android: false, signal });
  const service = createDevelopService(deps);
  await assert.rejects(service.developFull(file, { timeoutMs: 5 }), RawDevelopTimedOut);
  await assert.rejects(service.developHalf(raw), RawDevelopTimedOut);
  assert.deepEqual(calls, ['reading'], 'the in-flight read is still accounted for');
  finish(new ArrayBuffer(16));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await service.developHalf(raw);
  assert.deepEqual(calls, ['reading', 'native-half'], 'the late read was discarded; the next request can proceed');
});

test('a linked native develop receives the deadline signal and never falls back after it expires', async () => {
  const { deps, calls } = fakes(true, true);
  const develop = createDevelopService(deps);
  let signal: AbortSignal | undefined;
  let finish!: () => void;
  const release = new Promise<void>((resolve) => { finish = resolve; });
  const options = { timeoutMs: 5 };
  await assert.rejects(develop.developFullFrom(async (deadline?: AbortSignal) => {
    signal = deadline;
    await release;
    deadline?.throwIfAborted();
    return new ArrayBuffer(24);
  }, async () => raw, options), RawDevelopTimedOut);
  assert.equal(signal?.aborted, true);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, []);
});

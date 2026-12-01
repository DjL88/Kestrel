/**
 * Where V3 develops a RAW: the desktop app's native command (through the provider, mocked here), the browser's
 * WebAssembly decoder, or nowhere.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevelopService, type DevelopDeps } from './developService';
import { RawDevelopTimedOut } from '../../providers/rawWasm';

function fakes(native: boolean, web: boolean, nativeResult?: Promise<ArrayBuffer>) {
  const calls: string[] = [];
  const deps: DevelopDeps = {
    native: () => native,
    web: () => web,
    developNative: async () => { calls.push('native'); return nativeResult ? nativeResult : new ArrayBuffer(16); },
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

test('the half-size develop is WebAssembly\'s half in the browser, and the full native develop on desktop (no native half yet)', async () => {
  const head = new ArrayBuffer(16);
  new DataView(head).setUint32(0, 6000, true);
  new DataView(head).setUint32(4, 4000, true);
  const desktop = fakes(true, true, Promise.resolve(head));
  const native = await createDevelopService(desktop.deps).developHalf(raw, { timeoutMs: 1000 });
  assert.deepEqual(desktop.calls, ['native']);
  assert.equal(native.picture, head);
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

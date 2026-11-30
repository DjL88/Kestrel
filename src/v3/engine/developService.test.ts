/**
 * Where V3 develops a RAW: the desktop app's native command (through the provider, mocked here), the browser's
 * WebAssembly decoder, or nowhere. And the bigger camera preview is shown before the 512 px tile.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevelopService, type DevelopDeps } from './developService';
import { RawDevelopTimedOut } from '../../providers/rawWasm';
import { createLargePreviews } from './largePreview';
import { shownPictureUrl } from '../ui/editStatus';

function fakes(native: boolean, web: boolean, nativeResult?: Promise<ArrayBuffer>) {
  const calls: string[] = [];
  const deps: DevelopDeps = {
    native: () => native,
    web: () => web,
    developNative: async () => { calls.push('native'); return nativeResult ? nativeResult : new ArrayBuffer(16); },
    developWasm: async (_file, options) => { calls.push(`wasm:${options.timeoutMs ?? '-'}`); return new ArrayBuffer(32); },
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

test('the half-size develop is the full one for now, on both routes', async () => {
  const desktop = fakes(true, true);
  await createDevelopService(desktop.deps).developHalf(raw);
  assert.deepEqual(desktop.calls, ['native']);
  const browser = fakes(false, true);
  await createDevelopService(browser.deps).developHalf(raw);
  assert.deepEqual(browser.calls, ['wasm:-']);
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

test('Edit shows the edited picture, else the larger camera preview, else the tile', () => {
  const edit = { afterUrl: null } as unknown as Parameters<typeof shownPictureUrl>[0]['edit'];
  assert.equal(shownPictureUrl({ edit, previewUrl: 'blob:preview', thumbUrl: 'blob:thumb' }), 'blob:preview');
  assert.equal(shownPictureUrl({ edit, previewUrl: null, thumbUrl: 'blob:thumb' }), 'blob:thumb');
  assert.equal(shownPictureUrl({ edit, thumbUrl: 'blob:thumb' }), 'blob:thumb');
  const edited = { afterUrl: 'blob:after' } as unknown as typeof edit;
  assert.equal(shownPictureUrl({ edit: edited, previewUrl: 'blob:preview', thumbUrl: 'blob:thumb' }), 'blob:after');
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('large previews: one made at a time, the newest ask waits, and only the last few are kept', async () => {
  const made: string[] = [];
  const revoked: string[] = [];
  const shown = new Map<string, string | null>();
  const pending = new Map<string, (blob: Blob | null) => void>();
  const previews = createLargePreviews({
    make: (file) => new Promise((resolve) => { const id = (file as Blob & { id: string }).id; made.push(id); pending.set(id, resolve); }),
    urlFor: (blob) => `blob:${(blob as Blob & { id: string }).id}`,
    revoke: (url) => { revoked.push(url); },
    onChange: (id, url) => { shown.set(id, url); },
  }, 2);
  const file = (id: string) => Object.assign(new Blob(['x']), { id });
  previews.want('a', file('a'));
  previews.want('b', file('b'));
  previews.want('c', file('c')); // replaces b, still waiting
  assert.deepEqual(made, ['a']);
  pending.get('a')!(file('a'));
  await tick();
  assert.equal(shown.get('a'), 'blob:a');
  assert.deepEqual(made, ['a', 'c']);
  pending.get('c')!(file('c'));
  await tick();
  previews.want('d', file('d'));
  pending.get('d')!(file('d'));
  await tick();
  // Kept two: a was the oldest, so it was revoked and its photo went back to the tile.
  assert.deepEqual(revoked, ['blob:a']);
  assert.equal(shown.get('a'), null);
  assert.equal(shown.get('d'), 'blob:d');
  // A RAW with no preview is not asked again.
  previews.want('e', file('e'));
  pending.get('e')!(null);
  await tick();
  previews.want('e', file('e'));
  assert.equal(made.filter((id) => id === 'e').length, 1);
  previews.clear();
  assert.deepEqual(revoked.sort(), ['blob:a', 'blob:c', 'blob:d']);
});

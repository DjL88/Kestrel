/**
 * The licence-gated door V3 uses for models (src/providers/v3Models/gate.ts): RED, unknown and switched-off packs are
 * refused before any request; consent is recorded on download and forgotten on removal; files are only ever returned
 * after their pinned checksum; and the decision falls back to classical code whenever a pack is not ready.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

const memory = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v); } },
});

const { parseSwitchDoc, setOwnerSwitches } = await import('../core/featureSwitches');
const { BIREFNET_LITE, SAM21_TINY, SIGLIP2_BASE } = await import('../core/optionalModels');
const gate = await import('./v3Models/gate');
import type { LicenceRegistry } from '../core/modelLicences';
import type { PackDeps, PackStore } from './optionalModels';

function memoryStore(): PackStore & { map: Map<string, Blob> } {
  const map = new Map<string, Blob>();
  return {
    map,
    get: async (c, k) => map.get(`${c}|${k}`),
    has: async (c, k) => map.has(`${c}|${k}`),
    put: async (c, k, b) => { map.set(`${c}|${k}`, b); },
    remove: async (c, k) => { map.delete(`${c}|${k}`); },
  };
}
const refusingFetch = (calls: string[]): typeof fetch => (async (url: string) => { calls.push(String(url)); return new Response(new Blob([new Uint8Array(16)]).stream()); }) as unknown as typeof fetch;
// A build with the signed manifest: every pack file resolves to an address (the digest is still checked).
const withManifest = (store: PackStore, calls: string[]): PackDeps => ({ store, fetch: refusingFetch(calls), resolveUrl: async (model, role) => `https://models.example.test/${model.id}/${role}` });

test('only V3 packs with a non-RED licence entry and no owner switch off are permitted', () => {
  setOwnerSwitches(null);
  assert.equal(gate.v3PackModel(SIGLIP2_BASE.id)?.id, SIGLIP2_BASE.id);
  assert.equal(gate.v3PackModel(SAM21_TINY.id)?.id, SAM21_TINY.id);
  assert.equal(gate.v3PackModel('rfdetr-nano-fp16')?.id, 'rfdetr-nano-fp16');
  assert.equal(gate.v3PackModel('bioclip2-image-fp16')?.id, 'bioclip2-image-fp16');
  assert.equal(gate.v3PackModel(BIREFNET_LITE.id), null, 'BiRefNet (RED) is never V3\'s');
  assert.equal(gate.v3PackModel('efficientsam-ti-fp16'), null);
  assert.equal(gate.v3PackModel('no-such-pack'), null);
  assert.equal(gate.v3PackVerdict(BIREFNET_LITE.id), 'red');
  // If the registry ever turned a pack RED, the door would refuse it with no other change.
  const redRegistry: LicenceRegistry = { schema: 1, policy: 'p', models: [{ id: SIGLIP2_BASE.id, name: 'x', ids: [SIGLIP2_BASE.id], files: [], feature: 'f', where: 'download', shipDefault: false,
    codeLicence: 'x', weightsLicence: 'x', trainingData: 'x', verdict: 'red', reason: 'x', sources: ['x'], reviewed: '2026-11-30', notice: 'x' }] };
  assert.equal(gate.v3PackModel(SIGLIP2_BASE.id, redRegistry), null);
  assert.equal(gate.v3PackModel(SAM21_TINY.id, redRegistry), null, 'no entry at all is refused too');
  setOwnerSwitches(parseSwitchDoc({ 'subject-outline': { device: false } }));
  assert.equal(gate.v3PackModel(SAM21_TINY.id), null, 'the owner kill switch refuses it');
  assert.equal(gate.v3PackModel(SIGLIP2_BASE.id)?.id, SIGLIP2_BASE.id, 'other packs are untouched');
  setOwnerSwitches(null);
});

test('refused packs make no request; a download records consent and never keeps a file that fails its checksum', async () => {
  setOwnerSwitches(null);
  memory.clear();
  const calls: string[] = [];
  const store = memoryStore();
  await assert.rejects(gate.downloadV3Pack(BIREFNET_LITE.id, () => undefined, undefined, withManifest(store, calls)), gate.V3PackRefused);
  assert.deepEqual(calls, []);
  assert.equal(gate.v3PackConsented(BIREFNET_LITE.id), false);
  await assert.rejects(gate.downloadV3Pack(SIGLIP2_BASE.id, () => undefined, undefined, withManifest(store, calls)), /checksum|larger/);
  assert.equal(calls.length, 1, 'one request, for the one file');
  assert.equal(store.map.size, 0, 'nothing kept');
  assert.equal(gate.v3PackConsented(SIGLIP2_BASE.id), true, 'the person agreed, so a retry need not ask again');
  await gate.removeV3Pack(SIGLIP2_BASE.id, withManifest(store, calls));
  assert.equal(gate.v3PackConsented(SIGLIP2_BASE.id), false, 'removing forgets the consent');
});

test('a stored file that does not match its pin is never returned', async () => {
  setOwnerSwitches(null);
  const store = memoryStore();
  const deps = withManifest(store, []);
  for (const [role, file] of Object.entries(SAM21_TINY.files)) await store.put(SAM21_TINY.cache, `${SAM21_TINY.id}/${role}#${file.sha256}`, new Blob([new Uint8Array(8)]));
  await assert.rejects(gate.readV3PackFile(SAM21_TINY.id, 'encoder', deps), /integrity/);
  await assert.rejects(gate.readSam21Graphs(deps), /has not been downloaded/, 'the damaged copy was removed, so it must be downloaded again');
  await assert.rejects(gate.readV3PackFile(BIREFNET_LITE.id, 'model', deps), gate.V3PackRefused);
});

test('the decision for V3: consent first, then the model only when every file is on this device', async () => {
  setOwnerSwitches(null);
  memory.clear();
  const store = memoryStore();
  const deps = withManifest(store, []);
  let state = await gate.v3PackState('subjectLabels', { deps, device: 'phone' });
  assert.deepEqual(state.decision, { use: 'fallback', fallback: 'finderClassesOrUnknown', why: 'needs-consent', packId: SIGLIP2_BASE.id });
  assert.equal(state.bytes, 94553333);
  gate.setV3PackConsent(SIGLIP2_BASE.id, true);
  state = await gate.v3PackState('subjectLabels', { deps, device: 'phone' });
  assert.equal(state.decision.use === 'fallback' && state.decision.why, 'not-downloaded');
  await store.put(SIGLIP2_BASE.cache, `${SIGLIP2_BASE.id}/model#${SIGLIP2_BASE.files.model.sha256}`, new Blob([new Uint8Array(1)]));
  state = await gate.v3PackState('subjectLabels', { deps, device: 'phone' });
  assert.deepEqual(state.decision, { use: 'model', packId: SIGLIP2_BASE.id });
  // SAM 2.1 is a desktop pack: on a phone V3 uses the classical mask.
  const phone = await gate.v3PackState('subjectOutline', { deps, device: 'phone' });
  assert.equal(phone.decision.use === 'fallback' && phone.decision.why, 'device');
  // The person can turn a role off; the classical path is used.
  const off = await gate.v3PackState('subjectLabels', { deps, device: 'phone', choices: { subjectLabels: false } });
  assert.equal(off.decision.use === 'fallback' && off.decision.why, 'person-off');
  // A build with no address for the pack never offers it.
  const none = await gate.v3PackState('subjectLabels', { deps: { store, fetch: refusingFetch([]) }, device: 'phone' });
  assert.equal(none.decision.use === 'fallback' && none.decision.why, 'not-offered');
  setOwnerSwitches(parseSwitchDoc({ 'subject-labels': { device: false } }));
  const killed = await gate.v3PackState('subjectLabels', { deps, device: 'phone' });
  assert.equal(killed.decision.use === 'fallback' && killed.decision.why, 'owner-off');
  setOwnerSwitches(null);
});

test('the SigLIP 2 label vectors load through the door', async () => {
  setOwnerSwitches(null);
  const file = await gate.readSiglip2LabelVectors();
  assert.equal(file.labels.length, 24);
  setOwnerSwitches(parseSwitchDoc({ 'subject-labels': { device: false } }));
  await assert.rejects(gate.readSiglip2LabelVectors(), gate.V3PackRefused);
  setOwnerSwitches(null);
});

test('bundled first (owner, 1 Dec 2026): a pack the installer carries is used at once, with no consent, no download and nothing to remove', async () => {
  setOwnerSwitches(null);
  memory.clear();
  const calls: string[] = [];
  const store = memoryStore();
  const { RFDETR_NANO, BIOCLIP2 } = await import('../core/optionalModels');
  // No address and no manifest: only the installer's own copy. A download would have nowhere to go.
  const deps: PackDeps = { store, fetch: refusingFetch(calls), bundled: new Set([SIGLIP2_BASE.id, RFDETR_NANO.id, SAM21_TINY.id, BIOCLIP2.id]) };
  for (const role of ['subjectLabels', 'subjectBoxes', 'subjectOutline', 'speciesBestPicks'] as const) {
    const state = await gate.v3PackState(role, { deps, device: 'desktop', bestOrPick: true });
    assert.equal(state.decision.use, 'model', `${role} runs its bundled pack`);
    assert.equal(state.bundled, true, `${role} is said to be built in`);
  }
  assert.equal(gate.v3PackConsented(SIGLIP2_BASE.id), false, 'no consent was asked for or recorded');
  assert.deepEqual(calls, [], 'deciding touches no network');
  // Reading goes to the installer's own file, and the pinned SHA-256 is still checked (this stand-in does not match).
  await assert.rejects(gate.readV3PackFile(SIGLIP2_BASE.id, 'model', deps), /integrity check/);
  assert.deepEqual(calls, ['/models/siglip2-base-p16-224-vision-int8.onnx']);
  assert.equal(store.map.size, 0, 'nothing was downloaded or kept');
  await gate.removeV3Pack(SIGLIP2_BASE.id, deps);
  const after = await gate.v3PackState('subjectLabels', { deps, device: 'desktop' });
  assert.equal(after.decision.use, 'model', 'a built-in pack cannot be removed; the person turns it off instead');
  // Turned off by the person, or by the owner's switch, the built-in pack is not used.
  const off = await gate.v3PackState('subjectLabels', { deps, device: 'desktop', choices: { subjectLabels: false } });
  assert.equal(off.decision.use === 'fallback' && off.decision.why, 'person-off');
  setOwnerSwitches(parseSwitchDoc({ 'subject-labels': { device: false } }));
  const killed = await gate.v3PackState('subjectLabels', { deps, device: 'desktop' });
  assert.equal(killed.decision.use === 'fallback' && killed.decision.why, 'owner-off');
  assert.equal(killed.bundled, false, 'a switched-off pack is not reported as built in');
  setOwnerSwitches(null);
  // A pack this copy does not carry stays a download, and is said to be one.
  const notCarried = await gate.v3PackState('subjectLabels', { deps: withManifest(store, []), device: 'desktop' });
  assert.equal(notCarried.bundled, false);
  assert.equal(notCarried.decision.use === 'fallback' && notCarried.decision.why, 'needs-consent');
});

test('the desktop installer list carries every V3 pack, every file, with the app\'s own pins', async () => {
  const { readFileSync } = await import('node:fs');
  const { OPTIONAL_MODELS } = await import('../core/optionalModels');
  const { V3_MODEL_PACKS } = await import('../core/v3ModelPacks');
  const list = JSON.parse(readFileSync(new URL('../../models/desktop-packs.json', import.meta.url), 'utf8')) as { files: { pack: string; file: string; sha256: string; bytes: number; pending?: boolean }[] };
  for (const pack of V3_MODEL_PACKS) {
    const model = OPTIONAL_MODELS.find((m) => m.id === pack.packId);
    assert.ok(model, pack.packId);
    for (const file of Object.values(model.files)) {
      const entry = list.files.find((e) => e.file === file.file);
      assert.ok(entry, `${file.file} (${pack.packId}) is in models/desktop-packs.json`);
      assert.deepEqual([entry.pack, entry.sha256, entry.bytes], [pack.packId, file.sha256, file.bytes], `${file.file} pin`);
    }
  }
  assert.ok(!list.files.some((e) => /^species-|birefnet|efficientsam|nafnet/.test(e.file)), 'no RED or excluded file');
});

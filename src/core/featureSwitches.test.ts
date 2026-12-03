import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NO_SWITCHES, SWITCHABLE_FEATURES, assertModelAllowed, ownerSwitchOff, ownerSwitchOffForFeature, ownerSwitchOffForModel, ownerSwitchOffForPreview,
  parseSwitchDoc, setOwnerSwitches, SwitchedOffError, switchableFeature, switchedOff,
} from './featureSwitches';
import { FEATURE_NAMES, evaluateFeature, featureAvailable } from './features';
import { PREVIEW_FEATURES, previewOn } from './previewFeatures';
import { OPTIONAL_MODELS } from './optionalModels';

const full = { fullEditor: true } as never;
test.afterEach(() => setOwnerSwitches(null));

test('the registry has stable unique ids, two scopes at most, and every part is real', () => {
  const ids = SWITCHABLE_FEATURES.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  const previews = new Set(PREVIEW_FEATURES.map((p) => p.id as string));
  for (const f of SWITCHABLE_FEATURES) {
    assert.match(f.id, /^[a-z][a-z0-9-]{2,40}$/);
    assert.ok(f.name && f.description && f.owner && f.offEffect, f.id);
    assert.ok(f.scopes.length >= 1 && f.scopes.every((s) => s === 'device' || s === 'cloud'));
    for (const p of f.previews ?? []) assert.ok(previews.has(p), `${f.id}: unknown preview ${p}`);
    for (const name of f.features ?? []) assert.ok((FEATURE_NAMES as string[]).includes(name), `${f.id}: unknown feature ${name}`);
  }
  // Every optional model pack a build can download is covered by a switch.
  for (const pack of OPTIONAL_MODELS) assert.ok(SWITCHABLE_FEATURES.some((f) => f.modelIds?.includes(pack.id)), `${pack.id} has no switch`);
  assert.ok(ids.includes('cloud-processing') && ids.includes('own-ai-second-opinion') && ids.includes('linked-photos'));
  // Switches for V2-only features were removed with V2 (wiring audit, 3 Dec): they switched nothing in V3.
  for (const gone of ['enhance-loop', 'finish-best', 'flight-batch', 'on-image-advice', 'verification-chain']) assert.ok(!ids.includes(gone), gone);
  // Server-only switches have no device side to show the owner.
  for (const id of ['cloud-recipe', 'cloud-storage']) assert.deepEqual(switchableFeature(id)?.scopes, ['cloud'], id);
});

test('with no list at all (offline, first run) amber and green features are as shipped, and licence-red models are OFF', () => {
  setOwnerSwitches(null);
  for (const id of ['subject-mask-model', 'fine-edge-mask', 'tap-to-select', 'species-id']) {
    assert.equal(switchableFeature(id)?.licence.verdict, 'red', id);
    assert.equal(ownerSwitchOff(id), true, `${id} is off by default`);
  }
  for (const name of ['u2netp', 'birefnet-lite-w16', 'efficientsam-ti-fp16', 'efficientsam-ti-fp16.decoder', 'bioclip-image-int8']) assert.equal(ownerSwitchOffForModel(name), true, name);
  assert.equal(featureAvailable('speciesId', full), false);
  // Amber and green stay on: denoise, CLIP, detectors, similarity, previews, and the owner's 30 Nov 2026 packs (SigLIP 2, SAM 2.1, BioCLIP 2).
  for (const name of ['clip-gate', 'clip-vit-b32-text-int8', 'yolox-tiny', 'rfdetr-nano-fp16', 'dinov2-small-fp16', 'markings-reader',
    'siglip2-base-p16-224-int8', 'sam21-hiera-tiny', 'sam21-hiera-tiny.encoderdata', 'bioclip2-image-fp16']) assert.equal(ownerSwitchOffForModel(name), false, name);
  assert.equal(ownerSwitchOffForPreview('enhanceLoop'), false);
  for (const f of SWITCHABLE_FEATURES) {
    // The 28 Nov 2026 audit, or the owner's decision of 30 Nov 2026 on the packs the primary-source review found low risk.
    assert.ok(f.licence.reason && ['2026-11-28', '2026-11-30'].includes(f.licence.reportDate), f.id);
    assert.equal(f.defaultOn === false, f.licence.verdict === 'red', `${f.id}: only red is off by default for the whole feature`);
  }
  assert.equal(switchableFeature('learned-denoise')?.licence.verdict, 'amber');
  // Learned denoise (NAFNet) is off on this device by default for a measured quality reason, not the licence; the cloud scope has no neural model and stays on.
  assert.equal(ownerSwitchOffForModel('nafnet-sidd-w32-w16'), true);
  assert.equal(ownerSwitchOff('learned-denoise'), true);
  assert.equal(switchedOff(NO_SWITCHES, 'learned-denoise', 'cloud'), false);
  assert.match(switchableFeature('learned-denoise')?.offByDefault?.reason ?? '', /36%.*94%/);
  assert.equal(SWITCHABLE_FEATURES.filter((f) => f.offByDefault).map((f) => f.id).join(), 'learned-denoise', 'only the owner-decided features are off by default for a non-licence reason');
  assert.equal(switchableFeature('category-gate')?.licence.verdict, 'amber');
});

test('the owner can switch a red feature on explicitly, and reset puts it back off', () => {
  setOwnerSwitches(parseSwitchDoc({ 'species-id': { device: true } }));
  assert.equal(ownerSwitchOffForModel('bioclip-image-int8'), false);
  assert.equal(featureAvailable('speciesId', full), true);
  setOwnerSwitches(parseSwitchDoc({}));
  assert.equal(ownerSwitchOffForModel('bioclip-image-int8'), true);
});

test('the default is current behaviour for the rest, and a missing list is harmless', () => {
  setOwnerSwitches(null);
  assert.deepEqual(parseSwitchDoc(undefined), NO_SWITCHES);
  assert.deepEqual(parseSwitchDoc('x'), NO_SWITCHES);
});

test('a damaged or newer list never breaks an older app: unknown ids, scopes and values are dropped', () => {
  assert.deepEqual(parseSwitchDoc({ 'species-id': { device: false, cloud: false, extra: false }, 'future-thing': { device: false }, 'enhance-loop': { device: true }, 'linked-photos': { device: true }, 'fine-edge-mask': 'off' }),
    { 'species-id': { device: false }, 'linked-photos': { device: true } }, 'cloud is not a scope of species-id, and unknown ids and non-booleans are ignored');
});

test('an off switch stops a model by its catalogue or session id, and only that model', () => {
  setOwnerSwitches(parseSwitchDoc({ 'tap-to-select': { device: false }, 'subject-mask-model': { device: true } }));
  assert.equal(ownerSwitchOffForModel('efficientsam-ti-fp16'), true);
  assert.equal(ownerSwitchOffForModel('efficientsam-ti-fp16.encoder'), true);
  assert.equal(ownerSwitchOffForModel('u2netp'), false, 'owner switched the red mask model on');
  assert.equal(ownerSwitchOffForModel('dinov2-small-fp16'), false);
  assert.throws(() => assertModelAllowed('efficientsam-ti-fp16.decoder'), (e: unknown) => e instanceof SwitchedOffError && e.message === 'This is not available right now.');
  assert.doesNotThrow(() => assertModelAllowed('u2netp'));
});

test('an off switch hides a preview even when this device turned it on, and never turns one on', () => {
  const storage = { getItem: (k: string) => (k === 'kestrel.preview.subject-box-zoom.v1' ? '1' : null) };
  assert.equal(previewOn('subjectBoxZoom', storage), true);
  setOwnerSwitches(parseSwitchDoc({ 'subject-detector': { device: false } }));
  assert.equal(previewOn('subjectBoxZoom', storage), false);
  setOwnerSwitches(parseSwitchDoc({ 'subject-detector': { device: true } }));
  assert.equal(previewOn('subjectBoxZoom', { getItem: () => null }), false, 'on-switch alone enables nothing');
});

test('an off switch closes a flagged feature, but never an essential one', () => {
  setOwnerSwitches(parseSwitchDoc({ 'species-id': { device: true }, 'own-ai-second-opinion': { device: false }, 'cloud-processing': { device: false } }));
  assert.equal(featureAvailable('onlineAi', full), false);
  assert.equal(evaluateFeature('speciesId', full).on, true);
  assert.equal(evaluateFeature('onlineAi', full).reason, 'kill-switch');
  assert.equal(ownerSwitchOffForFeature('cloudAssist'), true);
  for (const essential of ['import', 'basicEditing', 'export', 'localBackup'] as const) assert.equal(featureAvailable(essential, full), true);
  assert.equal(switchableFeature('species-id')?.features?.includes('import' as never), false);
});

test('the device copy is replaced whole by each new verified list, so switching back on works', () => {
  setOwnerSwitches(parseSwitchDoc({ 'photo-similarity': { device: false } }));
  assert.equal(ownerSwitchOffForModel('dinov2-small-fp16'), true);
  setOwnerSwitches(parseSwitchDoc({}));
  assert.equal(ownerSwitchOffForModel('dinov2-small-fp16'), false);
});

test('the owner can still switch learned denoise on for this device, and reset puts it back off', () => {
  setOwnerSwitches(parseSwitchDoc({ 'learned-denoise': { device: true } }));
  assert.equal(ownerSwitchOffForModel('nafnet-sidd-w32-w16'), false);
  setOwnerSwitches(parseSwitchDoc({}));
  assert.equal(ownerSwitchOffForModel('nafnet-sidd-w32-w16'), true);
  setOwnerSwitches(null);
});

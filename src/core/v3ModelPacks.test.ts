/**
 * The V3 model packs (owner decisions of 30 Nov 2026): each is a real catalogue pack with pinned files, a non-RED licence
 * entry and an owner switch; BiRefNet and the other RED models are never V3's; and with every pack off V3 falls back to
 * classical code for every role.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { SWITCHABLE_FEATURES, defaultOn } from './featureSwitches.ts';
import { entryFor, type LicenceRegistry } from './modelLicences.ts';
import { BIOCLIP2, BIREFNET_LITE, OPTIONAL_MODELS, RFDETR_NANO, RTMPOSE_AP10K, SAM21_EXTERNAL_DATA, SAM21_TINY, SIGLIP2_BASE, packAssetId } from './optionalModels.ts';
import { V3_MODEL_PACKS, V3_NEVER, decideV3Pack, v3LicenceAllows, v3Pack, v3PackPermitted, type V3ModelRole, type V3PackFacts } from './v3ModelPacks.ts';
import { packs } from '../i18n/areas/v3/packs.ts';

const root = join(import.meta.dirname, '..', '..');
const registry = JSON.parse(readFileSync(join(root, 'models', 'licences.json'), 'utf8')) as LicenceRegistry;
const ROLES: V3ModelRole[] = ['subjectLabels', 'subjectBoxes', 'subjectOutline', 'speciesBestPicks', 'eyePoints'];

const facts = (patch: Partial<V3PackFacts> = {}): V3PackFacts => ({
  verdict: 'amber', ownerOff: false, choice: undefined, fitsDevice: true, offered: true, ready: true, consented: true, bestOrPick: true, ...patch,
});

test('V3 has exactly one pack per role: SigLIP 2, RF-DETR Nano, SAM 2.1, BioCLIP 2 and RTMPose AP-10K, all real optional packs', () => {
  assert.deepEqual(V3_MODEL_PACKS.map((pack) => pack.role), ROLES);
  assert.deepEqual(V3_MODEL_PACKS.map((pack) => pack.packId), [SIGLIP2_BASE.id, RFDETR_NANO.id, SAM21_TINY.id, BIOCLIP2.id, RTMPOSE_AP10K.id]);
  for (const pack of V3_MODEL_PACKS) assert.ok(OPTIONAL_MODELS.some((model) => model.id === pack.packId), pack.packId);
});

test('the new packs pin every file by SHA-256, size and published name, in safe formats only (ONNX, no pickle)', () => {
  for (const model of [SIGLIP2_BASE, SAM21_TINY]) {
    for (const [role, file] of Object.entries(model.files)) {
      assert.match(file.sha256, /^[0-9a-f]{64}$/, `${model.id}.${role}`);
      assert.ok(Number.isSafeInteger(file.bytes) && file.bytes > 0, `${model.id}.${role}`);
      assert.match(file.file ?? '', /\.(onnx|onnx_data)$/, `${model.id}.${role} is ONNX or ONNX external data`);
      assert.doesNotMatch(file.file ?? '', /\.(pt|pth|bin|pkl|ckpt)$/);
      // Owner switches strip a `.role` suffix of lower-case letters to find the pack; a camelCase role would escape them.
      assert.match(role, /^[a-z]+$/, `${model.id} role "${role}" must be lower-case letters`);
    }
    assert.match(model.source, /revision [0-9a-f]{40}/, `${model.id} names the exact upstream revision`);
  }
  // The pins are the publisher's own files (Hugging Face LFS digests read on 30 Nov 2026).
  assert.equal(SIGLIP2_BASE.files.model.sha256, '0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70');
  assert.equal(SIGLIP2_BASE.files.model.bytes, 94553333);
  assert.equal(SAM21_TINY.files.encoder.sha256, 'd848e08b747ba44ee59b31246988528d5ecc67d1e1c0a2f5c08395c86d92176f');
  assert.equal(SAM21_TINY.files.encoderdata.bytes, 52573088);
  assert.equal(SAM21_TINY.files.decoder.sha256, '874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf');
  assert.equal(SAM21_TINY.files.decoderdata.bytes, 20958208);
  assert.equal(SAM21_TINY.tier, 'desktop', 'SAM 2.1 needs about 1.6 GB: desktop only');
  assert.equal(SIGLIP2_BASE.tier, 'phone');
  assert.equal(packAssetId(SAM21_TINY, 'encoderdata'), 'sam21-hiera-tiny-encoderdata');
});

test('each SAM 2.1 graph names an existing data file of the pack, under the name the graph expects', () => {
  for (const part of ['encoder', 'decoder'] as const) {
    assert.ok(SAM21_TINY.files[part], part);
    assert.ok(SAM21_TINY.files[SAM21_EXTERNAL_DATA[part].data], SAM21_EXTERNAL_DATA[part].data);
    assert.match(SAM21_EXTERNAL_DATA[part].path, /\.onnx_data$/);
  }
});

test('licence gate: every V3 pack has a non-RED entry recorded as the owner decision of 30 Nov 2026, and BiRefNet stays RED and out', () => {
  for (const pack of V3_MODEL_PACKS) {
    const entry = entryFor(registry, { name: pack.packId, kind: 'id' });
    assert.ok(entry, `${pack.packId} has a licence entry`);
    assert.notEqual(entry.verdict, 'red', pack.packId);
    for (const file of Object.values(OPTIONAL_MODELS.find((m) => m.id === pack.packId)!.files)) {
      assert.equal(entryFor(registry, { name: file.file!, kind: 'file' })?.id, entry.id, `${file.file} matches ${entry.id}`);
    }
    if (pack.packId === RTMPOSE_AP10K.id) {
      // The animal eyes pack came later (owner decision 1 Dec 2026, 11:10 UTC: licence accepted).
      assert.ok(entry.sources.includes('owner decision 1 Dec 2026'), `${pack.packId} records the owner decision`);
      assert.equal(entry.reviewed, '2026-12-01');
      assert.ok(entry.noticeFile, `${pack.packId} has a notice file`);
    } else if (pack.packId !== RFDETR_NANO.id) {
      assert.ok(entry.sources.includes('owner decision 30 Nov 2026'), `${pack.packId} records the owner decision`);
      // Reviewed on 30 Nov, or again later (BioCLIP 2 on 1 Dec 2026, when it moved into the desktop installer).
      assert.ok(entry.reviewed >= '2026-11-30', `${pack.packId} reviewed ${entry.reviewed}`);
      assert.ok(entry.noticeFile, `${pack.packId} has a notice file`);
    }
  }
  const birefnet = entryFor(registry, { name: BIREFNET_LITE.id, kind: 'id' });
  assert.equal(birefnet?.verdict, 'red');
  assert.equal(birefnet?.shipDefault, false);
  assert.ok(V3_NEVER.includes(BIREFNET_LITE.id));
  for (const id of V3_NEVER) {
    assert.equal(V3_MODEL_PACKS.some((pack) => pack.packId === id), false, `${id} is never a V3 pack`);
    assert.equal(v3PackPermitted(id, 'green', false), false, `${id} is refused even if a registry said green`);
  }
  assert.equal(entryFor(registry, { name: 'src/assets/siglip2/vectors.json', kind: 'file' })?.id, SIGLIP2_BASE.id, 'the label vectors share SigLIP 2\'s entry');
});

test('owner switches: each V3 pack has one, default on, AMBER, and naming exactly that pack', () => {
  for (const pack of V3_MODEL_PACKS) {
    const sw = SWITCHABLE_FEATURES.find((feature) => feature.id === pack.switchId);
    assert.ok(sw, pack.switchId);
    assert.ok(sw.modelIds?.includes(pack.packId), `${pack.switchId} covers ${pack.packId}`);
    assert.equal(sw.licence.verdict, 'amber', pack.switchId);
    assert.equal(defaultOn(pack.switchId, 'device'), true, `${pack.switchId} is on by default`);
    assert.equal(SWITCHABLE_FEATURES.filter((feature) => feature.modelIds?.includes(pack.packId)).length, 1, `only ${pack.switchId} covers ${pack.packId}`);
  }
});

test('with everything in place the pack runs; species only on best photos and picks', () => {
  for (const role of ROLES) assert.deepEqual(decideV3Pack(role, facts()), { use: 'model', packId: v3Pack(role).packId });
  assert.equal(decideV3Pack('speciesBestPicks', facts({ bestOrPick: false })).use, 'fallback');
  assert.equal(decideV3Pack('subjectLabels', facts({ bestOrPick: false })).use, 'model');
});

test('first use asks once: not downloaded and not agreed means a consent line, agreed means download', () => {
  assert.deepEqual(decideV3Pack('subjectLabels', facts({ ready: false, consented: false })),
    { use: 'fallback', fallback: 'finderClassesOrUnknown', why: 'needs-consent', packId: SIGLIP2_BASE.id });
  const agreed = decideV3Pack('subjectOutline', facts({ ready: false, consented: true }));
  assert.equal(agreed.use === 'fallback' && agreed.why, 'not-downloaded');
});

test('V3 works with every model off: each role falls back to classical code, for every reason, and RED never runs', () => {
  const offs: [Partial<V3PackFacts>, string][] = [
    [{ verdict: 'red' }, 'licence'], [{ verdict: undefined }, 'licence'], [{ ownerOff: true }, 'owner-off'], [{ choice: false }, 'person-off'],
    [{ fitsDevice: false }, 'device'], [{ offered: false }, 'not-offered'], [{ ready: false, consented: false }, 'needs-consent'],
  ];
  for (const role of ROLES) {
    for (const [patch, why] of offs) {
      const decision = decideV3Pack(role, facts(patch));
      assert.equal(decision.use, 'fallback', `${role} ${why}`);
      assert.equal(decision.use === 'fallback' && decision.why, why, `${role} ${why}`);
      assert.equal(decision.use === 'fallback' && decision.fallback, v3Pack(role).fallback);
    }
    // Licence wins over everything, even a ready, consented pack the person turned on.
    assert.equal(decideV3Pack(role, facts({ verdict: 'red', choice: true })).use, 'fallback');
  }
  assert.deepEqual(V3_MODEL_PACKS.map((pack) => pack.fallback), ['finderClassesOrUnknown', 'builtInFinder', 'classicalMask', 'personNames', 'focusThenMiddle']);
});

test('every pack has its plain name and one-line consent in the V3 words, with the size placeholder', () => {
  for (const pack of V3_MODEL_PACKS) {
    assert.ok(packs[pack.nameKey], pack.nameKey);
    assert.match(packs[pack.consentKey], /\{size\}/, pack.consentKey);
    assert.equal(packs[pack.consentKey].split(/(?<=[.?!])\s+/).length <= 2, true, `${pack.consentKey} is one short line`);
  }
});

test('one licence rule for V3: the pipeline gate, the pack rule and the pack door all ask v3LicenceAllows', () => {
  assert.equal(v3LicenceAllows('green'), true);
  assert.equal(v3LicenceAllows('amber'), true);
  assert.equal(v3LicenceAllows('red'), false);
  assert.equal(v3LicenceAllows(undefined), false, 'no licence entry never runs');
  const gate = readFileSync(join(root, 'src/v3/engine/pipelineGate.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  assert.match(gate, /v3LicenceAllows\(/, 'the pipeline gate asks the shared rule');
  assert.doesNotMatch(gate, /verdict\s*[!=]==\s*'(red|green|amber)'/, 'the pipeline gate has no licence check of its own');
  const rule = readFileSync(join(root, 'src/core/v3ModelPacks.ts'), 'utf8');
  assert.equal(rule.match(/=== 'red'|!== 'red'/g), null, 'decideV3Pack and v3PackPermitted use the shared rule');
});

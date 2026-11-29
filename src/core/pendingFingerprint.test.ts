import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyOriginalCheck, hashOriginalHead, IMPORT_HEAD_BYTES, isFingerprintPending, judgePendingOriginal, pendingOriginals,
  quickImportGroups, readImportIdentity, sameOriginal,
} from './pendingFingerprint';
import { duplicateAnchorKeys } from './duplicateAnchors';
import { hashOriginalBytes } from './originalFileIdentity';
import { currentCullObservation, recordCullObservations, CULL_OBSERVATION_VERSION } from './cullObservationStore';
import { ImportCullCache } from './importCullCache';
import { buildSnapshot, planApply } from './projectSnapshot';
import { encodeProjectBackup, restoreProjectBackup } from './projectBackup';
import { requireRaw16ExportForOriginal } from './rawExportGate';
import { createEmptyProject } from './projects';
import type { CullSuggestion } from './autoCull';
import type { ImportIdentity, PhotoFrame } from './types';
import { autoUnavailableMatches } from '../v2/engineClient/autoUnavailable';
import { commitAutoCull } from '../v2/engineClient/commitAutoCull';
import { commitAutoEdit } from '../v2/engineClient/commitAutoEdit';
import { DEFAULT_EDIT } from './photoEdits';

const SHA = 'a'.repeat(64);
const identity = (extra: Partial<ImportIdentity> = {}): ImportIdentity => ({ size: 3_000_000, lastModified: 1_700_000_000_000, headSha256: 'b'.repeat(64), ...extra });
const frame = (id: string, patch: Partial<PhotoFrame> = {}): PhotoFrame => ({
  id, filename: `${id}.NEF`, stableKey: id, exif: {}, sequenceIndex: 1, decision: 'unreviewed',
  burstGroupId: null, burstIndex: 1, burstCount: 1, isDemo: false, sourceKind: 'file', ...patch,
});
const pending = (id: string, patch: Partial<PhotoFrame> = {}) => frame(id, { fingerprintPending: true, importIdentity: identity(), ...patch });
const project = (...frames: PhotoFrame[]) => ({ ...createEmptyProject('p', 'Shoot'), frames, keeperTarget: 5 });

test('two pending photos never match each other in the cull observation store (undefined === undefined)', () => {
  // An observation recorded with no fingerprint, for the same stable key: without the explicit refusal it would match.
  const observation = { v: CULL_OBSERVATION_VERSION as typeof CULL_OBSERVATION_VERSION, model: 'none', stableKey: 'a', at: 1, preview: { detail: 10, dark: 0.1, bright: 0.1 }, subjects: null };
  assert.ok(currentCullObservation(frame('a', { cullObservation: observation }), 'none', false), 'a legacy photo still matches');
  assert.equal(currentCullObservation(pending('a', { cullObservation: observation }), 'none', false), null);
  const state = project(pending('a'));
  const scan = { evidence: new Map([['a', { preview: { detail: 10, dark: 0.1, bright: 0.1 }, subjects: null }]]), duplicates: new Set<string>() };
  assert.equal(recordCullObservations(state, state.frames, scan as never, 'none', false, 5), state, 'nothing is recorded against a pending original');
});

test('the import cull cache neither stores nor returns evidence for a pending photo', () => {
  const cache = new ImportCullCache('p', 'imp', 'model');
  const suggestion: CullSuggestion = { frameId: 'imp-a', decision: 'keep', confidence: 'high', score: 90, reason: 'subjectSharp' };
  const info = { size: 3_000_000, lastModified: 1 };
  cache.put(pending('imp-a', { stableKey: 'a' }), info, { result: suggestion });
  assert.equal(cache.size, 0);
  cache.put(frame('imp-a', { stableKey: 'a' }), info, { result: suggestion });
  assert.equal(cache.size, 1);
  assert.equal(cache.get('p', pending('imp-a', { stableKey: 'a' }), info, 'model'), undefined);
  assert.ok(cache.get('p', frame('imp-a', { stableKey: 'a' }), info, 'model'));
});

test('Auto results never attach to a pending photo', () => {
  const unavailable = { unavailable: 'failed' as const, source: { stableKey: 'a', originalSha256: undefined, framing: undefined } };
  assert.equal(autoUnavailableMatches(unavailable, frame('a')), true);
  assert.equal(autoUnavailableMatches(unavailable, pending('a')), false);

  const pick: CullSuggestion = { frameId: 'a', decision: 'keep', confidence: 'high', score: 95, reason: 'subjectSharp' };
  const legacy = project(frame('a'));
  assert.equal(commitAutoCull(legacy, legacy.frames, [pick]).frames[0].decision, 'keep');
  const quick = project(pending('a'));
  assert.equal(commitAutoCull(quick, quick.frames, [pick]).frames[0].decision, 'unreviewed');

  const editable = { ...project(pending('a')), selectedFrameId: 'a' };
  const proposal = { ...DEFAULT_EDIT, exposure: 0.3 };
  assert.equal(commitAutoEdit(editable, 'p', editable.frames[0], proposal, 1), editable);
  const proven = { ...project(frame('a', { originalSha256: SHA })), selectedFrameId: 'a' };
  assert.notEqual(commitAutoEdit(proven, 'p', proven.frames[0], proposal, 1), proven);
});

test('a project snapshot never matches a pending photo as if it were a legacy one', () => {
  const snapshot = buildSnapshot('x', [frame('a', { decision: 'keep' })], new Date('2026-11-15T10:00:00Z'));
  assert.equal(planApply([frame('a')], snapshot).matching, 1, 'legacy key match still works');
  assert.equal(planApply([pending('a')], snapshot).matching, 0);
});

test('RAW export still needs a verified fingerprint: a pending photo has none', () => {
  const evidence = {
    sourceKind: 'full-raw-decode' as const, precision: 'uint16' as const, decoder: 'kestrel-raw', decoderVersion: '1',
    originalSha256: SHA, width: 10, height: 10, decodedFromOriginal: true, exportUsesDevelopedPixels: true,
    outputIccProfile: 'sRGB', compression: 'lossless' as const, outputFormat: 'tiff' as const, encodedBitsPerChannel: 16 as const,
  };
  assert.equal(requireRaw16ExportForOriginal(evidence, pending('a').originalSha256).allowed, false);
  assert.equal(requireRaw16ExportForOriginal(evidence, SHA).allowed, true);
});

test('a backup keeps a pending photo pending, and refuses one that claims both states', () => {
  const state = project(pending('a'));
  const restored = restoreProjectBackup(encodeProjectBackup(state), 'copy', 5);
  assert.equal(isFingerprintPending(restored.frames[0]), true);
  assert.deepEqual(restored.frames[0].importIdentity, identity());
  const both = project(pending('a', { originalSha256: SHA }));
  assert.throws(() => restoreProjectBackup(encodeProjectBackup(both), 'copy', 5));
  const damaged = project(pending('a', { importIdentity: { size: -1 } as never }));
  assert.throws(() => restoreProjectBackup(encodeProjectBackup(damaged), 'copy', 5));
});

test('the check refuses a file whose size, time or first bytes differ, and accepts only an unchanged one', () => {
  const id = identity();
  const seen = { size: id.size, lastModified: id.lastModified, headSha256: id.headSha256, sha256: SHA, sizeAfter: id.size, lastModifiedAfter: id.lastModified };
  assert.deepEqual(judgePendingOriginal(id, seen), { kind: 'checked', sha256: SHA });
  assert.equal(judgePendingOriginal(id, { ...seen, size: id.size + 1 }).kind, 'changed');
  assert.equal(judgePendingOriginal(id, { ...seen, sizeAfter: id.size - 1 }).kind, 'changed', 'still being copied');
  assert.equal(judgePendingOriginal(id, { ...seen, lastModified: id.lastModified + 1 }).kind, 'changed');
  assert.equal(judgePendingOriginal(id, { ...seen, lastModifiedAfter: id.lastModified + 1 }).kind, 'changed');
  assert.equal(judgePendingOriginal(id, { ...seen, headSha256: 'c'.repeat(64) }).kind, 'changed');
  assert.equal(judgePendingOriginal(id, { ...seen, sha256: 'not-a-hash' }).kind, 'changed');
  // An in-memory copy cannot say its time: then size and first bytes decide.
  assert.equal(judgePendingOriginal(id, { ...seen, lastModified: undefined, lastModifiedAfter: undefined }).kind, 'checked');
});

test('a synthetic file changed after it was added is refused: same size, different first bytes', async () => {
  const bytes = new Uint8Array(IMPORT_HEAD_BYTES + 4096).map((_, i) => i % 251);
  const added = new Blob([bytes]);
  const id: ImportIdentity = { size: added.size, lastModified: 5, headSha256: await hashOriginalHead(added) };
  const swapped = bytes.slice();
  swapped[10] ^= 0xff;
  const replaced = new Blob([swapped]);
  const observe = async (blob: Blob) => ({
    size: blob.size, lastModified: 5, headSha256: await hashOriginalHead(blob), sha256: await hashOriginalBytes(blob),
    sizeAfter: blob.size, lastModifiedAfter: 5,
  });
  assert.equal(judgePendingOriginal(id, await observe(replaced)).kind, 'changed');
  const accepted = judgePendingOriginal(id, await observe(added));
  assert.equal(accepted.kind, 'checked');
  assert.equal(accepted.kind === 'checked' && accepted.sha256, await hashOriginalBytes(added));
  // The head covers only the first MiB: a change after it is caught by the whole fingerprint, recorded at check time.
  const small = new Blob([bytes.slice(0, 100)]);
  assert.equal(await hashOriginalHead(small), await hashOriginalBytes(small), 'a small file is fingerprinted whole');
});

test('a check writes its fingerprint to every pending frame of that original in one update', () => {
  const id = identity();
  const state = project(pending('a'), pending('a-copy', { stableKey: 'a', virtualCopy: { originalFrameId: 'a', number: 1 } }), pending('b'));
  const checked = applyOriginalCheck(state, 'a', id, { kind: 'checked', sha256: SHA });
  assert.deepEqual(checked.frames.map((f) => [f.originalSha256, isFingerprintPending(f), f.importIdentity]),
    [[SHA, false, undefined], [SHA, false, undefined], [undefined, true, id]]);
  assert.equal(applyOriginalCheck(state, 'a', identity({ headSha256: 'd'.repeat(64) }), { kind: 'checked', sha256: SHA }), state,
    'a photo added again with other bytes is untouched');
  const changed = applyOriginalCheck(state, 'b', id, { kind: 'changed' });
  assert.equal(changed.frames[2].originalMismatch, true);
  assert.equal(isFingerprintPending(changed.frames[2]), true, 'a changed original stays unproven');
  assert.equal(changed.frames[2].originalSha256, undefined);
});

test('pending originals are listed once each, without removed or changed photos', () => {
  const list = pendingOriginals([pending('a'), pending('a2', { stableKey: 'a' }), pending('b', { removedAt: 1 }),
    pending('c', { originalMismatch: true }), frame('d', { originalSha256: SHA }), pending('e', { importIdentity: { size: 1 } as never }), pending('f')]);
  assert.deepEqual(list.map((item) => item.stableKey), ['a', 'f']);
  assert.equal(readImportIdentity({ size: 1, lastModified: 0, headSha256: 'B'.repeat(64) }), null, 'lower-case hex only');
});

test('Quick add commits the first photo on its own, then groups as before', () => {
  assert.deepEqual(quickImportGroups([1, 2, 3, 4, 5, 6, 7, 8], 6).map((g) => g.length), [1, 6, 1]);
  assert.deepEqual(quickImportGroups([1], 6), [[1]]);
  assert.deepEqual(quickImportGroups([], 6), []);
  assert.deepEqual(quickImportGroups([1, 2, 3], 6, 2).map((g) => g.length), [2, 1]);
});

test('a pending photo is left out of the sync snapshot until it is checked, so it never stands in for a legacy one', () => {
  const snapshot = buildSnapshot('x', [pending('a', { decision: 'keep' }), frame('b', { originalSha256: SHA, decision: 'keep' })], new Date('2026-11-15T10:00:00Z'));
  assert.deepEqual(snapshot.photos.map((photo) => photo.key), ['b']);
  assert.equal(planApply([frame('a')], snapshot).matching, 0, 'another device does not take the pending photo as legacy');
});

test('sameOriginal: work started while pending still applies once the check proves the file, never once it finds another', () => {
  const before = pending('a');
  assert.equal(sameOriginal(before, before), true, 'still pending, same identity');
  assert.equal(sameOriginal(before, frame('a', { originalSha256: SHA })), true, 'checked since: the same file');
  assert.equal(sameOriginal(before, pending('a', { originalMismatch: true })), false, 'the check found another file');
  assert.equal(sameOriginal(before, pending('a', { importIdentity: identity({ size: 1 }) })), false, 'added again as another file');
  assert.equal(sameOriginal(before, pending('b')), false, 'another photo');
  assert.equal(sameOriginal(frame('a', { originalSha256: SHA }), pending('a')), false, 'proven then, pending now');
  assert.equal(sameOriginal(frame('a', { originalSha256: SHA }), frame('a', { originalSha256: 'c'.repeat(64) })), false);
  assert.equal(sameOriginal(frame('a', { originalSha256: SHA }), frame('a', { originalSha256: SHA })), true);
  assert.equal(sameOriginal(frame('a'), frame('a')), true, 'legacy photos compare as before');
  assert.equal(sameOriginal(before, frame('a')), false, 'pending then, no fingerprint now: not proven');
});

test('a pending keeper never anchors a duplicate rejection', () => {
  const sizes = new Map([['a', 10], ['b', 10]]);
  assert.deepEqual(duplicateAnchorKeys([frame('a', { decision: 'keep' })], new Set([10]), (key) => sizes.get(key)), ['a']);
  assert.deepEqual(duplicateAnchorKeys([pending('a', { decision: 'keep' })], new Set([10]), (key) => sizes.get(key)), []);
});

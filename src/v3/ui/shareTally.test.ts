import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addShape, newShareDoc, setVersion, applyFinish, type ShareDoc } from '../../core/shareDoc';
import type { V3Photo } from '../contract';
import { photoOutputs } from './sharePlan';
import { engineFilesSettled, fileCount, filesFromPhotos, formatLines, outputLabel, tallyOutputs } from './shareTally';

type Facts = Pick<V3Photo, 'id' | 'name' | 'exif' | 'rating'>;
const photos = (n: number): Facts[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `DSC_${i}.NEF`, exif: {}, rating: 0 }));
const NAMES: Record<string, string> = { frame: 'Your frame', ig45: 'Instagram 4:5', story: 'Story 9:16', ig11: 'Square 1:1' };
const name = (shape: { preset: string }) => NAMES[shape.preset] ?? shape.preset;

/** Share starts with Your frame; "+ Add a format" for every photo adds the rest, ticked. */
function docWith(presets: readonly ('ig45' | 'story' | 'ig11')[], ids: readonly string[]): ShareDoc {
  let doc = newShareDoc();
  for (const preset of presets) doc = addShape(doc, ids[0], preset, undefined, true, ids);
  return doc;
}

test('N photos × M formats make N × M files, every one counted, never one per photo', () => {
  for (const [n, added] of [[1, 2], [3, 2], [20, 1], [2, 3]] as const) {
    const list = photos(n);
    const ids = list.map((p) => p.id);
    const presets = (['ig45', 'story', 'ig11'] as const).slice(0, added);
    const outputs = photoOutputs(docWith(presets, ids), list, false);
    const m = added + 1; // Your frame stays ticked
    assert.equal(outputs.length, n * m, `${n} photos × ${m} formats`);
    const tally = tallyOutputs(outputs, name);
    assert.equal(tally.files, n * m);
    assert.equal(tally.photos, n);
    assert.equal(tally.formats.length, m);
    assert.ok(tally.formats.every((f) => f.files === n), 'each format once per photo');
  }
});

test('the owner\'s case: one photo with two formats added is "3 files from 1 photo", each format listed', () => {
  const list = photos(1);
  const outputs = photoOutputs(docWith(['ig45', 'story'], ['p0']), list, false);
  const tally = tallyOutputs(outputs, name);
  assert.equal(filesFromPhotos(tally.files, tally.photos), '3 files from 1 photo');
  assert.deepEqual(formatLines(tally), ['Your frame: 1 file', 'Instagram 4:5: 1 file', 'Story 9:16: 1 file']);
});

test('only the ticked formats are saved: with Your frame unticked, two formats of one photo are "2 files from 1 photo"', () => {
  const list = photos(1);
  let doc = docWith(['ig45', 'story'], ['p0']);
  doc = { ...doc, photos: { ...doc.photos, p0: { ...doc.photos.p0, selected: doc.photos.p0.selected.filter((id) => id !== 'frame') } } };
  const outputs = photoOutputs(doc, list, false);
  const tally = tallyOutputs(outputs, name);
  assert.equal(filesFromPhotos(tally.files, tally.photos), '2 files from 1 photo');
});

test('"With overlay" copies are counted as files of their own and named so', () => {
  const list = photos(2);
  const ids = list.map((p) => p.id);
  let doc = docWith(['ig45'], ids);
  doc = applyFinish(doc, 'p0', 'frame', 'all-photos', (f) => ({ ...f, watermark: { ...f.watermark, kind: 'kite' } }), ids);
  doc = setVersion(doc, 'p0', 'frame', 'clean');
  const outputs = photoOutputs(doc, list, true);
  const tally = tallyOutputs(outputs, name);
  assert.equal(tally.files, 2 * 2 * 2, 'two formats, clean and with overlay, for two photos');
  assert.equal(tally.photos, 2);
  assert.ok(tally.formats.some((f) => f.label === 'Instagram 4:5, with overlay'));
  assert.equal(outputLabel({ shape: { id: 'frame', preset: 'frame' }, overlay: true }, name), 'Your frame, with overlay');
});

test('file and photo counts are worded for one and for many', () => {
  assert.equal(fileCount(1), '1 file');
  assert.equal(fileCount(1200), '1,200 files');
  assert.equal(filesFromPhotos(40, 20), '40 files from 20 photos');
  assert.equal(filesFromPhotos(1, 1), '1 file from 1 photo');
});

test('a stopped save counts only the engine files really saved or failed, never the ones Stop kept from being made', () => {
  // Five photos' Your frame files; Stop pressed after two were written. The engine names the other three as cancelled.
  const outputs = ['p0', 'p1', 'p2', 'p3', 'p4'].map((photoId) => ({ photoId }));
  const settled = engineFilesSettled(outputs, {
    files: [{ id: 'p0' }, { id: 'p1' }],
    failed: [{ id: 'p2', message: 'msgExportCancelled' }, { id: 'p3', message: 'msgExportCancelled' }, { id: 'p4', message: 'msgExportCancelled' }],
  });
  assert.equal(settled.done, 2, 'two files done, not five');
  assert.deepEqual([...settled.saved], ['p0', 'p1']);
  assert.deepEqual(settled.failed, [], 'a cancelled file is not a failure either');
  // A real failure is done (and named); the receipt's "saved" is done minus failed.
  const mixed = engineFilesSettled(outputs, { files: [{ id: 'p0' }], failed: [{ id: 'p1', message: 'msgExportFailed' }, { id: 'p2', message: 'msgExportCancelled' }] });
  assert.equal(mixed.done, 2);
  assert.equal(mixed.done - mixed.failed.length, 1, 'one file saved');
});

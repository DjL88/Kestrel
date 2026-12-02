import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addShape, applyFinish, cleanPhotoShare, newShareDoc, photoShare, seedPhotos, setOverride, setVersion, type PhotoShare,
} from '../../core/shareDoc';
import { platformFit, platformPixels, SHARE_PRESETS } from '../../core/shareShapes';
import type { KeyValueBackend } from '../engine/persistence';
import { markRef, openShareKeep, packShare, shareKey, unpackShare } from './shareKeep';
import { zipName, zipSaving } from './shareZip';

const LOGO = `data:image/png;base64,${'iVBORw0KGgo'.repeat(40)}`;

/** A photo set up the way a person would: Instagram 4:5 added and moved, a warm-white border, their logo, With overlay shown. */
function setUp(): PhotoShare {
  let doc = addShape(newShareDoc(), 'p1', 'ig45', undefined, false);
  doc = setOverride(doc, 'p1', 'ig45', { cx: 0.4, cy: 0.5, zoom: 1.5 });
  doc = applyFinish(doc, 'p1', 'ig45', 'all-shapes', (f) => ({
    ...f, border: { kind: 'custom', width: 5, colour: '#336699' }, watermark: { ...f.watermark, kind: 'image', imageData: LOGO, at: 'top-left' },
  }));
  doc = setVersion(doc, 'p1', 'ig45', 'overlay');
  return photoShare(doc, 'p1');
}

function mapBackend(): KeyValueBackend & { data: Map<string, unknown>; puts: string[] } {
  const data = new Map<string, unknown>();
  const puts: string[] = [];
  return {
    data, puts,
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { puts.push(key); data.set(key, structuredClone(value)); },
    remove: async (key) => { data.delete(key); },
  };
}

// ---------------------------------------------------------------- item 1: the finish stays with the photo

test('a kept set-up is checked when read back: broken parts are dropped, Your frame is always there', () => {
  assert.equal(cleanPhotoShare(null), null);
  assert.equal(cleanPhotoShare({ shapes: 'no' }), null);
  const got = cleanPhotoShare({
    shapes: [{ id: 'ig45', preset: 'ig45' }, { id: 'bad', preset: 'not-a-preset' }, { id: 'c', preset: 'custom', aspect: 99 }, { id: 'ig45', preset: 'ig11' }],
    selected: ['ig45', 'bad', 'frame'],
    overrides: { ig45: { cx: 4, cy: -1, zoom: 50 }, bad: { cx: 0.5, cy: 0.5 } },
    finish: { ig45: { border: { kind: 'custom', width: 999, colour: '#ABCDEF' } }, ghost: {} },
    version: { ig45: 'overlay', frame: 'sideways' },
  })!;
  assert.deepEqual(got.shapes.map((s) => s.id), ['frame', 'ig45']);
  assert.deepEqual(got.selected, ['frame', 'ig45']);
  assert.deepEqual(got.overrides, { ig45: { cx: 1, cy: 0, zoom: 8 } });
  assert.deepEqual(Object.keys(got.finish), ['ig45']);
  assert.equal(got.finish.ig45.border.colour, '#abcdef');
  assert.ok(got.finish.ig45.border.width <= 15);
  assert.deepEqual(got.version, { ig45: 'overlay' });
});

test('kept set-ups come into the document without replacing what this window already changed', () => {
  const kept = setUp();
  const doc = addShape(newShareDoc(), 'p2', 'story', undefined, false);
  const seeded = seedPhotos(doc, { p1: kept, p2: kept });
  assert.deepEqual(photoShare(seeded, 'p1').shapes.map((s) => s.id), ['frame', 'ig45']);
  assert.deepEqual(photoShare(seeded, 'p2').shapes.map((s) => s.id), ['frame', 'story'], 'p2 keeps its change from this window');
  assert.equal(seedPhotos(seeded, { p1: kept }), seeded, 'nothing new: the same document');
});

test('a photo is kept under its file (name, size, when taken) and a second version under its copy number', () => {
  const photo = { name: 'DSC_1.NEF', size: 42, exif: { takenAt: 1700000000000 } };
  assert.equal(shareKey(photo), 'DSC_1.NEF|42|1700000000000');
  assert.equal(shareKey({ ...photo, copyNumber: 2 }), 'DSC_1.NEF|42|1700000000000#copy2');
  assert.notEqual(shareKey(photo), shareKey({ ...photo, size: 43 }));
  assert.equal(shareKey({ name: 'a.jpg', size: 1, exif: {} }), 'a.jpg|1|');
});

test('packing a set-up moves the logo out once and puts it back on reading; a lost logo shows no logo', () => {
  const share = setUp();
  const { record, logos } = packShare(share);
  assert.equal(JSON.stringify(record).includes(LOGO), false, 'the record never carries the logo data');
  assert.deepEqual([...logos.values()], [LOGO]);
  assert.equal(record.marks.ig45, markRef(LOGO));
  const back = unpackShare(JSON.parse(JSON.stringify(record)), (ref) => logos.get(ref) ?? null)!;
  assert.deepEqual(back, share);
  const lost = unpackShare(record, () => null)!;
  assert.equal(lost.finish.ig45.watermark.kind, 'none');
  assert.equal(unpackShare({ v: 99, share }, () => null), null, 'an unknown record version is not trusted');
});

test('the store keeps each photo, writes a logo used on many photos only once, and does not rewrite unchanged set-ups', async () => {
  const backend = mapBackend();
  const store = openShareKeep(backend);
  const share = setUp();
  store.keep([['a|1|', share], ['b|1|', share], ['c|1|', share]]);
  await store.flush();
  assert.equal(backend.puts.filter((k) => k.startsWith('mark:')).length, 1);
  assert.deepEqual(backend.puts.filter((k) => !k.startsWith('mark:')).sort(), ['a|1|', 'b|1|', 'c|1|']);
  backend.puts.length = 0;
  store.keep([['a|1|', share]]);
  await store.flush();
  assert.deepEqual(backend.puts, [], 'unchanged: nothing written');

  // A new window (a reload): the same photos come back exactly, logo and all.
  const again = openShareKeep(backend);
  const found = await again.load(['a|1|', 'missing|0|']);
  assert.deepEqual([...found.keys()], ['a|1|']);
  assert.deepEqual(found.get('a|1|'), share);
});

test('"All 2,000 photos" with one large logo: a change re-packs only the photos it touched, and the logo is hashed once', async () => {
  const big = `data:image/png;base64,${'A'.repeat(1_400_000)}`;
  const base = setUp();
  // The logo on every shape (Your frame and Instagram), as "All shapes" leaves it.
  const withBig = (): PhotoShare => ({
    ...base,
    finish: Object.fromEntries(Object.entries(base.finish).map(([id, f]) => [id, { ...f, watermark: { ...f.watermark, imageData: big } }])),
  });
  // Count how often each set-up is read (packing reads `finish`): untouched photos must not be read again.
  let reads = 0;
  const counted = (share: PhotoShare): PhotoShare => {
    const copy = { ...share };
    Object.defineProperty(copy, 'finish', { get: () => { reads += 1; return share.finish; }, enumerable: true });
    return copy;
  };
  const photos = Array.from({ length: 2000 }, (_, i) => [`p${i}|1|`, counted(withBig())] as [string, PhotoShare]);
  const backend = mapBackend();
  const store = openShareKeep(backend);
  const started = performance.now();
  store.keep(photos);
  const firstMs = performance.now() - started;
  await store.flush();
  assert.equal(backend.puts.filter((k) => k.startsWith('mark:')).length, 1, 'the logo is stored once');
  assert.ok(firstMs < 5000, `2,000 photos with one 1.4M-character logo kept in ${Math.round(firstMs)} ms`);

  // One slider commit on one photo: only that photo is packed again.
  reads = 0;
  backend.puts.length = 0;
  const next = photos.map(([k, s], i) => (i === 7 ? [k, counted({ ...withBig(), version: { ig45: 'clean' } })] : [k, s]) as [string, PhotoShare]);
  store.keep(next);
  await store.flush();
  assert.ok(reads > 0 && reads <= 3, `only the changed photo is read (${reads} reads)`);
  assert.deepEqual(backend.puts, ['p7|1|']);
});

test('a set-up that failed to write is tried again on the next keep, even when unchanged', async () => {
  let fail = true;
  const data = new Map<string, unknown>();
  const puts: string[] = [];
  const flaky: KeyValueBackend = {
    get: async (key) => data.get(key),
    put: async (key, value) => { if (fail && !key.startsWith('mark:')) throw new Error('quota'); puts.push(key); data.set(key, value); },
    remove: async () => undefined,
  };
  const store = openShareKeep(flaky);
  const share = setUp();
  store.keep([['a|1|', share]]);
  await store.flush();
  assert.equal(data.has('a|1|'), false);
  fail = false;
  store.keep([['a|1|', share]]);
  await store.flush();
  assert.equal(data.has('a|1|'), true);
});

test('without storage (a private window) the store keeps nothing and never throws', async () => {
  const store = openShareKeep(null);
  store.keep([['a|1|', setUp()]]);
  await store.flush();
  assert.equal((await store.load(['a|1|'])).size, 0);
  const failing: KeyValueBackend = { get: async () => { throw new Error('blocked'); }, put: async () => { throw new Error('quota'); }, remove: async () => undefined };
  const soft = openShareKeep(failing);
  soft.keep([['a|1|', setUp()]]);
  await soft.flush();
  assert.equal((await soft.load(['a|1|'])).size, 0);
});

// ---------------------------------------------------------------- item 2: Save as ZIP

test('Save as ZIP: every file goes in one ZIP, named by date, written where the files would have gone', async () => {
  const saved: { name: string; files: string[] }[] = [];
  const archive = async (files: File[]) => new Blob([files.map((f) => f.name).join(',')]);
  const inner = { where: '/Exports/run', save: async (blob: Blob, name: string) => { saved.push({ name, files: (await blob.text()).split(',') }); } };
  const zipped = zipSaving(inner, 'inflight-share-2026-12-01.zip', { archive });
  assert.equal(zipped.where, '/Exports/run');
  await zipped.save(new Blob(['x']), 'a.jpg');
  await zipped.save(new Blob(['y']), 'b.jpg');
  assert.equal(saved.length, 0, 'nothing is written until the ZIP closes');
  assert.deepEqual(await zipped.close(), { written: 2, writtenKeys: [], failedParts: [], cancelledParts: [] });
  assert.deepEqual(saved, [{ name: 'inflight-share-2026-12-01.zip', files: ['a.jpg', 'b.jpg'] }]);
  assert.equal(zipName('carousel', new Date(2026, 11, 1)), 'inflight-carousel-2026-12-01.zip');
});

test('a large ZIP save is split into parts as it goes (memory stays bounded); a part that cannot be written is named and not counted', async () => {
  const names: string[] = [];
  let fail = false;
  const archive = async (files: File[]) => new Blob([String(files.length)]);
  const inner = { where: null, save: async (_blob: Blob, name: string) => { if (fail) throw new Error('disk full'); names.push(name); } };
  const zipped = zipSaving(inner, 'inflight-share-2026-12-01.zip', { archive, partBytes: 10 });
  await zipped.save(new Blob(['123456']), 'a.jpg');
  await zipped.save(new Blob(['123456']), 'b.jpg'); // would pass 10 bytes: part 1 is written first
  assert.deepEqual(names, ['inflight-share-2026-12-01.zip']);
  fail = true;
  await zipped.save(new Blob(['123456']), 'c.jpg');
  const end = await zipped.close();
  assert.deepEqual(end, { written: 1, writtenKeys: [], failedParts: ['inflight-share-2026-12-01-2.zip', 'inflight-share-2026-12-01-3.zip'], cancelledParts: [] });
});

test('cancelling a later ZIP part keeps written files and rejects current and queued saves as cancelled', async () => {
  const asked: string[] = [];
  const packed: string[][] = [];
  let declined = false;
  const zipped = zipSaving({
    where: null,
    declined: () => declined,
    async save(_blob, name) {
      asked.push(name);
      await Promise.resolve();
      if (asked.length === 2) { declined = true; throw new Error('msgExportCancelled'); }
    },
  }, 'inflight-share.zip', {
    partBytes: 10,
    async archive(files) { packed.push(files.map((file) => file.name)); return new Blob(); },
  });
  const image = new Blob(['123456']);
  await zipped.save(image, 'a.jpg');
  await zipped.save(image, 'b.jpg');
  const current = zipped.save(image, 'c.jpg'); // flushes b.jpg; the second Save dialog is declined
  const queued = zipped.save(image, 'd.jpg');
  await Promise.all([
    assert.rejects(current, /msgExportCancelled/),
    assert.rejects(queued, /msgExportCancelled/),
  ]);
  assert.deepEqual(await zipped.close(), { written: 1, writtenKeys: [], failedParts: [], cancelledParts: ['inflight-share-2.zip'] });
  assert.deepEqual(packed, [['a.jpg'], ['b.jpg']], 'no more archives are made after cancellation');
  assert.deepEqual(asked, ['inflight-share.zip', 'inflight-share-2.zip']);
});

test('cancelling the first and only ZIP Save dialog writes nothing without reporting a failure', async () => {
  let declined = false;
  const zipped = zipSaving({
    where: null,
    declined: () => declined,
    async save() { declined = true; throw new Error('msgExportCancelled'); },
  }, 'inflight-carousel.zip', { archive: async () => new Blob() });
  await zipped.save(new Blob(['one']), 'slide.jpg');
  assert.deepEqual(await zipped.close(), { written: 0, writtenKeys: [], failedParts: [], cancelledParts: ['inflight-carousel.zip'] });
});

// ---------------------------------------------------------------- item 3: each platform's size

test('every social format has its platform size (V2 export sizes reused); others have none', () => {
  for (const preset of SHARE_PRESETS) {
    const pixels = platformPixels(preset.id);
    if (preset.group === 'social') {
      assert.ok(pixels && pixels.width > 0 && pixels.height > 0, `${preset.id} has a platform size`);
      assert.ok(Math.abs(pixels.width / pixels.height - preset.aspect!) < 0.02, `${preset.id} platform size has the shape's ratio`);
    } else {
      assert.equal(pixels, null, `${preset.id} has no platform size`);
    }
  }
  assert.deepEqual(platformPixels('ig45'), { width: 1080, height: 1350 }, "V2's Instagram 4:5 size");
  assert.deepEqual(platformPixels('pin23'), { width: 1000, height: 1500 }, "V2's Pinterest size");
});

test("At each platform's size only ever makes a file smaller, never larger", () => {
  assert.deepEqual(platformFit('ig45', { width: 3200, height: 4000 }), { width: 1080, height: 1350, source: { x: 0, y: 0, width: 3200, height: 4000 } });
  assert.equal(platformFit('ig45', { width: 800, height: 1000 }), null, 'already smaller: saved as it is, never enlarged');
  assert.equal(platformFit('ig45', { width: 1080, height: 1350 }), null);
  assert.equal(platformFit('a4', { width: 5000, height: 7000 }), null, 'prints are always full size');
  assert.equal(platformFit('frame', { width: 6000, height: 4000 }), null);
  const odd = platformFit('ig191', { width: 4000, height: 2094 })!;
  assert.ok(odd.width <= 1080 && odd.height <= 566);
});

test("At each platform's size is the platform's exact pixels, the rounded ratio trimmed evenly, never stretched (P0.6)", () => {
  // Before: 1.91:1 shapes scaled whole landed short (1080 × 565, 1200 × 628, 1197 × 627).
  const z8 = (w: number, h: number) => ({ width: w, height: h });
  assert.deepEqual(platformFit('ig191', z8(8256, 4323)), { width: 1080, height: 566, source: { x: 3, y: 0, width: 8249, height: 4323 } });
  assert.deepEqual(platformFit('fb191', z8(8256, 4323)), { width: 1200, height: 630, source: { x: 11, y: 0, width: 8234, height: 4323 } });
  assert.deepEqual(platformFit('li191', z8(8256, 4323)), { width: 1200, height: 627, source: { x: 0, y: 4, width: 8256, height: 4314 } });
  // Every platform shape at real sensor sizes: exactly the platform's pixels, from a source of the same ratio (to a
  // pixel) that lies inside the shape, so nothing is stretched, padded or enlarged.
  for (const preset of SHARE_PRESETS) {
    const target = platformPixels(preset.id);
    if (!target || !preset.aspect) continue;
    for (const long of [8256, 6048, 4032]) {
      const ratio = preset.aspect;
      const output: { width: number; height: number } = ratio >= 1 ? z8(long, Math.round(long / ratio)) : z8(Math.round(long * ratio), long);
      const fit = platformFit(preset.id, output);
      if (!fit) continue;
      assert.deepEqual([fit.width, fit.height], [target.width, target.height], `${preset.id} at ${output.width} × ${output.height}`);
      const { source } = fit;
      assert.ok(source.x >= 0 && source.y >= 0 && source.x + source.width <= output.width && source.y + source.height <= output.height, preset.id);
      assert.ok(Math.abs(source.width - source.height * (target.width / target.height)) <= 1, `${preset.id}: no stretch`);
      assert.ok(source.width >= target.width && source.height >= target.height, `${preset.id}: never enlarged`);
    }
  }
});

test('ZIP reports the exact written entry even when the earlier part fails and names are identical', async () => {
  const names: string[] = [];
  const zipped = zipSaving({
    where: null,
    async save(_blob, name) {
      names.push(name);
      if (names.length === 1) throw new Error('first part could not be written');
    },
  }, 'inflight-share.zip', { partBytes: 5, archive: async () => new Blob(['zip']) });
  await zipped.save(new Blob(['four']), 'same.jpg', 'first-output');
  await zipped.save(new Blob(['four']), 'same.jpg', 'second-output');
  const result = await zipped.close();
  assert.deepEqual(names, ['inflight-share.zip', 'inflight-share-2.zip']);
  assert.deepEqual(result.failedParts, ['inflight-share.zip']);
  assert.equal(result.written, 1);
  assert.deepEqual(result.writtenKeys, ['second-output']);
});

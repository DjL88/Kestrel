import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import {
  isSidecarName, readSidecar, sidecarDownload, sidecarStep, sidecarTarget, sidecarsToSave, splitSidecars, stemOf, type SidecarPhoto,
} from './sidecars';

const photo = (over: Partial<SidecarPhoto> & { id: string; name: string }): SidecarPhoto =>
  ({ stage: 'measured', decision: null, rating: 0, copyOf: null, ...over });

test('XMP files are split from the photos and never added as photos', () => {
  const files = [{ name: 'DSC_1.NEF' }, { name: 'DSC_1.xmp' }, { name: 'DSC_2.JPG' }, { name: 'DSC_2.XMP' }];
  const { photos, sidecars } = splitSidecars(files);
  assert.deepEqual(photos.map((f) => f.name), ['DSC_1.NEF', 'DSC_2.JPG']);
  assert.deepEqual(sidecars.map((f) => f.name), ['DSC_1.xmp', 'DSC_2.XMP']);
  assert.equal(isSidecarName('a.xmp.jpg'), false);
  assert.equal(stemOf('DSC_0001.NEF'), 'dsc_0001');
});

test('a sidecar speaks for one photo: the RAW of a RAW + JPEG pair; anything else twice is never guessed', () => {
  assert.equal(sidecarTarget('dsc_1', ['DSC_1.NEF', 'DSC_1.JPG', 'DSC_2.NEF']), 'DSC_1.NEF');
  assert.equal(sidecarTarget('dsc_2', ['DSC_1.NEF', 'DSC_2.NEF']), 'DSC_2.NEF');
  assert.equal(sidecarTarget('dsc_2', ['DSC_2.NEF', 'DSC_2.NEF']), 'DSC_2.NEF', 'the same file added again is one name');
  assert.equal(sidecarTarget('dsc_3', ['DSC_1.NEF']), null);
  assert.equal(sidecarTarget('dsc_1', ['DSC_1.NEF', 'DSC_1.CR3']), 'ambiguous');
  assert.equal(sidecarTarget('dsc_1', ['DSC_1.JPG', 'DSC_1.PNG']), 'ambiguous');
  assert.equal(sidecarTarget('dsc_1', ['DSC_1.NEF', 'DSC_1.JPG', 'DSC_1.TIF']), 'ambiguous');
});

test('reading: stars only where there are none, a pick only where nothing is decided, a reject never applied', () => {
  const words = { rating: 4, decision: 'keep' as const };
  // Waits while the photo is not here yet or still being read (its kept choices come back first).
  assert.deepEqual(sidecarStep('A.NEF', words, [], false), { kind: 'wait' });
  assert.deepEqual(sidecarStep('A.NEF', words, [photo({ id: 'p1', name: 'A.NEF', stage: 'arriving' })], true), { kind: 'wait' });
  // Measured is not enough: the kept choices are read separately and may answer later (a cold store).
  assert.deepEqual(sidecarStep('A.NEF', words, [photo({ id: 'p1', name: 'A.NEF', restored: false })], true), { kind: 'wait' });
  // Never came, unreadable, or two photos with that name: left, and counted.
  assert.deepEqual(sidecarStep('A.NEF', words, [], true), { kind: 'skip' });
  assert.deepEqual(sidecarStep('A.NEF', words, [photo({ id: 'p1', name: 'A.NEF', stage: 'unreadable' })], true), { kind: 'skip' });
  assert.deepEqual(sidecarStep('A.NEF', words, [photo({ id: 'p1', name: 'A.NEF' }), photo({ id: 'p2', name: 'A.NEF' })], false), { kind: 'skip' });
  // A copy ("Copy 2") never takes a sidecar.
  assert.deepEqual(sidecarStep('A.NEF', words, [photo({ id: 'p1', name: 'A.NEF' }), photo({ id: 'c', name: 'A.NEF', copyOf: 'p1' })], false),
    { kind: 'apply', id: 'p1', rating: 4, keep: true, rejectLeft: false });
  // The person's own choices win.
  assert.deepEqual(sidecarStep('A.NEF', words, [photo({ id: 'p1', name: 'A.NEF', rating: 2, decision: 'reject' })], false),
    { kind: 'apply', id: 'p1', rating: null, keep: false, rejectLeft: false });
  // A reject from another app is left for the person, and said.
  assert.deepEqual(sidecarStep('A.NEF', { rating: 0, decision: 'reject' }, [photo({ id: 'p1', name: 'A.NEF' })], false),
    { kind: 'apply', id: 'p1', rating: null, keep: false, rejectLeft: true });
});

test('reading uses V2\'s checked reader and gives null for anything it refuses', async () => {
  const file = new File(['<x/>'], 'A.xmp');
  const seen: string[] = [];
  const ok = await readSidecar(file, async (f, frame) => { seen.push(`${f.name}|${frame.filename}`); return { rating: 3, decision: 'keep', keywords: ['heron'] }; });
  assert.deepEqual(ok, { rating: 3, decision: 'keep' });
  assert.deepEqual(seen, ['A.xmp|A.xmp']);
  assert.equal(await readSidecar(file, async () => { throw new Error('Unsupported XMP declaration.'); }), null);
});

test('saving: one sidecar per shot with stars or a decision, V2\'s packet, never a name two photos share', () => {
  const photos = [
    photo({ id: 'r', name: 'DSC_1.NEF', rating: 3, decision: 'keep' }),
    photo({ id: 'j', name: 'DSC_1.JPG', rating: 3, decision: 'keep' }), // the RAW's camera JPEG: the RAW's sidecar speaks for both
    photo({ id: 'n', name: 'DSC_2.NEF' }), // nothing to say
    photo({ id: 'x', name: 'DSC_3.NEF', decision: 'reject' }),
    photo({ id: 'c', name: 'DSC_3.NEF', copyOf: 'x', rating: 5 }), // a copy has no sidecar of its own
    photo({ id: 'd1', name: 'IMG_9.CR3', rating: 1 }), photo({ id: 'd2', name: 'IMG_9.CR3', rating: 2 }), // two folders
    photo({ id: 'u', name: 'DSC_4.NEF', rating: 5, stage: 'unreadable' }),
  ];
  const { files, sameName } = sidecarsToSave(photos);
  assert.deepEqual(files.map((f) => f.name), ['DSC_1.xmp', 'DSC_3.xmp']);
  assert.equal(sameName, 2);
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  assert.match(text(files[0].bytes), /xmp:Rating="3"/);
  assert.match(text(files[0].bytes), /xmpDM:pick="1"/);
  assert.match(text(files[1].bytes), /xmpDM:pick="-1"/);
});

test('one sidecar saves as .xmp, several as a store-only ZIP named after the shoot; nothing to save is null', async () => {
  assert.equal(sidecarDownload([], 'Shoot'), null);
  const one = sidecarDownload([{ name: 'A.xmp', bytes: new Uint8Array([60]) }], 'Shoot');
  assert.equal(one?.name, 'A.xmp');
  assert.equal(one?.blob.type, 'application/rdf+xml');
  const zip = sidecarDownload([{ name: 'A.xmp', bytes: new Uint8Array([60]) }, { name: 'B.xmp', bytes: new Uint8Array([61]) }], 'Kestrels: dusk');
  assert.equal(zip?.name, 'Kestrels- dusk XMP.zip');
  const entries = unzipSync(new Uint8Array(await zip!.blob.arrayBuffer()));
  assert.deepEqual(Object.keys(entries).sort(), ['A.xmp', 'B.xmp']);
  assert.equal(sidecarDownload([{ name: 'A.xmp', bytes: new Uint8Array([60]) }, { name: 'B.xmp', bytes: new Uint8Array([61]) }], '  ')?.name, 'InFlight XMP.zip');
});

test('keywords go onto the sidecar as each leaf and its parents', () => {
  const { files } = sidecarsToSave([photo({ id: 'k', name: 'DSC_9.NEF', keywords: ['Birds > Kingfisher'] })]);
  const text = new TextDecoder().decode(files[0].bytes);
  assert.match(text, /<rdf:li>Kingfisher<\/rdf:li>/);
  assert.match(text, /<rdf:li>Birds<\/rdf:li>/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLACE_IN_FILES_KEY, readPlaceInFiles, savePlaceInFiles } from '../../providers/placeInFiles';
import { withPlaceXmp } from './placeXmp';

const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9])], { type: 'image/jpeg' });
const place = { near: 'Rhayader', region: 'Wales', country: 'GB' };
const text = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());

test('the place goes into a saved file only when the person turned it on (off by default)', async () => {
  const memory = new Map<string, string>();
  const store = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v); } };
  assert.equal(readPlaceInFiles(store), false, 'off when nothing is stored');
  assert.equal(readPlaceInFiles(null), false);
  assert.equal(readPlaceInFiles({ getItem: () => { throw new Error('blocked'); }, setItem: () => undefined }), false);
  assert.equal(savePlaceInFiles(true, store), true);
  assert.equal(memory.get(PLACE_IN_FILES_KEY), 'on');
  assert.equal(savePlaceInFiles(false, store), false);

  const off = await withPlaceXmp(jpeg(), { place }, false);
  assert.equal(off.size, jpeg().size, 'off: the file as made');
});

test('on: town, region and country in standard XMP fields, never the GPS position; other files as made', async () => {
  const on = await withPlaceXmp(jpeg(), { place }, true);
  const words = await text(on);
  assert.match(words, /http:\/\/ns\.adobe\.com\/xap\/1\.0\//);
  assert.match(words, /<photoshop:City>Rhayader<\/photoshop:City><photoshop:State>Wales<\/photoshop:State><photoshop:Country>United Kingdom<\/photoshop:Country>/);
  assert.doesNotMatch(words, /GPS/);
  const bytes = new Uint8Array(await on.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0xff, 0xd8, 0xff, 0xe1], 'an APP1 segment right after the start of the JPEG');

  const tiff = new Blob([new Uint8Array([0x49, 0x49, 0x2a, 0x00, 1, 2, 3, 4])], { type: 'image/tiff' });
  assert.equal(await withPlaceXmp(tiff, { place }, true), tiff, 'a TIFF is saved as it is');
  const plain = jpeg();
  assert.equal(await withPlaceXmp(plain, { place: {} }, true), plain, 'nothing named: nothing written');
  assert.equal(await withPlaceXmp(plain, { place: undefined }, true), plain);
});

test('with Share › Include camera details too: both go in, the Exif block first (as the engine saves them)', async () => {
  const { withCameraDetails } = await import('./cameraDetails');
  const both = await withCameraDetails(await withPlaceXmp(jpeg(), { place }, true), { model: 'NIKON Z 8', iso: 400 });
  const words = new TextDecoder('latin1').decode(new Uint8Array(await both.arrayBuffer()));
  const exif = words.indexOf('Exif\0\0'), xmp = words.indexOf('http://ns.adobe.com/xap/1.0/');
  assert.ok(exif > 0 && xmp > 0, 'both blocks are in the file');
  assert.ok(exif < xmp, 'the Exif block comes before the XMP one');
  assert.match(words, /<photoshop:City>Rhayader<\/photoshop:City>/);
});

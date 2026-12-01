import assert from 'node:assert/strict';
import { test } from 'node:test';
import exifr from 'exifr';
import { orientationCode, orientFocusArea, readCameraFocus } from './cameraFocus';
import { jpegWithMakerNote, nikonAfInfo2Bytes, nikonMakerNote, type NikonAfInfo2Fixture } from './cameraFocusFixture';

const Z8: NikonAfInfo2Fixture = {
  version: '0400', areaMode: 193, coordinatesAvailable: true, afImage: [8256, 5504], centre: [2064, 1376], size: [400, 300], focusResult: 1,
};

/** The maker note as the app gets it: exifr's `makerNote` segment of a real EXIF block. */
async function focusOf(order: 'MM' | 'II', fixture: NikonAfInfo2Fixture, make = 'NIKON CORPORATION') {
  const jpeg = jpegWithMakerNote(make, 'NIKON Z 8', nikonMakerNote(order, nikonAfInfo2Bytes(order, fixture)), order);
  const segments = await exifr.parse(jpeg, { mergeOutput: false, makerNote: true });
  return readCameraFocus(segments?.makerNote, segments?.ifd0?.Make);
}

test('a Z 8 single-point frame gives its AF mode, the camera verdict and the AF box (ExifTool reads the same bytes alike)', async () => {
  // Cross-checked once with ExifTool 13: AFAreaMode Single, FocusResult Focus, AFAreaX/YPosition 2064/1376, 400 x 300.
  const focus = await focusOf('MM', Z8);
  assert.equal(focus?.source, 'nikon-afinfo2');
  assert.equal(focus?.areaMode, 'single');
  assert.equal(focus?.focusConfirmed, true);
  const near = (a: number | undefined, b: number) => assert.ok(a !== undefined && Math.abs(a - b) < 0.0002, `${a} vs ${b}`);
  near(focus?.area?.x, (2064 - 200) / 8256);
  near(focus?.area?.y, (1376 - 150) / 5504);
  near(focus?.area?.width, 400 / 8256);
  near(focus?.area?.height, 300 / 5504);
});

test('little-endian maker notes read the same', async () => {
  assert.deepEqual(await focusOf('II', Z8), await focusOf('MM', Z8));
});

test('the camera saying "out of focus" is kept as such, not dropped', async () => {
  const focus = await focusOf('MM', { ...Z8, focusResult: 0 });
  assert.equal(focus?.focusConfirmed, false);
});

test('auto-area without a recorded position keeps the mode but invents no box', async () => {
  const focus = await focusOf('MM', { ...Z8, areaMode: 197, coordinatesAvailable: false });
  assert.equal(focus?.areaMode, 'auto');
  assert.equal(focus?.area, undefined);
});

test('Expeed 6 bodies (Z 6II, Z 7II) are read from their own offsets, with no focus verdict', async () => {
  const focus = await focusOf('MM', { version: '0300', areaMode: 195, coordinatesAvailable: true, afImage: [8256, 5504], centre: [4128, 2752], size: [800, 800] });
  assert.equal(focus?.areaMode, 'wide-s');
  assert.equal(focus?.focusConfirmed, undefined);
  assert.ok(focus?.area && Math.abs(focus.area.x + focus.area.width / 2 - 0.5) < 0.001);
});

test('unknown versions, other makers, and boxes outside the frame give nothing rather than a guess', async () => {
  assert.equal(await focusOf('MM', { ...Z8, version: '0101' as never }), null);
  assert.equal(await focusOf('MM', Z8, 'Canon'), null);
  const outside = await focusOf('MM', { ...Z8, centre: [9000, 1376] });
  assert.equal(outside?.area, undefined);
  assert.equal(readCameraFocus(undefined, 'NIKON CORPORATION'), null);
  assert.equal(readCameraFocus(new Uint8Array([0x4e, 0x69, 0x6b]), 'NIKON CORPORATION'), null);
});

test('damaged or random maker notes never throw', () => {
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed & 0xff; };
  const good = nikonMakerNote('MM', nikonAfInfo2Bytes('MM', Z8));
  for (let round = 0; round < 500; round++) {
    const bytes = Uint8Array.from(good);
    for (let i = 0; i < 6; i++) bytes[10 + (random() * 7) % (bytes.length - 10)] = random();
    assert.doesNotThrow(() => readCameraFocus(bytes, 'NIKON CORPORATION'));
    assert.doesNotThrow(() => readCameraFocus(bytes.subarray(0, random() % bytes.length), 'NIKON CORPORATION'));
  }
});

test('the upright box follows the EXIF Orientation, in numbers or exifr words', async () => {
  const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.1 };
  // A portrait frame turned 90° clockwise: the sensor's top-left corner lands at the top-right of the picture shown.
  assert.deepEqual(orientFocusArea(box, 6), { x: 0.7, y: 0.1, width: 0.1, height: 0.3 });
  assert.deepEqual(orientFocusArea(box, 8), { x: 0.2, y: 0.6, width: 0.1, height: 0.3 });
  assert.deepEqual(orientFocusArea(box, 3), { x: 0.6, y: 0.7, width: 0.3, height: 0.1 });
  assert.deepEqual(orientFocusArea(box, 1), box);
  // Every orientation keeps the box inside the frame and its area unchanged.
  for (let code = 1; code <= 8; code++) {
    const turned = orientFocusArea(box, code);
    assert.ok(turned.x >= 0 && turned.y >= 0 && turned.x + turned.width <= 1.0001 && turned.y + turned.height <= 1.0001, `orientation ${code}`);
    assert.ok(Math.abs(turned.width * turned.height - 0.03) < 1e-6);
  }
  assert.equal(orientationCode('Rotate 90 CW'), 6);
  assert.equal(orientationCode(undefined), 1);
  assert.equal(orientationCode('Sideways, probably'), null);
  assert.equal(orientationCode(9), null);
});

test('readCameraFocus gives the upright box, and none when the orientation cannot be read', async () => {
  const jpeg = jpegWithMakerNote('NIKON CORPORATION', 'NIKON Z 8', nikonMakerNote('MM', nikonAfInfo2Bytes('MM', Z8)), 'MM');
  const segments = await exifr.parse(jpeg, { mergeOutput: false, makerNote: true });
  const portrait = readCameraFocus(segments?.makerNote, 'NIKON CORPORATION', 'Rotate 90 CW');
  assert.deepEqual(portrait?.uprightArea, orientFocusArea(portrait!.area!, 6));
  assert.deepEqual(readCameraFocus(segments?.makerNote, 'NIKON CORPORATION')?.uprightArea, readCameraFocus(segments?.makerNote, 'NIKON CORPORATION')?.area);
  assert.equal(readCameraFocus(segments?.makerNote, 'NIKON CORPORATION', 'nonsense')?.uprightArea, undefined);
});

// ---- Sony and Canon (maker-note offsets from the TIFF block). Synthetic files only; ExifTool 13 reads each fixture
// below to the same numbers (FocusLocation, FocusFrameSize; AFAreaMode, AF image size, point sizes and positions,
// points in focus and selected), checked 1 Dec 2026.
import { exifTiffOf, parseCanonAfInfo2, parseSonyFocus, readCameraFocusFromTiff } from './cameraFocus';
import { canonAfInfo2Words, canonMakerNote, sonyMakerNote, type CanonAfFixture } from './cameraFocusFixture';
import { parseImageExif } from './exifParser';

const tiffOf = (jpeg: Uint8Array) => exifTiffOf(jpeg);
const close = (a: number | undefined, b: number, what = '') => assert.ok(a !== undefined && Math.abs(a - b) < 0.0002, `${what} ${a} vs ${b}`);

test('Sony: FocusLocation with its focus frame gives that frame round the point, in either byte order', () => {
  for (const order of ['II', 'MM'] as const) {
    const jpeg = jpegWithMakerNote('SONY', 'ILCE-7M3', sonyMakerNote(order, [6000, 4000, 4500, 1000], [300, 200, 257]), order);
    const focus = readCameraFocusFromTiff(tiffOf(jpeg), 'SONY', 'ILCE-7M3');
    assert.equal(focus?.source, 'sony-focus-location', order);
    assert.equal(focus?.point, undefined);
    close(focus?.area?.x, (4500 - 150) / 6000, 'x'); close(focus?.area?.y, (1000 - 100) / 4000, 'y');
    close(focus?.area?.width, 300 / 6000, 'w'); close(focus?.area?.height, 200 / 4000, 'h');
  }
});

test('Sony: without a focus frame only the point is known, and it says so', () => {
  const jpeg = jpegWithMakerNote('SONY', 'ILCE-1', sonyMakerNote('MM', [8640, 5760, 2000, 4000]), 'MM');
  const focus = readCameraFocusFromTiff(tiffOf(jpeg), 'SONY', 'ILCE-1');
  assert.equal(focus?.point, true);
  close(focus?.area?.x, 2000 / 8640); close(focus?.area?.y, 4000 / 5760);
  assert.ok(focus!.area!.width < 0.001 && focus!.area!.height < 0.001);
  // ARW maker notes have no "SONY DSC" header: the IFD starts at once (one starting 01 00 is another layout: ExifTool's
  // MakerNoteSony5 condition), here with two entries, the frame size marked not valid.
  const raw = jpegWithMakerNote('SONY', 'ILCE-7M4', sonyMakerNote('II', [7008, 4672, 1000, 1000], [300, 200, 0], false), 'II');
  close(readCameraFocusFromTiff(tiffOf(raw), 'SONY', 'ILCE-7M4')?.area?.x, 1000 / 7008);
});

test('Sony: the exact centre is what the camera records when it does not know, so it is not shown as a focus point', () => {
  assert.equal(parseSonyFocus([6000, 4000, 3000, 2000], null), null);
  assert.equal(parseSonyFocus([6000, 4000, 3001, 2000], [300, 200, 257]), null);
  assert.equal(parseSonyFocus([0, 4000, 10, 10], null), null);
  assert.equal(parseSonyFocus([6000, 4000, 7000, 10], null), null, 'outside the frame');
  // A frame size whose "valid" word is 0 is not used (ExifTool prints n/a).
  assert.equal(parseSonyFocus([6000, 4000, 100, 100], [300, 200, 0])?.point, true);
});

const R5: CanonAfFixture = {
  mode: 2, afImage: [8192, 5464],
  points: [{ w: 200, h: 150, x: -1500, y: 800 }, { w: 200, h: 150, x: 0, y: 0 }, { w: 200, h: 150, x: 1000, y: -500 }],
  inFocus: [0], selected: [0],
};

test('Canon EOS: the AF point in focus, from the image centre with Y upwards, and its mode', () => {
  for (const order of ['II', 'MM'] as const) {
    const jpeg = jpegWithMakerNote('Canon', 'Canon EOS R5', canonMakerNote(order, canonAfInfo2Words(R5)), order);
    const focus = readCameraFocusFromTiff(tiffOf(jpeg), 'Canon', 'Canon EOS R5');
    assert.equal(focus?.source, 'canon-afinfo2', order);
    assert.equal(focus?.areaMode, 'single');
    // Point 0: centre (4096 − 1500, 2732 − 800) = (2596, 1932); 200 × 150.
    close(focus?.area?.x, (2596 - 100) / 8192, 'x'); close(focus?.area?.y, (1932 - 75) / 5464, 'y');
    close(focus?.area?.width, 200 / 8192); close(focus?.area?.height, 150 / 5464);
  }
});

test('Canon EOS: several points in focus give the box round them; none in focus uses the selected ones; none at all, no box', () => {
  const two = parseCanonAfInfo2(canonAfInfo2Words({ ...R5, inFocus: [0, 2] }))!;
  close(two.area?.x, (2596 - 100) / 8192); close(two.area!.x + two.area!.width, (4096 + 1000 + 100) / 8192);
  close(two.area?.y, (1932 - 75) / 5464); close(two.area!.y + two.area!.height, (2732 + 500 + 75) / 5464);
  close(parseCanonAfInfo2(canonAfInfo2Words({ ...R5, inFocus: [], selected: [1] }))?.area?.x, (4096 - 100) / 8192);
  const none = parseCanonAfInfo2(canonAfInfo2Words({ ...R5, inFocus: [], selected: [] }));
  assert.equal(none?.area, undefined, 'no box invented');
  assert.equal(none?.areaMode, 'single');
  // More than 16 points: the bits run on into the next word.
  const many = Array.from({ length: 20 }, (_, i) => ({ w: 100, h: 100, x: i * 100 - 1000, y: 0 }));
  close(parseCanonAfInfo2(canonAfInfo2Words({ mode: 9, afImage: [6000, 4000], points: many, inFocus: [17] }))?.area?.x, (3000 + 700 - 50) / 6000);
});

test('Canon: PowerShot (Y the other way), other makers, damaged or missing records give nothing rather than a guess', () => {
  const words = canonAfInfo2Words(R5);
  assert.equal(readCameraFocusFromTiff(tiffOf(jpegWithMakerNote('Canon', 'Canon PowerShot G7 X', canonMakerNote('II', words), 'II')), 'Canon', 'Canon PowerShot G7 X'), null);
  assert.equal(readCameraFocusFromTiff(tiffOf(jpegWithMakerNote('Canon', 'Canon EOS R5', canonMakerNote('II', words), 'II')), 'FUJIFILM', 'X-T5'), null);
  assert.equal(parseCanonAfInfo2(words.slice(0, 12)), null, 'cut short');
  assert.equal(readCameraFocusFromTiff(new Uint8Array(64), 'SONY', 'ILCE-1'), null);
  assert.equal(exifTiffOf(new Uint8Array([1, 2, 3])), null);
  for (let seed = 1; seed < 40; seed += 1) {
    const junk = Uint8Array.from({ length: 400 }, (_, i) => (i * seed * 7919) & 0xff);
    junk[0] = 0x49; junk[1] = 0x49; junk[2] = 42; junk[3] = 0; junk[4] = 8;
    assert.doesNotThrow(() => readCameraFocusFromTiff(junk, seed % 2 ? 'SONY' : 'Canon', 'Canon EOS R6'));
  }
});

test('Sony and Canon: the upright box follows the EXIF Orientation, and the whole EXIF reader finds it', async () => {
  const jpeg = jpegWithMakerNote('Canon', 'Canon EOS R5', canonMakerNote('II', canonAfInfo2Words(R5)), 'II', 6);
  const focus = readCameraFocusFromTiff(tiffOf(jpeg), 'Canon', 'Canon EOS R5', 6)!;
  assert.deepEqual(focus.uprightArea, orientFocusArea(focus.area!, 6));
  const parsed = await parseImageExif(new Blob([jpeg as Uint8Array<ArrayBuffer>]), 'r5.jpg');
  assert.equal(parsed.cameraFocus?.source, 'canon-afinfo2');
  close(parsed.cameraFocus?.uprightArea?.x, focus.uprightArea!.x);
  const sony = await parseImageExif(new Blob([jpegWithMakerNote('SONY', 'ILCE-7M3', sonyMakerNote('II', [6000, 4000, 4500, 1000], [300, 200, 257]), 'II') as Uint8Array<ArrayBuffer>]), 'a7.jpg');
  assert.equal(sony.cameraFocus?.source, 'sony-focus-location');
});

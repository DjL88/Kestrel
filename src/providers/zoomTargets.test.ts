import test from 'node:test';
import assert from 'node:assert/strict';
import { searchZoomTargets, type ZoomSearch } from './zoomTargets';
import { findEye, lumaOf } from '../core/eyeFinder';
import { padBox, type PictureBox } from '../v2/engineClient/eyeZoom';
import { parseSwitchDoc, setOwnerSwitches } from '../core/featureSwitches';
import { previewKey, previewOn } from '../core/previewFeatures';

// A synthetic picture (luma only): pale sky, a soft grey body, and optional dark spots (an eye with a catchlight, or
// plumage spots). The "framed" picture the detector sees is the same size, so its boxes are in these pixels.
const W = 600, H = 400;
const BODY = { cx: 380, cy: 220, rx: 150, ry: 90 };
const inBody = (x: number, y: number) => ((x - BODY.cx) / BODY.rx) ** 2 + ((y - BODY.cy) / BODY.ry) ** 2 <= 1;

function picture(spots: { x: number; y: number; r: number; catchlight?: boolean }[]) {
  const luma = new Float32Array(W * H).fill(0.85);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (inBody(x, y)) luma[y * W + x] = 0.55 + 0.03 * Math.sin(x * 0.7) * Math.cos(y * 0.5);
  }
  for (const spot of spots) for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (Math.hypot(x - spot.x, y - spot.y) <= spot.r) luma[y * W + x] = 0.08;
    if (spot.catchlight && Math.hypot(x - (spot.x - spot.r * 0.3), y - (spot.y - spot.r * 0.3)) <= Math.max(1, spot.r * 0.25)) luma[y * W + x] = 0.95;
  }
  return luma;
}

/** The crop the app reads, at the picture's own resolution (nearest pixel). */
function cropOf(luma: Float32Array, region: PictureBox) {
  const width = Math.max(16, Math.round(region.width * W));
  const height = Math.max(16, Math.round(region.height * H));
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const sx = Math.min(W - 1, Math.floor((region.x + ((x + 0.5) / width) * region.width) * W));
    const sy = Math.min(H - 1, Math.floor((region.y + ((y + 0.5) / height) * region.height) * H));
    out[y * width + x] = luma[sy * W + sx];
  }
  return { luma: out, width, height };
}

/** The outline's subject grid for the body, base64 bytes as the detector stores it. */
function bodyGrid(gw = 120, gh = 80) {
  let bytes = '';
  for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) bytes += String.fromCharCode(inBody(((x + 0.5) / gw) * W, ((y + 0.5) / gh) * H) ? 255 : 0);
  return { w: gw, h: gh, data: btoa(bytes) };
}

const EYE = { x: 470, y: 180, r: 7, catchlight: true };
const BOX = { box: { x: BODY.cx - BODY.rx, y: BODY.cy - BODY.ry, w: BODY.rx * 2, h: BODY.ry * 2 }, score: 0.8 };
const noOutline = () => Promise.reject(new Error('The optional subject mask model is not installed in this preview.'));

function search(over: Partial<ZoomSearch> & { luma?: Float32Array } = {}): ZoomSearch & { boxAsked: () => number } {
  const luma = over.luma ?? picture([EYE]);
  let asked = 0;
  const detectorBox = over.detectorBox ?? (async () => BOX);
  return {
    outline: noOutline,
    framed: { width: W, height: H },
    boxWithoutOutline: true,
    readCrop: (region) => cropOf(luma, region),
    ...over,
    detectorBox: () => { asked += 1; return detectorBox(); },
    boxAsked: () => asked,
  };
}

test('with the preview off, a missing outline is still a failure and the detector is not asked (the zoom goes to the centre)', async () => {
  const s = search({ boxWithoutOutline: false });
  await assert.rejects(searchZoomTargets(s), /not installed/);
  assert.equal(s.boxAsked(), 0);
});

test('with the preview on and no outline, the detector box becomes the subject and an eye in it is only ever possible', async () => {
  const found = await searchZoomTargets(search());
  assert.equal(found.source, 'detectorBox');
  assert.ok(found.subject);
  assert.ok(Math.abs(found.subject.x - (BODY.cx - BODY.rx) / W) < 1e-9 && Math.abs(found.subject.width - (2 * BODY.rx) / W) < 1e-9);
  assert.ok(found.eye, 'the dark, round spot with a catchlight is found inside the box');
  assert.ok(Math.abs(found.eye.x * W - EYE.x) <= 2 * EYE.r && Math.abs(found.eye.y * H - EYE.y) <= 2 * EYE.r, `${found.eye.x * W}, ${found.eye.y * H}`);
  // No outline, so the finder cannot know the spot is inside the subject: never "Zoomed to the eye." The finder on its
  // own calls this spot 'likely' (with no weights everything counts as inside), which is exactly what is held back.
  assert.equal(found.eye.confidence, 'possible');
  const region = padBox(found.subject, 0.12);
  const crop = cropOf(picture([EYE]), region);
  assert.equal(findEye({ ...crop, subject: null })?.confidence, 'likely');
});

test('the same eye found with the outline keeps its own confidence, and the detector is never asked', async () => {
  const s = search({ outline: async () => ({ usable: true, grid: bodyGrid() }) });
  const found = await searchZoomTargets(s);
  assert.equal(found.source, 'outline');
  assert.equal(s.boxAsked(), 0);
  assert.ok(found.eye);
  assert.equal(found.eye.confidence, 'likely');
});

test('an outline that runs but finds no clear subject is not replaced by the detector box', async () => {
  const s = search({ outline: async () => ({ usable: false, grid: bodyGrid() }) });
  assert.deepEqual(await searchZoomTargets(s), { eye: null, subject: null, source: 'outline' });
  assert.equal(s.boxAsked(), 0);
});

test('no detector either: the outline\'s own failure stands', async () => {
  const s = search({ detectorBox: () => Promise.reject(new Error('The optional subject detector is not installed in this preview.')) });
  await assert.rejects(searchZoomTargets(s), /subject mask model/);
});

test('a detector that failed to load earlier gets one fresh try in this search, so Zoom to eye is not stuck on the centre', async () => {
  let resets = 0;
  let failing = true;
  const s = search({
    detectorBox: async () => { if (failing) throw new Error('The subject tools could not load. Reload the page and try again.'); return BOX; },
    retryDetector: () => { resets += 1; failing = false; },
  });
  const found = await searchZoomTargets(s);
  assert.equal(found.source, 'detectorBox');
  assert.ok(found.subject, 'the subject from the second try');
  assert.equal(resets, 1);
  assert.equal(s.boxAsked(), 2);
});

test("a detector that fails again after its fresh try: the outline's own failure stands, and it is tried only twice", async () => {
  let resets = 0;
  const s = search({
    detectorBox: () => Promise.reject(new Error('The subject tools could not load.')),
    retryDetector: () => { resets += 1; },
  });
  await assert.rejects(searchZoomTargets(s), /subject mask model/);
  assert.equal(resets, 1);
  assert.equal(s.boxAsked(), 2);
});

test('nothing detected, or a doubtful box, gives no subject (the zoom goes to the centre)', async () => {
  assert.deepEqual(await searchZoomTargets(search({ detectorBox: async () => null })), { eye: null, subject: null, source: 'detectorBox' });
  assert.deepEqual(await searchZoomTargets(search({ detectorBox: async () => ({ ...BOX, score: 0.31 }) })), { eye: null, subject: null, source: 'detectorBox' });
});

test('spotty plumage in the box gives no eye, so the zoom goes to the subject instead', async () => {
  const luma = picture([{ x: 300, y: 200, r: 7 }, { x: 380, y: 250, r: 7 }, { x: 460, y: 200, r: 7 }]);
  const found = await searchZoomTargets(search({ luma }));
  assert.equal(found.eye, null);
  assert.ok(found.subject);
});

test('a box running off the frame edge is kept inside the picture, and its padded crop too', async () => {
  let asked: PictureBox | null = null;
  const luma = picture([EYE]);
  const found = await searchZoomTargets(search({
    detectorBox: async () => ({ box: { x: 300, y: 100, w: 400, h: 400 }, score: 0.7 }),
    readCrop: (region) => { asked = region; return cropOf(luma, region); },
  }));
  assert.ok(found.subject);
  assert.ok(found.subject.x + found.subject.width <= 1 + 1e-9 && found.subject.y + found.subject.height <= 1 + 1e-9);
  assert.ok(asked);
  const crop = asked as PictureBox;
  assert.ok(crop.x >= 0 && crop.y >= 0 && crop.x + crop.width <= 1 + 1e-9 && crop.y + crop.height <= 1 + 1e-9, JSON.stringify(crop));
  if (found.eye) assert.equal(found.eye.confidence, 'possible');
});

test('with the owner\'s subject-finder switch off, the preview reads as off and the detector is never asked', async () => {
  const storage = { getItem: (key: string) => (key === previewKey('subjectBoxZoom') ? '1' : null) };
  assert.equal(previewOn('subjectBoxZoom', storage), true);
  setOwnerSwitches(parseSwitchDoc({ 'subject-detector': { device: false } }));
  try {
    assert.equal(previewOn('subjectBoxZoom', storage), false);
    // Even if the preview were read as on before the switch arrived, the search itself refuses to ask the detector:
    // the outline's own failure stands, so no subject is found and the zoom goes to the centre.
    const s = search({ boxWithoutOutline: true });
    await assert.rejects(searchZoomTargets(s), /subject mask model/);
    assert.equal(s.boxAsked(), 0);
  } finally {
    setOwnerSwitches(null);
  }
  const s = search();
  assert.ok((await searchZoomTargets(s)).subject);
  assert.equal(s.boxAsked(), 1);
});

test('a detector box that is nearly the whole frame gives no subject, so no eye is searched for (the zoom goes to the centre)', async () => {
  let read = 0;
  const found = await searchZoomTargets(search({
    detectorBox: async () => ({ box: { x: 0, y: 0, w: W, h: H }, score: 0.8 }),
    readCrop: (region) => { read += 1; return cropOf(picture([EYE]), region); },
  }));
  assert.deepEqual(found, { eye: null, subject: null, source: 'detectorBox' });
  assert.equal(read, 0);
});

test('the detector\'s box is counted in the framed picture\'s pixels, which are smaller than the preview the eye is read from', async () => {
  const full = await searchZoomTargets(search());
  // In the app the detector sees a copy scaled down for speed, while the crop is read from the full preview.
  const half = await searchZoomTargets(search({
    framed: { width: W / 2, height: H / 2 },
    detectorBox: async () => ({ box: { x: BOX.box.x / 2, y: BOX.box.y / 2, w: BOX.box.w / 2, h: BOX.box.h / 2 }, score: BOX.score }),
  }));
  assert.ok(full.subject && half.subject && full.eye && half.eye);
  for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(half.subject[key] - full.subject[key]) < 1e-9, key);
  assert.ok(Math.abs(half.eye.x - full.eye.x) < 1e-9 && Math.abs(half.eye.y - full.eye.y) < 1e-9);
  assert.ok(Math.abs(half.eye.x * W - EYE.x) <= 2 * EYE.r && Math.abs(half.eye.y * H - EYE.y) <= 2 * EYE.r);
  assert.equal(half.eye.confidence, 'possible');
});

test('a crop read as RGBA pixels, as the app reads it (the eye search then runs in the subject steps worker), finds the same eye as its brightness', async () => {
  const rgbaOf = (crop: { luma: Float32Array; width: number; height: number }) => {
    const rgba = new Uint8ClampedArray(crop.width * crop.height * 4);
    for (let i = 0; i < crop.luma.length; i += 1) { const v = Math.round(crop.luma[i] * 255); rgba.set([v, v, v, 255], i * 4); }
    return { rgba, width: crop.width, height: crop.height };
  };
  const luma = picture([EYE]);
  for (const outline of [async () => ({ usable: true, grid: bodyGrid() }), noOutline]) {
    const asPixels = await searchZoomTargets(search({ outline, readCrop: (region) => rgbaOf(cropOf(luma, region)) }));
    const asBrightness = await searchZoomTargets(search({ outline, readCrop: (region) => {
      const crop = rgbaOf(cropOf(luma, region));
      return { luma: lumaOf(crop.rgba, crop.width, crop.height), width: crop.width, height: crop.height };
    } }));
    assert.ok(asPixels.eye, 'the eye is found');
    assert.deepEqual(asPixels, asBrightness);
  }
});

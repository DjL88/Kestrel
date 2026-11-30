import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ORIGINAL } from '../engine/types';
import { colourPatches, findConfusions, simulateColour, svgMatrixValues } from './colourVision';
import { measureLook } from './look';
import { MAX_SHOWN, shownSuggestions, suggest } from './helper';
import { placeJob } from '../engine/placement';
import { cameraText, detailsLine, shutterText } from './details';

function picture(width: number, height: number, paint: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [r, g, b] = paint(x, y);
    const i = (y * width + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { data, width, height };
}

test('colour vision: grey stays grey, red and green move together under red-green', () => {
  const grey = simulateColour('red-green', 128, 128, 128);
  for (const c of grey) assert.ok(Math.abs(c - 128) <= 2);
  assert.equal(svgMatrixValues('red-green').split(' ').length, 20);
});

test('colour vision: an orange-red bird on green grass is flagged for red-green, not for blue-yellow', () => {
  const p = picture(64, 64, (x) => (x < 32 ? [200, 90, 40] : [95, 120, 40]));
  const patches = colourPatches(p.data, p.width, p.height);
  assert.ok(patches.length >= 2, JSON.stringify(patches));
  assert.ok(findConfusions(patches, 'red-green').length >= 1);
  assert.equal(findConfusions(patches, 'blue-yellow').length, 0);
});

test('look: clipping, subject lightness and sharpness are measured', () => {
  const p = picture(64, 64, (x, y) => (x > 48 ? [255, 255, 255] : (x + y) % 2 ? [40, 40, 40] : [60, 60, 60]));
  const subject = new Float32Array(64 * 64);
  for (let y = 24; y < 40; y += 1) for (let x = 24; x < 40; x += 1) subject[y * 64 + x] = 1;
  const look = measureLook({ ...p, subject });
  assert.ok(look.clippedHighlights > 0.2);
  assert.ok(look.subjectL !== null && look.backgroundL !== null && look.subjectL < look.backgroundL);
  assert.equal(look.sharpness.length, look.blocksX * look.blocksY);
});

test('helper: suggests recovering clipped highlights and brightening a dark subject; never more than three shown', () => {
  const p = picture(64, 64, (x) => (x > 40 ? [255, 255, 255] : [50, 50, 50]));
  const subject = new Float32Array(64 * 64);
  for (let y = 20; y < 44; y += 1) for (let x = 10; x < 30; x += 1) subject[y * 64 + x] = 1;
  const look = measureLook({ ...p, subject });
  const all = suggest({ look, recipe: ORIGINAL, subjectTrusted: true, iso: 6400, noise: 6, vision: 'off', confusions: [] });
  const ids = all.map((s) => s.id);
  assert.ok(ids.includes('highlights'));
  assert.ok(ids.includes('subject'));
  assert.ok(ids.includes('noise'));
  for (const s of all) if (s.apply) assert.notDeepEqual(s.apply(ORIGINAL), ORIGINAL);
  const highlights = all.find((s) => s.id === 'highlights')!;
  assert.ok(highlights.apply!(ORIGINAL).sliders.highlights < 0);
  for (const s of all) assert.ok(!/!/.test(s.title + s.reason), 'no exclamation marks');
  const { shown } = shownSuggestions(all, new Set(['highlights']));
  assert.ok(shown.length <= MAX_SHOWN);
  assert.ok(!shown.some((s) => s.id === 'highlights'), 'set aside stays aside');
});

test('helper: a well exposed, contrasty picture gets no tone suggestions', () => {
  const p = picture(64, 64, (x) => { const v = Math.round(20 + (x / 63) * 220); return [v, v, v]; });
  const look = measureLook(p);
  const all = suggest({ look, recipe: ORIGINAL, subjectTrusted: true, vision: 'off', confusions: [] });
  assert.deepEqual(all.filter((s) => ['highlights', 'shadows', 'dark', 'bright', 'flat'].includes(s.id)), []);
});

test('helper: a blue lean under a big blue sky is not called a colour cast', () => {
  const p = picture(64, 64, (x, y) => (y < 48 ? [90, 140, 215] : [180, 185, 200]));
  const look = measureLook(p);
  const withSky = suggest({ look, recipe: ORIGINAL, subjectTrusted: true, vision: 'off', confusions: [], blueShare: 0.75 });
  assert.ok(!withSky.some((s) => s.id === 'cast'));
});

test('helper: a lit subject on a black background (low key) is not told to brighten or lift the blacks', () => {
  const p = picture(64, 64, (x, y) => (x > 20 && x < 44 && y > 20 && y < 44 ? [150, 140, 120] : [2, 2, 2]));
  const subject = new Float32Array(64 * 64);
  for (let y = 21; y < 44; y += 1) for (let x = 21; x < 44; x += 1) subject[y * 64 + x] = 1;
  const all = suggest({ look: measureLook({ ...p, subject }), recipe: ORIGINAL, subjectTrusted: true, vision: 'off', confusions: [] });
  assert.deepEqual(all.filter((s) => ['dark', 'shadows'].includes(s.id)), []);
});

test('jobs: always this computer unless the cloud is connected, agreed and chosen', () => {
  const off = { connected: false, consented: false, online: true };
  const r = placeJob({ kind: 'export', photos: 200, cloud: off, chosen: 'cloud' });
  assert.equal(r.place, 'local');
  assert.equal(r.cloudAvailable, false);
  assert.equal(r.cloudWouldHelp, true);
  const on = { connected: true, consented: true, online: true };
  assert.equal(placeJob({ kind: 'export', photos: 200, cloud: on }).place, 'local', 'never automatic');
  assert.equal(placeJob({ kind: 'export', photos: 200, cloud: on, chosen: 'cloud' }).place, 'cloud');
  assert.equal(placeJob({ kind: 'export', photos: 200, cloud: { ...on, online: false }, chosen: 'cloud' }).place, 'local');
});

test('details line: only what the file says', () => {
  assert.equal(shutterText(1 / 3200), '1/3200 s');
  assert.equal(cameraText('NIKON CORPORATION', 'NIKON Z 8'), 'Nikon Z 8');
  assert.equal(detailsLine({ make: 'NIKON CORPORATION', model: 'NIKON Z 8', focalLength: 600, fNumber: 6.3, exposureTime: 1 / 3200, iso: 1600 }),
    'Nikon Z 8 · 600 mm · f/6.3 · 1/3200 s · ISO 1,600');
  assert.equal(detailsLine({}), '');
});

test('colour check: a grey scene passes; a yellow-leaning grey, clipped reds and neon colour are flagged', async () => {
  const { colourCheck } = await import('./colourCheck');
  const grey = picture(64, 64, () => [128, 128, 128]);
  const ok = colourCheck(grey, measureLook({ ...grey, subject: null }), 0);
  assert.deepEqual(ok.map((c) => c.ok), [true, true, true]);
  const warm = picture(64, 64, () => [140, 134, 116]);
  assert.equal(colourCheck(warm, measureLook({ ...warm, subject: null }), 0)[0].title, 'Leans yellow');
  const neon = picture(64, 64, (x) => (x < 32 ? [255, 10, 20] : [128, 128, 128]));
  const flags = colourCheck(neon, measureLook({ ...neon, subject: null }), 0);
  assert.equal(flags[1].ok, false);
  assert.equal(flags[2].ok, false);
});

test('photo checks: focus, light and colour in one list, unknown stays unknown', async () => {
  const { photoChecks } = await import('./checks');
  const look = { clippedHighlights: 0.05, clippedShadows: 0 } as Parameters<typeof photoChecks>[0]['look'];
  const colour = [{ id: 'balance' as const, ok: true, title: 'White balance looks neutral', detail: '' }];
  const soft = photoChecks({ subjectSharpness: 0.3, look, colour });
  assert.equal(soft.find((c) => c.id === 'focus')?.state, 'warn');
  assert.equal(soft.find((c) => c.id === 'highlights')?.show, 'clipping');
  assert.match(soft.find((c) => c.id === 'highlights')!.title, /5%/);
  const none = photoChecks({ subjectSharpness: null, look: { ...look, clippedHighlights: 0 }, colour });
  assert.equal(none.find((c) => c.id === 'focus')?.state, 'unknown');
  assert.equal(none.find((c) => c.id === 'light')?.state, 'ok');
  assert.equal(none.filter((c) => c.area === 'Colour').length, 1);
});

test('details overlay: live EXIF tokens, tidy names, missing values left out, frame keeps the output size', async () => {
  const { detailsText, overlayPlan, fitInside, DEFAULT_STYLE } = await import('./overlay');
  const exif = { make: 'NIKON CORPORATION', model: 'NIKON Z 8', lens: 'NIKKOR Z 180-600mm f/5.6-6.3 VR', focalLength: 600, fNumber: 6.3, exposureTime: 1 / 3200 };
  const line = detailsText(exif, DEFAULT_STYLE.tokens);
  assert.equal(line, 'Nikon Z8 · Nikkor Z 180–600mm f/5.6–6.3 VR · 600 mm · f/6.3 · 1/3200 s');
  assert.ok(!line.includes('ISO'));
  assert.equal(detailsText({}, DEFAULT_STYLE.tokens), '');
  const plan = overlayPlan(1080, 1350, { ...DEFAULT_STYLE, on: true, mark: '© D' }, { title: 'Red kite', line });
  assert.equal(plan.width, 1080); assert.equal(plan.height, 1350);
  assert.ok(plan.image.y + plan.image.h < 1350 - 40);
  assert.deepEqual(plan.texts.map((t) => t.weight), [700, 400, 700]);
  const placed = fitInside(6000, 4000, plan.image);
  assert.ok(Math.abs(placed.w / placed.h - 1.5) < 0.01);
  const corner = overlayPlan(6000, 4000, { ...DEFAULT_STYLE, place: 'corner' }, { title: '', line });
  assert.deepEqual(corner.image, { x: 0, y: 0, w: 6000, h: 4000 });
  assert.ok(corner.shade && corner.texts.length === 1);
});

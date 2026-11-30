import assert from 'node:assert/strict';
import test from 'node:test';
import { AGREEMENT_TONE_LEVELS, DETAIL_MAX_EDGE, DETAIL_MAX_PIXELS, detailPlan, finerDetailSource, pictureAgreement, shownEnlarged } from './detailRegion.ts';

test('a finer picture is looked for only once the drawn picture is shown larger than it was drawn', () => {
  // The 2,200 px screen develop of a 6,048 x 4,032 frame at Fit in a 1,500 x 1,000 box: no.
  const drawn = { width: 2200, height: 1467 };
  assert.equal(shownEnlarged({ box: { width: 1500, height: 1000 }, devicePixelRatio: 1.25, renderedLongEdge: 2200, picture: drawn }), false);
  // At 100% on the same screen (the box is the photo's own size in CSS pixels): yes.
  assert.equal(shownEnlarged({ box: { width: 6048 / 1.25, height: 4032 / 1.25 }, devicePixelRatio: 1.25, renderedLongEdge: 2200, picture: drawn }), true);
  // A picture with every pixel already (an unedited JPEG at its own size) is never "enlarged" short of 115%.
  assert.equal(shownEnlarged({ box: { width: 6048, height: 4032 }, devicePixelRatio: 1, renderedLongEdge: 6048, picture: { width: 6048, height: 4032 } }), false);
  assert.equal(shownEnlarged({ box: { width: 0, height: 0 }, devicePixelRatio: 1, renderedLongEdge: 2200, picture: drawn }), false);
});

test('the camera full-size JPEG or the full develop gives more detail only when it is larger and the same shape', () => {
  const drawn = { width: 2200, height: 1467 };
  assert.equal(finerDetailSource({ width: 6048, height: 4032 }, drawn, 2200), true, 'the camera full-size JPEG');
  assert.equal(finerDetailSource({ width: 2560, height: 1707 }, drawn, 2200), false, 'a 2,560 px smart preview is not finer');
  assert.equal(finerDetailSource({ width: 4032, height: 6048 }, drawn, 2200), false, 'turned the other way: would not lie over it');
  assert.equal(finerDetailSource({ width: 6048, height: 3402 }, drawn, 2200), false, 'a 16:9 camera crop is a different shape');
});

test('the camera full-size JPEG under the 12 MP bound: at 200% the drawing stays within memory', () => {
  // 6,048 x 4,032 shown at 200% on a 2,560 x 1,440 screen at DPR 1: drawn at its own size at most, and bounded.
  const fullJpeg = { width: 6048, height: 4032 };
  const box = { left: -4000, top: -3000, width: fullJpeg.width * 2, height: fullJpeg.height * 2 };
  const plan = detailPlan({ box, visible: { left: 0, top: 0, width: 2560, height: 1440 }, devicePixelRatio: 1, renderedLongEdge: 2200, full: fullJpeg })!;
  assert.ok(plan);
  assert.equal(plan.scale, 1, 'never more pixels than the picture has');
  assert.ok(plan.region.width * plan.region.height * plan.scale ** 2 <= DETAIL_MAX_PIXELS);
});

// A 45 MP Nikon Z 8 frame, drawn by the editor at 2,200 px on its long edge.
const full = { width: 8256, height: 5504 };
const rendered = 2200;
const screen = { left: 0, top: 0, width: 1600, height: 1000 };

test('at Fit there is nothing to add: the drawn picture already has every pixel the screen shows', () => {
  const box = { left: 50, top: 0, width: 1500, height: 1000 };
  assert.equal(detailPlan({ box, visible: screen, devicePixelRatio: 1.25, renderedLongEdge: rendered, full }), null);
});

test('at 100% the part on screen is drawn from the photo’s own pixels, exactly where it lies', () => {
  // The picture's box is the whole photo at 1:1 device pixels (DPR 1.25), scrolled so its middle is on screen.
  const dpr = 1.25;
  const box = { left: -3000, top: -1700, width: full.width / dpr, height: full.height / dpr };
  const plan = detailPlan({ box, visible: screen, devicePixelRatio: dpr, renderedLongEdge: rendered, full })!;
  assert.ok(plan, 'detail is drawn');
  assert.equal(plan.scale, 1, '1:1: the photo’s own pixels, not a smaller picture enlarged');
  // The region covers what is visible, with a little room round it, and is placed over exactly that part of the box.
  const visX0 = (0 - box.left) / box.width, visX1 = (1600 - box.left) / box.width;
  assert.ok(plan.view.x <= visX0 && plan.view.x + plan.view.w >= visX1);
  assert.ok(Math.abs(plan.place.left - plan.view.x * 100) < 1e-9 && Math.abs(plan.place.width - plan.view.w * 100) < 1e-9);
  assert.ok(plan.region.width * plan.region.height * plan.scale ** 2 <= DETAIL_MAX_PIXELS);
});

test('zoomed further than the photo has pixels, it never makes more than the photo has', () => {
  const box = { left: -20000, top: -12000, width: full.width * 4, height: full.height * 4 }; // 400%
  const plan = detailPlan({ box, visible: screen, devicePixelRatio: 1, renderedLongEdge: rendered, full })!;
  assert.equal(plan.scale, 1);
});

test('a very large screen is bounded in pixels and edge, so memory and time stay bounded', () => {
  const box = { left: 0, top: 0, width: full.width * 0.9, height: full.height * 0.9 };
  const plan = detailPlan({ box, visible: { left: 0, top: 0, width: 7000, height: 5000 }, devicePixelRatio: 1, renderedLongEdge: rendered, full })!;
  assert.ok(plan.region.width * plan.region.height * plan.scale ** 2 <= DETAIL_MAX_PIXELS + 1);
  assert.ok(Math.max(plan.region.width, plan.region.height) * plan.scale <= DETAIL_MAX_EDGE + 1);
});

test('no detail from a picture no larger than the one drawn (a screen-size develop): the view never claims detail it lacks', () => {
  const box = { left: -3000, top: -1700, width: 6600, height: 4400 };
  assert.equal(detailPlan({ box, visible: screen, devicePixelRatio: 1.25, renderedLongEdge: rendered, full: { width: 2560, height: 1707 } }), null);
});

test('a picture shown contained in a wider box is placed over the picture, not the box', () => {
  const box = { left: -2000, top: -1000, width: 12000, height: 4000 }; // wider than 3:2
  const plan = detailPlan({ box, visible: screen, devicePixelRatio: 1, renderedLongEdge: rendered, full, fit: 'contain' })!;
  const pictureW = full.width * (4000 / full.height);
  const pictureLeft = (12000 - pictureW) / 2;
  assert.ok(Math.abs(plan.place.left - ((pictureLeft + plan.view.x * pictureW) / 12000) * 100) < 1e-9);
});

/** A textured test scene (no photo): smooth light falloff plus fine noise-like detail, sampled at (u, v) in pixels. */
function scene(width: number, height: number, sample: (x: number, y: number) => [number, number] = (x, y) => [x, y], offset = 0) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [u, v] = sample(x, y);
      const detail = 40 * Math.sin(u * 0.9 + Math.cos(v * 0.37) * 3) * Math.cos(v * 0.71 + Math.sin(u * 0.23) * 2);
      const base = 110 + 50 * Math.sin(u / 97) * Math.cos(v / 83);
      const i = (y * width + x) * 4;
      rgba[i] = base + detail + offset; rgba[i + 1] = base * 0.9 + detail + offset; rgba[i + 2] = base * 0.8 + detail * 0.8 + offset; rgba[i + 3] = 255;
    }
  }
  return { width, height, rgba };
}

test('pictureAgreement: the same picture agrees, a small rounding difference too', () => {
  const a = scene(384, 256), same = pictureAgreement(a, scene(384, 256));
  assert.equal(same.agrees, true); assert.equal(same.tone, 0); assert.equal(same.shift, 0); assert.equal(same.places, 9);
  const nudged = pictureAgreement(a, scene(384, 256, undefined, 2));
  assert.equal(nudged.agrees, true, `two levels lighter still agrees (tone ${nudged.tone})`);
});

test('pictureAgreement: a different tone is refused (the 8-bit maths over a 16-bit picture with recovered highlights)', () => {
  const a = scene(384, 256);
  const lighter = pictureAgreement(a, scene(384, 256, undefined, AGREEMENT_TONE_LEVELS + 4));
  assert.equal(lighter.agrees, false); assert.ok(lighter.tone > AGREEMENT_TONE_LEVELS);
  assert.equal(lighter.shift, 0, 'and the tone does not move the match');
  // Only the brightest part differs (clipped in one, recovered in the other): one block is enough to refuse it.
  const clipped = scene(384, 256);
  for (let y = 0; y < 40; y += 1) for (let x = 0; x < 40; x += 1) for (let c = 0; c < 3; c += 1) clipped.rgba[(y * 384 + x) * 4 + c] = 255;
  assert.equal(pictureAgreement(a, clipped).agrees, false);
});

test('pictureAgreement: a shifted or differently lens-corrected picture is refused; a sub-pixel one is not', () => {
  const a = scene(384, 256);
  const moved = pictureAgreement(a, scene(384, 256, (x, y) => [x + 3, y]));
  assert.equal(moved.agrees, false); assert.equal(moved.shift, 3);
  // Barrel distortion left in one picture (no lens correction): about 3 px at the corners, none at the centre.
  const cx = 192, cy = 128, r2max = cx * cx + cy * cy;
  const barrel = pictureAgreement(a, scene(384, 256, (x, y) => {
    const k = 1 + 0.02 * (((x - cx) ** 2 + (y - cy) ** 2) / r2max);
    return [cx + (x - cx) * k, cy + (y - cy) * k];
  }));
  assert.equal(barrel.agrees, false, `uncorrected distortion is refused (shift ${barrel.shift})`);
  const slight = pictureAgreement(a, scene(384, 256, (x, y) => [x + 0.4, y]));
  assert.equal(slight.agrees, true, 'a sub-pixel difference (resampling) is not a misregistration');
});

test('pictureAgreement: pictures of different sizes never agree; a flat picture has no places to compare', () => {
  assert.equal(pictureAgreement(scene(384, 256), scene(380, 256)).agrees, false);
  const flat = { width: 96, height: 64, rgba: new Uint8ClampedArray(96 * 64 * 4).fill(128) };
  const result = pictureAgreement(flat, { ...flat, rgba: flat.rgba.slice() });
  assert.equal(result.places, 0); assert.equal(result.agrees, true);
});

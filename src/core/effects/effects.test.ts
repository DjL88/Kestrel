import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type EffectImage, type EffectMask, LUMA_WEIGHTS, MAX16, hash2, lineBlur, pushPullFill } from './common';
import { colourKeep, hueChroma } from './colourPop';
import { motionBehind } from './motionBehind';
import { burstTrail, compositeBurst, estimateTranslation, trailOpacity, MOTION_TRAIL_DEFAULTS } from './motionTrail';
import { EFFECT_IDS, EFFECT_REASONS, EFFECTS, applyEffect, applyEffectInStrips, applyEffectPreview, effectRecipe, normaliseParams } from './effects';

// ---- synthetic pictures ------------------------------------------------------------------------------------

function image(w: number, h: number, fn: (x: number, y: number) => [number, number, number]): EffectImage {
  const data = new Uint16Array(w * h * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const [r, g, b] = fn(x, y);
    const i = (y * w + x) * 3;
    data[i] = Math.round(r * MAX16); data[i + 1] = Math.round(g * MAX16); data[i + 2] = Math.round(b * MAX16);
  }
  return { width: w, height: h, data };
}

/** Soft disc mask: 1 inside radius r, falling to 0 over `soft` pixels. */
function disc(w: number, h: number, cx: number, cy: number, r: number, soft = 1.5, confidence: EffectMask['confidence'] = 'high'): EffectMask {
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    data[y * w + x] = Math.max(0, Math.min(1, (r + soft - d) / soft));
  }
  return { width: w, height: h, data, confidence };
}

const px = (img: EffectImage, x: number, y: number) => { const i = (y * img.width + x) * 3; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const lum = (p: number[]) => (LUMA_WEIGHTS[0] * p[0] + LUMA_WEIGHTS[1] * p[1] + LUMA_WEIGHTS[2] * p[2]) / MAX16;
const ok = (r: ReturnType<typeof applyEffect>) => { assert.ok(r.ok, r.ok ? '' : r.reason); return (r as { image: EffectImage }).image; };
function maxDiff(a: EffectImage, b: EffectImage): number { let m = 0; for (let i = 0; i < a.data.length; i += 1) m = Math.max(m, Math.abs(a.data[i] - b.data[i])); return m; }
/** Local sharpness: mean absolute horizontal + vertical difference of brightness in a box. */
function sharpness(img: EffectImage, x0: number, y0: number, x1: number, y1: number): number {
  let s = 0, n = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    s += Math.abs(lum(px(img, x + 1, y)) - lum(px(img, x, y))) + Math.abs(lum(px(img, x, y + 1)) - lum(px(img, x, y))); n += 1;
  }
  return s / n;
}
/** Fine checker texture with a little noise: a picture whose sharpness is easy to measure. */
const texture = (x: number, y: number): [number, number, number] => {
  const v = 0.35 + 0.25 * (((x >> 1) + (y >> 1)) & 1) + 0.05 * (hash2(x, y, 7) - 0.5);
  return [v * 0.9, v, v * 1.05];
};

// ---- colour pop --------------------------------------------------------------------------------------------

test('colour pop by picked colour keeps the red patch and leaves a grey/blue background neutral', () => {
  const w = 96, h = 64;
  const img = image(w, h, (x, y) => {
    if (x >= 30 && x < 60 && y >= 20 && y < 44) return [0.78, 0.1, 0.08]; // red phone box
    return x < 48 ? [0.5, 0.5, 0.5] : [0.2, 0.35, 0.75]; // grey street, blue sky
  });
  const out = ok(applyEffect('colourPop', img, null, { mode: 'colour', pick: { x: 45 / w, y: 30 / h } }));
  const red = hueChroma(...(px(img, 45, 30) as [number, number, number]));
  const kept = hueChroma(...(px(out, 45, 30) as [number, number, number]));
  assert.ok(Math.abs(kept.hue - red.hue) < 0.01, 'hue kept');
  assert.ok(kept.chroma > 0.95 * red.chroma, 'saturation kept');
  for (const [x, y] of [[5, 5], [10, 60], [80, 5], [90, 60]]) {
    const p = px(out, x, y);
    const chroma = Math.max(...p) - Math.min(...p);
    assert.ok(chroma < MAX16 / 255, `background at ${x},${y} neutral (chroma ${chroma})`);
  }
});

test('colour pop by picked colour does not keep brick or skin beside a red phone box, but keeps its shaded side', () => {
  const box: [number, number, number] = [0.78, 0.1, 0.08];
  const shadedBox: [number, number, number] = [0.39, 0.05, 0.04]; // same paint at half the light
  const brick: [number, number, number] = [0.6, 0.25, 0.18];
  const darkBrick: [number, number, number] = [0.42, 0.18, 0.13];
  const skin: [number, number, number] = [0.85, 0.6, 0.48];
  const enc = (c: [number, number, number]) => c.map((v) => Math.round(v * MAX16)) as [number, number, number];
  const target = hueChroma(...enc(box));
  for (const softEdge of [0, 30]) {
    assert.ok(colourKeep(...enc(box), target, softEdge) > 0.99, `box kept at softEdge ${softEdge}`);
    assert.ok(colourKeep(...enc(shadedBox), target, softEdge) > 0.95, `shaded box kept at softEdge ${softEdge}`);
    for (const [name, c] of [['brick', brick], ['dark brick', darkBrick], ['skin', skin]] as const) {
      const k = colourKeep(...enc(c), target, softEdge);
      assert.ok(k < 0.05, `${name} not kept at softEdge ${softEdge} (keep ${k.toFixed(2)})`);
    }
  }
  // End to end: half box, half brick, tap on the box.
  const w = 40, h = 10;
  const img = image(w, h, (x) => (x < 20 ? box : brick));
  const out = ok(applyEffect('colourPop', img, null, { mode: 'colour', pick: { x: 0.25, y: 0.5 } }));
  assert.deepEqual(px(out, 10, 5), px(img, 10, 5), 'box unchanged');
  const b = px(out, 30, 5);
  assert.ok(Math.max(...b) - Math.min(...b) <= 1, `brick turned black and white (${b.join(',')})`);
});

test('colour pop refuses a grey pick and, in subject mode, a missing or low-confidence mask', () => {
  const img = image(32, 32, () => [0.5, 0.5, 0.5]);
  assert.deepEqual(applyEffect('colourPop', img, null, { mode: 'colour', pick: { x: 0.5, y: 0.5 } }), { ok: false, reason: EFFECT_REASONS.pickIsGrey });
  assert.deepEqual(applyEffect('colourPop', img, null, {}), { ok: false, reason: EFFECT_REASONS.maskMissing });
  assert.deepEqual(applyEffect('colourPop', img, disc(32, 32, 16, 16, 8, 1.5, 'low'), {}), { ok: false, reason: EFFECT_REASONS.maskLowConfidence });
  assert.deepEqual(applyEffect('motionBehind', img, disc(32, 32, 16, 16, 0.01, 0.01), {}), { ok: false, reason: EFFECT_REASONS.maskEmpty });
});

test('colour pop by subject keeps the masked subject in colour', () => {
  const w = 64, h = 64;
  const img = image(w, h, (x, y) => (Math.hypot(x - 32, y - 32) < 12 ? [0.1, 0.7, 0.2] : [0.6, 0.4, 0.2]));
  const out = ok(applyEffect('colourPop', img, disc(w, h, 32, 32, 12), {}));
  assert.deepEqual(px(out, 32, 32), px(img, 32, 32));
  const bg = px(out, 2, 2);
  assert.equal(bg[0], bg[1]); assert.equal(bg[1], bg[2]);
});

// ---- motion behind -----------------------------------------------------------------------------------------

test('motion behind leaves subject pixels unchanged and leaves no halo ring at the edge', () => {
  const w = 200, h = 140, cx = 100, cy = 70, r = 28;
  const background = (x: number, y: number): [number, number, number] => {
    const v = 0.4 + 0.1 * (x / w) + 0.04 * (hash2(x, y, 3) - 0.5);
    return [v, v * 0.98, v * 1.02];
  };
  const img = image(w, h, (x, y) => (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < r + 0.75 ? [0.97, 0.95, 0.9] : background(x, y)));
  const plain = image(w, h, background);
  const mask = disc(w, h, cx, cy, r);
  const params = { angle: 0, length: 12, softEdge: 20 };
  const out = ok(applyEffect('motionBehind', img, mask, params));
  // Subject pixels (solid mask) untouched.
  for (let i = 0; i < mask.data.length; i += 1) if (mask.data[i] >= 1) for (let c = 0; c < 3; c += 1) assert.equal(out.data[i * 3 + c], img.data[i * 3 + c]);
  // Ring just outside the subject versus the same blur of a background with no subject at all.
  const ref = ok(applyEffect('motionBehind', plain, mask, params));
  const ring = (target: EffectImage) => {
    let s = 0, n = 0;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > r + 3 && d < r + 14) { s += lum(px(target, x, y)); n += 1; }
    }
    return s / n;
  };
  const halo = Math.abs(ring(out) - ring(ref)) / ring(ref);
  assert.ok(halo < 0.02, `halo ${halo}`);
  // The test can see a halo: blurring the original instead of the plate gives a clear bright ring.
  const naive = new Float32Array(w * h);
  for (let i = 0; i < naive.length; i += 1) naive[i] = img.data[i * 3 + 1];
  const smeared = lineBlur(naive, w, h, 1, 0, (12 / 100) * w);
  const naiveRing = (() => { let s = 0, n = 0; for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy); if (d > r + 3 && d < r + 14 && Math.abs(y + 0.5 - cy) < r) { s += smeared[y * w + x] / MAX16; n += 1; } } return s / n; })();
  assert.ok(naiveRing > ring(ref) * 1.05, 'naive blur would halo');
  // And the background really is blurred.
  const tex = image(w, h, texture);
  const blurred = ok(applyEffect('motionBehind', tex, mask, params));
  assert.ok(sharpness(blurred, 5, 5, 40, 40) < 0.5 * sharpness(tex, 5, 5, 40, 40));
});

test('motionBehind direct call matches the registry', () => {
  const img = image(40, 30, texture);
  const mask = disc(40, 30, 20, 15, 6);
  assert.equal(maxDiff(motionBehind(img, mask, EFFECTS.motionBehind.defaults), ok(applyEffect('motionBehind', img, mask))), 0);
});

test('push-pull fill keeps known pixels exactly and fills a hole with the surrounding colour', () => {
  const w = 33, h = 17;
  const plane = new Float32Array(w * h).fill(1000);
  const known = new Float32Array(w * h).fill(1);
  for (let y = 5; y < 12; y += 1) for (let x = 10; x < 20; x += 1) { plane[y * w + x] = 60000; known[y * w + x] = 0; }
  const [filled] = pushPullFill([plane], known, w, h);
  for (let i = 0; i < filled.length; i += 1) assert.ok(Math.abs(filled[i] - 1000) < 1e-3, `pixel ${i} ${filled[i]}`);
});

// ---- motion trail ------------------------------------------------------------------------------------------

test('trail copies fade monotonically with distance', () => {
  for (let k = 1; k < MOTION_TRAIL_DEFAULTS.copies; k += 1) assert.ok(trailOpacity(k + 1, MOTION_TRAIL_DEFAULTS) < trailOpacity(k, MOTION_TRAIL_DEFAULTS));
  const w = 240, h = 60, r = 6;
  const img = image(w, h, (x, y) => (Math.hypot(x + 0.5 - 200, y + 0.5 - 30) < r + 0.75 ? [1, 1, 1] : [0, 0, 0]));
  const mask = disc(w, h, 200, 30, r);
  const params = { angle: 0, length: (80 / w) * 100, strength: 80, copies: 4 }; // a copy every 20 px
  const out = ok(applyEffect('motionTrail', img, mask, params));
  const centres = [1, 2, 3, 4].map((k) => lum(px(out, 200 - 20 * k, 30)));
  for (let k = 1; k < centres.length; k += 1) assert.ok(centres[k] < centres[k - 1], `copy ${k + 1} fainter: ${centres}`);
  assert.ok(centres[0] > 0.5 && centres[3] > 0.02);
  assert.deepEqual(px(out, 200, 30), px(img, 200, 30)); // the real subject on top
  assert.deepEqual(px(out, 230, 30), [0, 0, 0]); // nothing ahead of it
});

/** A procedural background that can be shifted or rotated exactly. */
const scene = (x: number, y: number) => 0.45 + 0.2 * Math.sin(x * 0.21 + Math.cos(y * 0.13) * 2) * Math.cos(y * 0.17 - x * 0.05) + 0.1 * Math.sin(x * 0.043 + y * 0.061);
function burstFrame(w: number, h: number, dx: number, dy: number, sx: number, sy: number, rot = 0): { img: EffectImage; mask: EffectMask } {
  const c = Math.cos(rot), s = Math.sin(rot);
  const img = image(w, h, (x, y) => {
    if (Math.hypot(x + 0.5 - sx, y + 0.5 - sy) < 8.75) return [0.95, 0.2, 0.1];
    const u = x - dx - w / 2, v = y - dy - h / 2;
    const val = scene(c * u - s * v + w / 2, s * u + c * v + h / 2);
    return [val, val, val];
  });
  return { img, mask: disc(w, h, sx, sy, 8) };
}

test('burst alignment recovers a translation and the composite places each subject on the base background', () => {
  const w = 256, h = 160;
  // Camera drifts: frame i's background is shifted by (3i, -2i) pixels; subject moves left to right.
  const frames = [0, 1, 2].map((i) => burstFrame(w, h, 3 * i, -2 * i, 60 + 60 * i + 3 * i, 80 - 2 * i));
  const est = estimateTranslation(frames[0].img, frames[2].img, { baseMask: frames[0].mask, frameMask: frames[2].mask });
  assert.ok(est.steady, `steady (residual ${est.residual})`);
  assert.ok(Math.abs(est.dx - 6) < 0.6 && Math.abs(est.dy + 4) < 0.6, `shift ${est.dx},${est.dy}`);
  const result = burstTrail(frames.map((f) => f.img), frames.map((f) => f.mask), 0, { strength: 100, fade: 0 });
  assert.ok(result.ok);
  const out = (result as { image: EffectImage }).image;
  for (const x of [60, 120, 180]) assert.ok(lum(px(out, x, 80)) < 0.5 && px(out, x, 80)[0] > 0.85 * MAX16, `subject at ${x}`);
  // Background away from the subjects is the base frame's own.
  assert.deepEqual(px(out, 20, 20), px(frames[0].img, 20, 20));
});

test('burst refuses when the background is not steady (rotation) instead of compositing', () => {
  const w = 256, h = 160;
  const a = burstFrame(w, h, 0, 0, 60, 80), b = burstFrame(w, h, 0, 0, 160, 80, 0.06);
  const est = estimateTranslation(a.img, b.img, { baseMask: a.mask, frameMask: b.mask });
  assert.equal(est.steady, false);
  const result = burstTrail([a.img, b.img], [a.mask, b.mask], 0);
  assert.deepEqual({ ok: result.ok, reason: (result as { reason?: string }).reason }, { ok: false, reason: 'effects.burst.backgroundNotSteady' });
  // A different scene altogether.
  const other = image(w, h, (x, y) => { const v = hash2(x, y, 11); return [v, v, v]; });
  assert.equal(estimateTranslation(a.img, other, { baseMask: a.mask }).steady, false);
});

test('compositeBurst with zero shifts and an empty extra mask returns the base', () => {
  const a = burstFrame(64, 48, 0, 0, 20, 20);
  const empty: EffectMask = { width: 64, height: 48, data: new Float32Array(64 * 48), confidence: 'high' };
  const out = compositeBurst([a.img, a.img], [a.mask, empty], [{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }], 0);
  assert.equal(maxDiff(out, a.img), 0);
});

// ---- zoom burst --------------------------------------------------------------------------------------------

test('zoom burst keeps the centre sharp and blurs the outside', () => {
  const w = 200, h = 150;
  const img = image(w, h, texture);
  const mask = disc(w, h, 100, 75, 15);
  const out = ok(applyEffect('zoomBurst', img, mask, { amount: 60 }));
  assert.ok(Math.abs(sharpness(out, 92, 67, 108, 83) - sharpness(img, 92, 67, 108, 83)) < 1e-9, 'centre unchanged');
  assert.ok(sharpness(out, 2, 2, 30, 30) < 0.5 * sharpness(img, 2, 2, 30, 30), 'corner blurred');
});

// ---- miniature ---------------------------------------------------------------------------------------------

test('miniature keeps the band sharp and blurs the top and bottom', () => {
  const w = 240, h = 160;
  const img = image(w, h, texture);
  const out = ok(applyEffect('miniature', img, null, { centre: { x: 0.5, y: 0.5 }, bandSize: 20, blur: 70 }));
  const band = sharpness(out, 20, 76, 220, 84), top = sharpness(out, 20, 2, 220, 12), bottom = sharpness(out, 20, 148, 220, 158);
  const original = sharpness(img, 20, 76, 220, 84);
  assert.ok(band > 0.8 * original, `band ${band} vs ${original}`);
  assert.ok(top < 0.35 * band && bottom < 0.35 * band, `edges ${top}, ${bottom} vs band ${band}`);
});

// ---- classic looks -----------------------------------------------------------------------------------------

test('film grain is reproducible with the same seed and differs with another', () => {
  const img = image(80, 60, () => [0.5, 0.45, 0.4]);
  const a = ok(applyEffect('film', img, null, { seed: 42 }));
  const b = ok(applyEffect('film', img, null, { seed: 42 }));
  const c = ok(applyEffect('film', img, null, { seed: 43 }));
  assert.equal(maxDiff(a, b), 0);
  assert.ok(maxDiff(a, c) > 100);
  // Monochromatic: the grain moves R, G and B together.
  const d0 = px(a, 10, 10).map((v, i) => v - px(a, 11, 10)[i]);
  assert.ok(Math.abs(d0[0] - d0[1]) <= 2 && Math.abs(d0[1] - d0[2]) <= 2, `mono grain ${d0}`);
});

test('classic B&W gives exactly neutral greys; presets differ on colour', () => {
  const img = image(20, 10, (x) => (x < 10 ? [0.8, 0.2, 0.2] : [0.2, 0.3, 0.8]));
  const neutral = ok(applyEffect('classicBw', img, null, { preset: 'neutral', contrast: 0 }));
  const red = ok(applyEffect('classicBw', img, null, { preset: 'red', contrast: 0 }));
  for (const p of [px(neutral, 2, 2), px(red, 15, 2)]) { assert.equal(p[0], p[1]); assert.equal(p[1], p[2]); }
  assert.ok(px(red, 2, 2)[0] > px(neutral, 2, 2)[0], 'red filter lightens red');
  assert.ok(px(red, 15, 2)[0] < px(neutral, 15, 2)[0], 'red filter darkens blue');
});

test('vignette darkens corners, not the centre, and follows the aspect', () => {
  const img = image(160, 80, () => [0.6, 0.6, 0.6]);
  const out = ok(applyEffect('vignette', img, null, {}));
  assert.deepEqual(px(out, 80, 40), px(img, 80, 40));
  assert.ok(px(out, 0, 0)[0] < 0.8 * px(img, 0, 0)[0]);
  // Mid-left edge and mid-top edge are at the same elliptical radius: same darkening.
  assert.ok(Math.abs(px(out, 0, 40)[0] - px(out, 80, 0)[0]) < 0.02 * MAX16);
});

test('soft glow brightens around highlights only', () => {
  const img = image(100, 100, (x, y) => (Math.hypot(x - 50, y - 50) < 6 ? [1, 1, 1] : [0.2, 0.2, 0.2]));
  const out = ok(applyEffect('softGlow', img, null, { amount: 80, radius: 3 }));
  assert.ok(px(out, 60, 50)[0] > px(img, 60, 50)[0] + 300, 'glow near the highlight');
  assert.ok(Math.abs(px(out, 2, 2)[0] - px(img, 2, 2)[0]) < 50, 'far corner unchanged');
});

// ---- strips, previews, registry ----------------------------------------------------------------------------

test('strip rendering equals the whole frame within ±1/65535 for every strip-safe effect', () => {
  const w = 120, h = 170;
  const img = image(w, h, (x, y) => { const t = texture(x, y); return [t[0], (t[1] + 0.3 * (x / w)) / 1.3, t[2] * (y / h)]; });
  const mask = disc(w, h, 60, 90, 20);
  const cases: Array<[typeof EFFECT_IDS[number], object]> = [
    ['colourPop', {}], ['colourPop', { mode: 'colour', pick: { x: 0.9, y: 0.9 } }], ['motionTrail', { angle: 70 }],
    ['miniature', { angle: 20 }], ['classicBw', {}], ['film', {}], ['softGlow', {}], ['vignette', {}],
  ];
  for (const [id, params] of cases) {
    const whole = ok(applyEffect(id, img, mask, params));
    const strips = ok(applyEffectInStrips(id, img, mask, params, 23));
    const diff = maxDiff(whole, strips);
    assert.ok(diff <= 1, `${id} ${JSON.stringify(params)} differs by ${diff}`);
    assert.notEqual(EFFECTS[id].halo(normaliseParams(id, params) as never, { x: 0, y: 0, fullWidth: w, fullHeight: h }), null);
  }
  for (const id of ['motionBehind', 'zoomBurst'] as const) assert.equal(EFFECTS[id].halo(EFFECTS[id].defaults as never, { x: 0, y: 0, fullWidth: w, fullHeight: h }), null);
});

test('registry: defaults work in one tap, at most two sliders, keys only, recipes normalise', () => {
  const img = image(64, 48, texture);
  const mask = disc(64, 48, 32, 24, 10);
  for (const id of EFFECT_IDS) {
    const def = EFFECTS[id];
    assert.ok(def.sliders.length <= 2, id);
    assert.match(def.nameKey, /^effects\.\w+\.name$/);
    assert.equal(def.labelKey, 'effects.label.creativeEdit');
    const r = applyEffect(id, img, mask);
    assert.ok(r.ok, `${id}: ${r.ok ? '' : r.reason}`);
    const recipe = effectRecipe(id, JSON.parse(JSON.stringify(def.defaults)));
    assert.deepEqual(JSON.parse(JSON.stringify(recipe)), recipe, 'serialisable');
    assert.equal(maxDiff(ok(applyEffect(id, img, mask, recipe.params)), (r as { image: EffectImage }).image), 0, `${id} deterministic`);
    const preview = applyEffectPreview(id, image(300, 200, texture), disc(300, 200, 150, 100, 40), undefined, 100);
    assert.ok(preview.ok && preview.image.width === 100 && preview.image.height === 66, `${id} preview`);
  }
  // Malformed stored params fall back to defaults and clamp.
  const p = normaliseParams('motionBehind', { length: 999, angle: 'x', softEdge: NaN, evil: 1 });
  assert.deepEqual(p, { angle: 0, length: 15, softEdge: 20 });
  assert.deepEqual(applyEffect('nope' as never, img, null), { ok: false, reason: 'effects.unknown' });
  assert.deepEqual(applyEffect('zoomBurst', img, null), { ok: false, reason: EFFECT_REASONS.maskMissing });
});

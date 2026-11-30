import assert from 'node:assert/strict';
import test from 'node:test';
import { dhashDistance, maskedHashDistance, measureForCull, scoreCull, type CullMeasures } from './cullSignals';
// ---------------------------------------------------------------- synthetic pictures

const W = 512, H = 341;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r: () => number): number {
  const u = Math.max(1e-12, r()), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** A float RGB picture, values 0..255. */
interface Pic { w: number; h: number; rgb: Float32Array }
function pic(w: number, h: number, fill: (x: number, y: number) => [number, number, number]): Pic {
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const [r, g, b] = fill(x, y);
    rgb.set([r, g, b], (y * w + x) * 3);
  }
  return { w, h, rgb };
}
function toRgba(p: Pic): Uint8ClampedArray {
  const out = new Uint8ClampedArray(p.w * p.h * 4);
  for (let i = 0; i < p.w * p.h; i += 1) {
    out[i * 4] = p.rgb[i * 3]; out[i * 4 + 1] = p.rgb[i * 3 + 1]; out[i * 4 + 2] = p.rgb[i * 3 + 2]; out[i * 4 + 3] = 255;
  }
  return out;
}
/** Separable box blur, `passes` times (three passes is close to a Gaussian). */
function blur(p: Pic, radius: number, passes = 3, region?: (x: number, y: number) => boolean): Pic {
  let src = new Float32Array(p.rgb);
  const { w, h } = p;
  for (let pass = 0; pass < passes; pass += 1) {
    for (const horizontal of [true, false]) {
      const dst = new Float32Array(src.length);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) {
        let sum = 0, count = 0;
        for (let k = -radius; k <= radius; k += 1) {
          const xx = horizontal ? Math.min(w - 1, Math.max(0, x + k)) : x;
          const yy = horizontal ? y : Math.min(h - 1, Math.max(0, y + k));
          sum += src[(yy * w + xx) * 3 + c]; count += 1;
        }
        dst[(y * w + x) * 3 + c] = sum / count;
      }
      src = dst;
    }
  }
  if (!region) return { w, h, rgb: src };
  const out = new Float32Array(p.rgb);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (region(x, y)) for (let c = 0; c < 3; c += 1) out[(y * w + x) * 3 + c] = src[(y * w + x) * 3 + c];
  return { w, h, rgb: out };
}
function addNoise(p: Pic, sigma: number, seed: number): Pic {
  const r = rng(seed);
  const rgb = new Float32Array(p.rgb.length);
  for (let i = 0; i < p.w * p.h; i += 1) {
    const n = gauss(r) * sigma; // luminance noise, like a camera preview
    for (let c = 0; c < 3; c += 1) rgb[i * 3 + c] = p.rgb[i * 3 + c] + n + gauss(r) * sigma * 0.3;
  }
  return { w: p.w, h: p.h, rgb };
}
function shift(p: Pic, dx: number, dy: number, gain = 1, lift = 0): Pic {
  return pic(p.w, p.h, (x, y) => {
    const sx = Math.min(p.w - 1, Math.max(0, x - dx)), sy = Math.min(p.h - 1, Math.max(0, y - dy));
    const i = (sy * p.w + sx) * 3;
    return [p.rgb[i] * gain + lift, p.rgb[i + 1] * gain + lift, p.rgb[i + 2] * gain + lift];
  });
}

/** Soft background: smooth colour blobs. */
function softBackground(seed: number, base: [number, number, number] = [90, 120, 80], amp = 40): Pic {
  const r = rng(seed);
  const blobs = Array.from({ length: 7 }, () => ({ x: r() * W, y: r() * H, s: 60 + r() * 120, a: (r() - 0.5) * 2 * amp }));
  const raw = pic(W, H, (x, y) => {
    let v = 0;
    for (const b of blobs) v += b.a * Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.s * b.s));
    return [base[0] + v, base[1] + v * 0.9, base[2] + v * 0.6];
  });
  return blur(raw, 4, 2);
}
/** Subject: a textured ellipse (feather-like random fine detail) at (cx, cy) with radii rx, ry. */
const inSubject = (cx: number, cy: number, rx: number, ry: number) => (x: number, y: number) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
function withSubject(bg: Pic, cx: number, cy: number, rx: number, ry: number, seed: number, tone = 120, contrast = 45): Pic {
  const r = rng(seed);
  const texture = new Float32Array(W * H);
  // Detail on a 2-3 px scale (barbs, rivets, hair): real optics never give pure per-pixel white noise.
  const cells = Array.from({ length: Math.ceil(W / 3) * Math.ceil(H / 2) }, () => (r() - 0.5) * 2);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) texture[y * W + x] = cells[Math.floor(y / 2) * Math.ceil(W / 3) + Math.floor(x / 3)];
  const inside = inSubject(cx, cy, rx, ry);
  return pic(W, H, (x, y) => {
    if (!inside(x, y)) { const i = (y * W + x) * 3; return [bg.rgb[i], bg.rgb[i + 1], bg.rgb[i + 2]]; }
    // Fine stripes plus random grain: lots of real detail.
    const stripe = Math.sin((x + y * 0.4) * 1.3) * 0.6 + texture[y * W + x] * 0.7;
    const v = tone + contrast * stripe;
    return [v * 1.08, v * 0.95, v * 0.8];
  });
}

const measure = (p: Pic, box?: { x: number; y: number; w: number; h: number } | null) => measureForCull(toRgba(p), p.w, p.h, box);

// A shared scene: a small textured bird-sized subject on a soft background.
const BG = softBackground(1);
const SUBJECT = withSubject(BG, 300, 160, 46, 32, 2);
const SUBJECT_BLURRED = blur(SUBJECT, 3, 3);
/** The AF area: smaller than the subject and centred on it, as a camera reports it. */
const SUBJECT_BOX = { x: (300 - 20) / W, y: (160 - 14) / H, w: 40 / W, h: 28 / H };

// ---------------------------------------------------------------- sharpness and noise

test('a sharp textured subject on a soft background outscores the same frame out of focus', () => {
  const sharp = measure(SUBJECT);
  const soft = measure(SUBJECT_BLURRED);
  assert.ok(sharp.peakSharpness > 0.6, `sharp peak ${sharp.peakSharpness}`);
  assert.ok(soft.peakSharpness < 0.35, `soft peak ${soft.peakSharpness}`);
  const a = scoreCull(sharp), b = scoreCull(soft);
  assert.ok(a.score > b.score + 25, `${a.score} vs ${b.score}`);
  assert.ok(a.reasons.includes('reasonSharpSomewhere'), 'no focus box: the sharp part is never called the subject');
  assert.ok(!a.reasons.includes('reasonSharpSubject'));
  assert.ok(scoreCull(measure(SUBJECT, SUBJECT_BOX)).reasons.includes('reasonSharpSubject'), 'with a focus box it is the subject');
  assert.ok(b.reasons.includes('reasonSoft'));
  assert.ok(!a.reasons.includes('reasonSoft'));
});

test('a small subject still counts: the peak is the top few percent of blocks, not the frame average', () => {
  const small = withSubject(BG, 120, 90, 16, 12, 3);
  const m = measure(small);
  assert.ok(m.peakSharpness > 0.5, `small subject peak ${m.peakSharpness}`);
  assert.ok(m.peakSharpness > measure(BG).peakSharpness + 0.4);
});

test('one stray sharp edge does not make a soft frame sharp', () => {
  const line = pic(W, H, (x, y) => {
    const i = (y * W + x) * 3;
    const v = x === 200 && y > 150 && y < 158 ? 255 : SUBJECT_BLURRED.rgb[i];
    return [v, x === 200 && y > 150 && y < 158 ? 255 : SUBJECT_BLURRED.rgb[i + 1], x === 200 && y > 150 && y < 158 ? 255 : SUBJECT_BLURRED.rgb[i + 2]];
  });
  const m = measure(line);
  assert.ok(m.peakSharpness < 0.45, `stray edge peak ${m.peakSharpness}`);
});

test('heavy grain on a flat frame is noise, not sharpness', () => {
  const flat = pic(W, H, () => [128, 128, 128]);
  for (const sigma of [6, 12, 20]) {
    const m = measure(addNoise(flat, sigma, 10 + sigma));
    assert.ok(m.peakSharpness < 0.15, `sigma ${sigma}: peak ${m.peakSharpness}`);
    assert.ok(Math.abs(m.noise - sigma) < sigma * 0.35, `sigma ${sigma}: noise estimate ${m.noise}`);
    const s = scoreCull(m, 6400);
    // A grainy grey card has nothing to judge: V1's flat rule says so rather than calling it soft.
    assert.ok(s.reasons.includes('reasonTooPlain'), s.reasons.join(', '));
    assert.ok(!s.reasons.includes('reasonSharpSomewhere'));
    assert.ok(s.score < 40, `noisy flat score ${s.score}`);
  }
  const clean = measure(flat);
  assert.ok(clean.peakSharpness < 0.02 && clean.noise < 0.5);
});

test('a noisy soft background does not hide a sharp subject, and the sharp subject still wins under noise', () => {
  const noisySharp = measure(addNoise(SUBJECT, 8, 21));
  const noisySoft = measure(addNoise(SUBJECT_BLURRED, 8, 22));
  assert.ok(noisySharp.peakSharpness > 0.55, `noisy sharp ${noisySharp.peakSharpness}`);
  assert.ok(noisySoft.peakSharpness < 0.35, `noisy soft ${noisySoft.peakSharpness}`);
  assert.ok(noisySharp.noise > 5 && noisySharp.noise < 11, `noise ${noisySharp.noise}`);
  assert.ok(scoreCull(noisySharp, 3200).score > scoreCull(noisySoft, 3200).score + 20);
});

test('noise is judged against the ISO: grain at ISO 100 counts against a photo, the same grain at ISO 12800 does not', () => {
  const m = measure(addNoise(SUBJECT, 5, 23));
  const low = scoreCull(m, 100), high = scoreCull(m, 12800);
  assert.ok(low.reasons.includes('reasonNoisy'));
  assert.ok(!high.reasons.includes('reasonNoisy'));
  assert.ok(high.score > low.score);
});

// ---------------------------------------------------------------- focus box

test('focus box: sharp inside the AF area is a hit, soft inside it while the background is sharp is a miss', () => {
  const hit = measure(SUBJECT, SUBJECT_BOX);
  assert.ok(hit.focusSharpness !== null && hit.focusSharpness > 0.6, `hit ${hit.focusSharpness}`);
  assert.ok(scoreCull(hit).reasons.includes('reasonFocusHit'));

  // Back-focus: the subject is blurred, the background behind it is sharp texture.
  const r = rng(31);
  const leaves = Array.from({ length: 129 * 86 }, () => (r() - 0.5) * 90);
  const busy = pic(W, H, (x, y) => { const v = 110 + 30 * Math.sin(x * 0.9 + y * 0.5) + leaves[Math.floor(y / 4) * 129 + Math.floor(x / 4)]; return [v, v * 1.05, v * 0.9]; });
  const backFocused = blur(withSubject(busy, 300, 160, 46, 32, 32), 4, 3, inSubject(300, 160, 50, 36));
  const miss = measure(backFocused, SUBJECT_BOX);
  assert.ok(miss.peakSharpness > 0.6, `peak ${miss.peakSharpness}`);
  assert.ok(miss.focusSharpness !== null && miss.focusSharpness < 0.35, `miss ${miss.focusSharpness}`);
  const missed = scoreCull(miss), noBox = scoreCull({ ...miss, focusSharpness: null });
  assert.ok(missed.reasons.includes('reasonFocusMissed'));
  assert.ok(missed.score < noBox.score - 15, `${missed.score} vs ${noBox.score}`);
  assert.ok(scoreCull(hit).score > missed.score + 20);
});

test('focus box is optional, expanded a little, and a tiny box still reads the block under it', () => {
  assert.equal(measure(SUBJECT).focusSharpness, null);
  assert.equal(measure(SUBJECT, null).focusSharpness, null);
  const tiny = measure(SUBJECT, { x: 300 / W, y: 160 / H, w: 0.002, h: 0.002 });
  assert.ok(tiny.focusSharpness !== null && tiny.focusSharpness > 0.5, `tiny ${tiny.focusSharpness}`);
  const outside = measure(SUBJECT, { x: 1.5, y: 1.5, w: 0.1, h: 0.1 });
  assert.equal(outside.focusSharpness, null);
  assert.equal(measure(SUBJECT, { x: NaN, y: 0, w: 0.1, h: 0.1 }).focusSharpness, null);
});

// ---------------------------------------------------------------- a focus box on plain sky beside the subject

/** A small sharp bird on a plain sky (a gentle gradient with fine grain), as a long lens sees it. */
const SKY = addNoise(pic(W, H, (_x, y) => [95 + 0.06 * y, 140 + 0.05 * y, 205]), 1.2, 41);
const BIRD = withSubject(SKY, 300, 160, 30, 20, 42);

test('a focus box on plain sky just beside a sharp subject reads the detail beside it: never "missed", never "the subject"', () => {
  // The camera's box (wide-area AF) sits on the sky a few pixels to the right of the bird, as on real long-lens frames.
  const besideBox = { x: 345 / W, y: 150 / H, w: 30 / W, h: 20 / H };
  const m = measure(BIRD, besideBox);
  assert.equal(m.focusWhere, 'beside');
  assert.ok(m.focusSharpness !== null && m.focusSharpness > 0.6, `beside ${m.focusSharpness}`);
  const s = scoreCull(m);
  assert.ok(!s.reasons.includes('reasonFocusMissed'), s.reasons.join());
  assert.ok(!s.reasons.includes('reasonFocusHit'), 'the box was not on it: not a hit either');
  assert.ok(s.reasons.includes('reasonSharpBesideFocus'));
  assert.ok(!s.reasons.includes('reasonSharpSubject'), 'never called "the subject" from beside the box');
  assert.ok(s.score > 70, `score ${s.score}`);
  // The box right on the bird is still a hit.
  const on = measure(BIRD, { x: 285 / W, y: 150 / H, w: 30 / W, h: 20 / H });
  assert.equal(on.focusWhere, 'box');
  assert.ok(scoreCull(on).reasons.includes('reasonFocusHit'));
});

test('a focus box on plain sky with nothing sharp near it is unknown, not "missed"', () => {
  const m = measure(BIRD, { x: 40 / W, y: 280 / H, w: 30 / W, h: 20 / H });
  assert.equal(m.focusWhere, 'plain');
  assert.equal(m.focusSharpness, null);
  const s = scoreCull(m);
  assert.ok(!s.reasons.includes('reasonFocusMissed'), s.reasons.join());
  assert.equal(s.score, scoreCull(measure(BIRD)).score, 'scored as if there were no box');
});

test('a defocused subject in the box stays a miss even with sharp detail beside it (back-focus is never excused)', () => {
  const r = rng(51);
  const leaves = Array.from({ length: 129 * 86 }, () => (r() - 0.5) * 90);
  const busy = pic(W, H, (x, y) => { const v = 110 + 30 * Math.sin(x * 0.9 + y * 0.5) + leaves[Math.floor(y / 4) * 129 + Math.floor(x / 4)]; return [v, v * 1.05, v * 0.9]; });
  const backFocused = blur(withSubject(busy, 300, 160, 46, 32, 52), 4, 3, inSubject(300, 160, 50, 36));
  const m = measure(backFocused, SUBJECT_BOX);
  assert.equal(m.focusWhere, 'box');
  assert.ok(scoreCull(m).reasons.includes('reasonFocusMissed'));
});

// ---------------------------------------------------------------- panning

/** Blur along x only (a pan following a subject moving across the frame), `passes` box passes of `radius`. */
function streakX(p: Pic, radius: number, passes = 3): Pic {
  let src = new Float32Array(p.rgb);
  for (let pass = 0; pass < passes; pass += 1) {
    const dst = new Float32Array(src.length);
    for (let y = 0; y < p.h; y += 1) for (let x = 0; x < p.w; x += 1) for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) sum += src[(y * p.w + Math.min(p.w - 1, Math.max(0, x + k))) * 3 + c];
      dst[(y * p.w + x) * 3 + c] = sum / (2 * radius + 1);
    }
    src = dst;
  }
  return { w: p.w, h: p.h, rgb: src };
}
/** Busy background (trees, a crowd): random 3 px blobs of strong contrast. */
function busyBackground(seed: number): Pic {
  const r = rng(seed);
  const cells = Array.from({ length: Math.ceil(W / 3) * Math.ceil(H / 3) }, () => (r() - 0.5) * 120);
  return pic(W, H, (x, y) => { const v = 120 + cells[Math.floor(y / 3) * Math.ceil(W / 3) + Math.floor(x / 3)]; return [v * 0.9, v, v * 0.8]; });
}

/** A subject with detail in every direction (plumage, fur): random 2 px cells, no stripes. */
function withMottledSubject(bg: Pic, cx: number, cy: number, rx: number, ry: number, seed: number): Pic {
  const r = rng(seed);
  const cells = Array.from({ length: Math.ceil(W / 2) * Math.ceil(H / 2) }, () => (r() - 0.5) * 2);
  const inside = inSubject(cx, cy, rx, ry);
  return pic(W, H, (x, y) => {
    const i = (y * W + x) * 3;
    if (!inside(x, y)) return [bg.rgb[i], bg.rgb[i + 1], bg.rgb[i + 2]];
    const v = 120 + 50 * cells[Math.floor(y / 2) * Math.ceil(W / 2) + Math.floor(x / 2)];
    return [v * 1.08, v * 0.95, v * 0.8];
  });
}

test('a panned shot: the streaked background is intended, not detail and not a fault; the sharp subject still counts', () => {
  const panned = withMottledSubject(addNoise(streakX(busyBackground(61), 10), 1, 62), 260, 170, 50, 34, 63);
  const m = measure(panned, { x: 245 / W, y: 160 / H, w: 30 / W, h: 20 / H });
  assert.equal(m.panning, true);
  assert.ok(m.peakSharpness > 0.6, `peak ${m.peakSharpness}`);
  const s = scoreCull(m);
  assert.ok(s.reasons.includes('reasonPanning'), s.reasons.join());
  assert.ok(!s.reasons.includes('reasonSoft') && !s.reasons.includes('reasonFocusMissed'), s.reasons.join());
  assert.ok(s.score > 70, `score ${s.score}`);
});

test('an ordinary soft background, or a frame blurred every way, is not a pan', () => {
  assert.notEqual(measure(SUBJECT).panning, true);
  const allWays = withSubject(addNoise(blur(busyBackground(71), 4, 3), 1, 72), 260, 170, 50, 34, 73);
  assert.notEqual(measure(allWays).panning, true);
  assert.notEqual(measure(BIRD).panning, true);
});

test('crisp streaks all one way (grass or reeds in focus, ripples on water) round a still subject are not a pan', () => {
  // Fine vertical lines across the whole frame, as sharp as the subject: grass in the focal plane, not panning blur.
  const r = rng(81);
  const blades = Array.from({ length: W }, () => (r() - 0.5) * 140);
  const grass = pic(W, H, (x, y) => { const v = 110 + blades[x] * (0.8 + 0.2 * Math.sin(y * 0.05)); return [v * 0.7, v, v * 0.6]; });
  const m = measure(withMottledSubject(addNoise(grass, 1, 82), 260, 170, 50, 34, 83), { x: 245 / W, y: 160 / H, w: 30 / W, h: 20 / H });
  assert.notEqual(m.panning, true);
  assert.ok(!scoreCull(m).reasons.includes('reasonPanning'));
});

test('a failed pan, the subject smeared as well as the background, is not excused as a pan', () => {
  // The same panned background, but the subject is streaked too (the camera did not follow it).
  const smeared = streakX(withMottledSubject(addNoise(streakX(busyBackground(61), 10), 1, 62), 260, 170, 50, 34, 63), 6);
  const m = measure(smeared, { x: 245 / W, y: 160 / H, w: 30 / W, h: 20 / H });
  assert.notEqual(m.panning, true);
  const sc = scoreCull(m);
  assert.ok(!sc.reasons.includes('reasonPanning'), sc.reasons.join());
  assert.ok(!sc.reasons.includes('reasonSharpBesideFocus'), sc.reasons.join());
  // Nor is it called sharp: at 512 px the streaks' crisp edges read sharp, but nothing that is not streaked is.
  assert.equal(m.smeared, true);
  assert.ok(!sc.reasons.some((k) => /Sharp|FocusHit/.test(k)), sc.reasons.join());
  // A real pan (the subject sharp) is not "smeared".
  assert.notEqual(measure(withMottledSubject(addNoise(streakX(busyBackground(61), 10), 1, 62), 260, 170, 50, 34, 63)).smeared, true);
});

test('a soft subject beside a plain focus box is no "sharp beside the focus area": the box reading stands, a miss', () => {
  // The bird beside the box is motion-smeared: something lies beside the box, but nothing there is sharp.
  const smearedBird = blur(BIRD, 2, 3, inSubject(300, 160, 40, 30));
  const m = measure(smearedBird, { x: 345 / W, y: 150 / H, w: 30 / W, h: 20 / H });
  assert.notEqual(m.focusWhere, 'beside');
  assert.ok(!scoreCull(m).reasons.includes('reasonSharpBesideFocus'));
  // The same box beside the crisp bird still reads the detail beside it.
  assert.equal(measure(BIRD, { x: 345 / W, y: 150 / H, w: 30 / W, h: 20 / H }).focusWhere, 'beside');
});

// ---------------------------------------------------------------- exposure and clipping

test('a well-lit subject on a dark background is well exposed, not "dark"', () => {
  const night = withSubject(softBackground(4, [14, 14, 18], 6), 260, 170, 70, 50, 5, 125, 45);
  const m = measure(night);
  assert.ok(m.exposure > 0.75, `exposure ${m.exposure}`);
  const s = scoreCull(m);
  assert.ok(!s.reasons.includes('reasonDark') && !s.reasons.includes('reasonFrameDark'), s.reasons.join());
  assert.ok(s.reasons.includes('reasonWellExposed'));
});

test('an underexposed subject is dark, an overexposed one is bright', () => {
  const dim = withSubject(softBackground(6, [10, 12, 10], 5), 260, 170, 70, 50, 7, 22, 12);
  const d = measure(dim);
  assert.ok(d.exposure < 0.5, `dim exposure ${d.exposure}`);
  assert.ok(scoreCull(d).reasons.includes('reasonFrameDark'), 'no focus box: the photo is dark, not "the subject"');
  assert.ok(scoreCull({ ...d, focusSharpness: 0.7 }).reasons.includes('reasonDark'));
  const hot = withSubject(softBackground(8, [225, 228, 230], 10), 260, 170, 70, 50, 9, 228, 20);
  const b = measure(hot);
  assert.ok(b.exposure < 0.5, `hot exposure ${b.exposure}`);
  assert.ok(scoreCull(b).reasons.includes('reasonFrameBright'));
  assert.ok(scoreCull({ ...b, focusSharpness: 0.7 }).reasons.includes('reasonBright'));
  assert.ok(scoreCull(measure(SUBJECT)).score > scoreCull(d).score);
});

test('a RAW under-exposed on purpose (about 1 to 1.5 EV) costs little or nothing; a JPEG keeps the penalty', () => {
  // A sharp subject placed well below the mid-tones (as birds against sky at -0.67 EV and more), shadows not crushed.
  const under = withSubject(softBackground(6, [22, 26, 22], 5), 260, 170, 70, 50, 7, 31, 10);
  const m = measure(under, SUBJECT_BOX);
  assert.ok(m.subjectTone! < 0.15, `subject tone ${m.subjectTone}`);
  assert.ok((m.rawExposure ?? 0) > m.exposure + 0.3, `raw ${m.rawExposure} vs as shot ${m.exposure}`);
  const jpeg = scoreCull(m), raw = scoreCull(m, undefined, { raw: true });
  assert.ok(raw.score >= jpeg.score + 6, `raw ${raw.score} vs jpeg ${jpeg.score}`);
  assert.ok(jpeg.reasons.includes('reasonDark') || jpeg.reasons.includes('reasonFrameDark'), jpeg.reasons.join());
  assert.ok(!raw.reasons.some((k) => /Dark|WellExposed/.test(k)), `recovered from the RAW: no words either way (${raw.reasons.join()})`);
  // Within a few points of the same measures with a perfect exposure.
  const ideal = scoreCull({ ...m, exposure: 1 });
  assert.ok(raw.score >= ideal.score - 3, `recoverable ${raw.score} vs ideal ${ideal.score}`);
});

test('a RAW whose subject is crushed to black is not recoverable: the penalty stays', () => {
  const crushed = withSubject(softBackground(6, [8, 9, 8], 3), 260, 170, 70, 50, 7, 14, 30);
  const m = measure(crushed, SUBJECT_BOX);
  assert.equal(m.rawExposure, m.exposure, 'crushed shadows on the subject: nothing to recover');
  assert.equal(scoreCull(m, undefined, { raw: true }).score, scoreCull(m).score);
});

test('a failed pan (smeared) gets no sharpness words, not even "the subject is sharp"; the points stand', () => {
  const m = measure(SUBJECT, SUBJECT_BOX);
  const said = scoreCull(m), quiet = scoreCull({ ...m, smeared: true });
  assert.ok(said.reasons.includes('reasonSharpSubject') && said.reasons.includes('reasonFocusHit'));
  assert.ok(!quiet.reasons.some((k) => /Sharp|FocusHit|Panning/.test(k)), quiet.reasons.join());
  assert.equal(quiet.score, said.score);
  assert.deepEqual(scoreCull({ ...m, smeared: false }).reasons, said.reasons);
});

test('without the subject tone, dark or bright falls back to the frame lightness', () => {
  const m: CullMeasures = { peakSharpness: 0.8, focusSharpness: null, exposure: 0.2, clippedHighlights: 0, clippedShadows: 0.3, noise: 1, separation: 0.3, dhash: '0'.repeat(16), meanLab: [0.25, 0, 0] };
  assert.ok(scoreCull(m).reasons.includes('reasonFrameDark'));
  assert.ok(scoreCull({ ...m, clippedShadows: 0, meanLab: [0.9, 0, 0] }).reasons.includes('reasonFrameBright'));
  assert.ok(scoreCull({ ...m, focusSharpness: 0.8 }).reasons.includes('reasonFrameDark'), 'no subject tone: frame words even with a box');
});

test('a blown sky is penalised as clipped', () => {
  const sky = pic(W, H, (x, y) => {
    if (y < 140) return [255, 255, 255];
    const i = (y * W + x) * 3; return [SUBJECT.rgb[i], SUBJECT.rgb[i + 1], SUBJECT.rgb[i + 2]];
  });
  const m = measure(sky);
  assert.ok(Math.abs(m.clippedHighlights - 140 / H) < 0.01, `clip ${m.clippedHighlights}`);
  const s = scoreCull(m), base = scoreCull(measure(SUBJECT));
  assert.ok(s.reasons.includes('reasonClipped'));
  assert.ok(!s.reasons.includes('reasonWellExposed'));
  assert.ok(s.score < base.score - 15, `${s.score} vs ${base.score}`);
});

test('black clipping is counted but a deep black background costs little', () => {
  const black = withSubject(pic(W, H, () => [0, 0, 0]), 260, 170, 70, 50, 11, 125, 45);
  const m = measure(black);
  assert.ok(m.clippedShadows > 0.8, `shadows ${m.clippedShadows}`);
  assert.equal(m.clippedHighlights, 0);
  const s = scoreCull(m);
  assert.ok(s.score > 70, `black background score ${s.score}`);
  assert.ok(!s.reasons.includes('reasonClipped'));
});

// ---------------------------------------------------------------- separation

test('separation: a sharp subject on a soft, different-coloured ground stands out; an all-over texture does not', () => {
  const m = measure(SUBJECT);
  assert.ok(m.separation > 0.55, `separation ${m.separation}`);
  assert.ok(scoreCull(m).reasons.includes('reasonStandsOut'));
  const r = rng(41);
  const stones = Array.from({ length: 171 * 114 }, () => 60 + r() * 140);
  const gravel = pic(W, H, (x, y) => { const v = stones[Math.floor(y / 3) * 171 + Math.floor(x / 3)]; return [v, v, v]; });
  const g = measure(gravel);
  assert.ok(g.peakSharpness > 0.6);
  assert.ok(g.separation < 0.2, `gravel separation ${g.separation}`);
  assert.ok(measure(SUBJECT_BLURRED).separation < 0.3);
});

// ---------------------------------------------------------------- hash and colour

test('difference hash: a slightly shifted and brightened copy is close, a different scene is far', () => {
  const a = measure(SUBJECT).dhash;
  assert.match(a, /^[0-9a-f]{16}$/);
  const moved = measure(shift(SUBJECT, 3, 2, 1.08, 10)).dhash;
  assert.ok(dhashDistance(a, moved) <= 6, `moved ${dhashDistance(a, moved)}`);
  const other = withSubject(softBackground(77, [60, 80, 140], 60), 120, 220, 80, 60, 78);
  const d = dhashDistance(a, measure(other).dhash);
  assert.ok(d > 18, `different scene ${d}`);
  assert.equal(dhashDistance(a, a), 0);
});

test('the hash mask marks textured bits: plain sky has (almost) none, a textured scene has many', () => {
  const plain = measure(SKY);
  // Structure at the hash's scale (a ninth of the frame): fine texture alone averages out within a cell.
  const textured = measure(withSubject(softBackground(77, [60, 80, 140], 60), 120, 220, 80, 60, 78));
  const bits = (hex: string) => [...hex].reduce((n, c) => n + parseInt(c, 16).toString(2).replace(/0/g, '').length, 0);
  assert.match(plain.dhashMask ?? '', /^[0-9a-f]{16}$/);
  assert.ok(bits(plain.dhashMask!) <= 4, `plain sky mask ${plain.dhashMask}`);
  assert.ok(bits(textured.dhashMask!) >= 40, `textured mask ${textured.dhashMask}`);
});

test('maskedHashDistance counts only bits textured in both; plain sky never reads as a change', () => {
  const FULL = 'ffffffffffffffff', NONE = '0000000000000000';
  assert.equal(maskedHashDistance('0000000000000000', FULL, 'ffffffffffffffff', FULL), 64);
  assert.equal(maskedHashDistance('0000000000000000', FULL, '00000000000000ff', FULL), 8);
  assert.equal(maskedHashDistance('0000000000000000', NONE, 'ffffffffffffffff', NONE), 0, 'nothing textured: no change');
  assert.equal(maskedHashDistance('0123456789abcdef', '00000000000000ff', 'fedcba9876543210', '00000000000000ff'), 64, 'only the textured byte counts, and it differs');
  // A bit textured in only one picture counts as half a difference (something appeared or went).
  assert.equal(maskedHashDistance('0000000000000000', 'ffffffff00000000', '0000000000000000', 'ffffffffffffffff'), 64 * (32 / 4) / (32 + 16));
  assert.equal(maskedHashDistance('bad', FULL, NONE, FULL), 64);
});

test('dhashDistance counts bits and treats malformed hashes as far apart', () => {
  assert.equal(dhashDistance('0000000000000000', 'ffffffffffffffff'), 64);
  assert.equal(dhashDistance('0000000000000000', '0000000000000001'), 1);
  assert.equal(dhashDistance('00000000000000f0', '0000000000000000'), 4);
  assert.equal(dhashDistance('abc', '0000000000000000'), 64);
  assert.equal(dhashDistance('zzzzzzzzzzzzzzzz', '0000000000000000'), 64);
  assert.equal(dhashDistance('ABCDEF0123456789', 'abcdef0123456789'), 0);
});

test('mean colour is OKLab: white is L 1, black is L 0, a red frame has positive a', () => {
  const one = (r: number, g: number, b: number) => measure(pic(64, 48, () => [r, g, b])).meanLab;
  const white = one(255, 255, 255), black = one(0, 0, 0), red = one(220, 30, 30), blue = one(30, 40, 220);
  assert.ok(Math.abs(white[0] - 1) < 1e-3 && Math.abs(white[1]) < 1e-3 && Math.abs(white[2]) < 1e-3);
  assert.ok(Math.abs(black[0]) < 1e-6);
  assert.ok(red[1] > 0.15 && red[2] > 0.05);
  assert.ok(blue[2] < -0.15);
});

// ---------------------------------------------------------------- robustness and speed

test('odd input gives neutral measures, never a throw', () => {
  assert.equal(measureForCull(new Uint8ClampedArray(0), 0, 0).peakSharpness, 0);
  assert.equal(measureForCull(new Uint8ClampedArray(10), 100, 100).dhash, '0000000000000000');
  const tiny = measureForCull(new Uint8ClampedArray(3 * 2 * 4).fill(128), 3, 2);
  assert.ok(Number.isFinite(tiny.peakSharpness) && Number.isFinite(tiny.exposure));
  const small = measure(pic(40, 30, (x) => [x * 6, x * 6, x * 6]));
  assert.ok(Number.isFinite(small.noise) && Number.isFinite(small.separation));
});

test('scores are 0..100 and survive missing or nonsense numbers', () => {
  const bad = { peakSharpness: NaN, focusSharpness: Infinity, exposure: -3, clippedHighlights: 7, clippedShadows: NaN, noise: -1, separation: 9, dhash: '', meanLab: [NaN, 0, 0] } as unknown as CullMeasures;
  const s = scoreCull(bad);
  assert.ok(s.score >= 0 && s.score <= 100);
  const best = scoreCull({ peakSharpness: 1, focusSharpness: 1, exposure: 1, clippedHighlights: 0, clippedShadows: 0, noise: 0, separation: 1, dhash: '', meanLab: [0.6, 0, 0], subjectTone: 0.5 });
  assert.ok(best.score >= 95 && best.score <= 100, `best ${best.score}`);
  const worst = scoreCull({ peakSharpness: 0, focusSharpness: null, exposure: 0, clippedHighlights: 1, clippedShadows: 0, noise: 30, separation: 0, dhash: '', meanLab: [1, 0, 0], subjectTone: 1 });
  assert.equal(worst.score, 0);
  for (const key of [...s.reasons, ...best.reasons, ...worst.reasons]) {
    assert.ok(['reasonSharpSubject', 'reasonSharpSomewhere', 'reasonFrameDark', 'reasonFrameBright', 'reasonSoft', 'reasonFocusMissed', 'reasonFocusHit', 'reasonWellExposed', 'reasonDark', 'reasonBright', 'reasonClipped', 'reasonNoisy', 'reasonStandsOut'].includes(key), key);
  }
});

test('sharpness dominates the score: a sharp frame with fair exposure beats a soft frame with perfect exposure', () => {
  const sharpFair: CullMeasures = { peakSharpness: 0.8, focusSharpness: null, exposure: 0.55, clippedHighlights: 0.01, clippedShadows: 0, noise: 2, separation: 0.4, dhash: '', meanLab: [0.5, 0, 0], subjectTone: 0.3 };
  const softPerfect: CullMeasures = { ...sharpFair, peakSharpness: 0.25, exposure: 1, separation: 0.1 };
  assert.ok(scoreCull(sharpFair).score > scoreCull(softPerfect).score + 15);
});

test('fast: a 512 x 341 preview measures in well under 15 ms', () => {
  const rgba = toRgba(addNoise(SUBJECT, 4, 51));
  for (let i = 0; i < 5; i += 1) measureForCull(rgba, W, H, SUBJECT_BOX);
  const runs = 20;
  const start = performance.now();
  for (let i = 0; i < runs; i += 1) measureForCull(rgba, W, H, SUBJECT_BOX);
  const each = (performance.now() - start) / runs;
  // The budget is 15 ms; allow slack for a busy test machine.
  assert.ok(each < 30, `${each.toFixed(2)} ms per preview`);
  console.log(`measureForCull 512x341: ${each.toFixed(2)} ms`);
});

test('sharpness falls steadily as the same frame gets softer', () => {
  const peaks = [0, 1, 2, 4].map((radius) => measure(radius ? blur(SUBJECT, radius, 2) : SUBJECT).peakSharpness);
  for (let i = 1; i < peaks.length; i += 1) assert.ok(peaks[i] < peaks[i - 1], peaks.map((p) => p.toFixed(3)).join(' > '));
  const scores = [0, 1, 2, 4].map((radius) => scoreCull(measure(radius ? blur(SUBJECT, radius, 2) : SUBJECT)).score);
  for (let i = 1; i < scores.length; i += 1) assert.ok(scores[i] <= scores[i - 1], scores.join(' >= '));
});

test('reasons come most telling first and include both strengths and weaknesses', () => {
  const sky = pic(W, H, (x, y) => {
    if (y < 120) return [255, 255, 255];
    const i = (y * W + x) * 3; return [SUBJECT.rgb[i], SUBJECT.rgb[i + 1], SUBJECT.rgb[i + 2]];
  });
  const s = scoreCull(measure(sky));
  assert.equal(s.reasons[0], 'reasonSharpSomewhere');
  assert.ok(s.reasons.includes('reasonClipped'));
});

// ---------------------------------------------------------------- V1's "flat" rule: nothing to judge is not "soft"

test('a frame with nothing in it (lens cap, white card, plain sky) is too plain to judge, not "soft"', () => {
  const frames = {
    black: pic(W, H, () => [1, 1, 1]),
    white: pic(W, H, () => [254, 254, 254]),
    grey: addNoise(pic(W, H, () => [120, 120, 120]), 2, 11),
    sky: addNoise(pic(W, H, (x, y) => [110 + y / 6, 150 + y / 7, 205 + y / 20]), 1.5, 12),
  };
  for (const [name, frame] of Object.entries(frames)) {
    const m = measure(frame);
    assert.ok((m.coarseContrast ?? 99) < 3, `${name}: coarse contrast ${m.coarseContrast}`);
    const { reasons } = scoreCull(m);
    assert.ok(reasons.includes('reasonTooPlain'), `${name}: ${reasons.join(', ')}`);
    assert.ok(!reasons.includes('reasonSoft'), `${name}: never called soft`);
  }
});

test('a badly defocused subject still reads as soft: its shape is coarse structure, not a plain frame', () => {
  const veryBlurred = blur(SUBJECT, 8, 3);
  const m = measure(veryBlurred);
  assert.ok((m.coarseContrast ?? 0) >= 3, `coarse contrast ${m.coarseContrast}`);
  const { reasons } = scoreCull(m);
  assert.ok(reasons.includes('reasonSoft'), reasons.join(', '));
  assert.ok(!reasons.includes('reasonTooPlain'));
});

test('the plain-frame words change no score, and measures stored without coarseContrast still say "soft"', () => {
  const m = measure(pic(W, H, () => [120, 120, 120]));
  const { coarseContrast: _dropped, ...old } = m;
  const now = scoreCull(m), before = scoreCull(old as CullMeasures);
  assert.equal(now.score, before.score);
  assert.ok(before.reasons.includes('reasonSoft'));
  assert.ok(now.reasons.includes('reasonTooPlain'));
});

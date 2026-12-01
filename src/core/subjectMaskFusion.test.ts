import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  backgroundAndSky, classicalResult, outlineGridFrom, subjectFromOutline, fillSmallHoles, framingSubject, fuseSubjectBox, grownPromptBox, iou, keepSubjectPieces, paddedBox, refineSubjectMask, samPromptFor,
  samConfidenceFor, type FracBox,
} from './subjectMaskFusion';
import { findSubjectClassical, subjectWeightsToGrid, type SubjectFound } from './classicalSubject';
import { SAM2_LOW_RES, type Sam2Answer } from './sam2';
import { trustedSubject } from './v3Framing';

// ------------------------------------------------------------------ a synthetic photo: a dark bird with thin wings in a blue sky over green ground

const W = 480, H = 320;
const BODY = { cx: 240, cy: 140, rx: 50, ry: 22 };
const FOOT = { cx: 250, cy: 176, r: 6 };
/** A thin wing: a 4 px wide line from the body to its tip. */
const WINGS = [{ x0: 200, y0: 130, x1: 150, y1: 90 }, { x0: 280, y0: 130, x1: 330, y1: 90 }];

function onSegment(x: number, y: number, s: { x0: number; y0: number; x1: number; y1: number }, half: number): boolean {
  const dx = s.x1 - s.x0, dy = s.y1 - s.y0;
  const t = Math.max(0, Math.min(1, ((x - s.x0) * dx + (y - s.y0) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (s.x0 + t * dx), y - (s.y0 + t * dy)) <= half;
}
function isBird(x: number, y: number): boolean {
  if (((x - BODY.cx) / BODY.rx) ** 2 + ((y - BODY.cy) / BODY.ry) ** 2 <= 1) return true;
  if (Math.hypot(x - FOOT.cx, y - FOOT.cy) <= FOOT.r) return true;
  return WINGS.some((s) => onSegment(x, y, s, 2));
}
/** Deterministic noise in 0..1. */
const noise = (x: number, y: number) => ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;

function picture(withSky = true): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    let c: [number, number, number];
    if (isBird(x + 0.5, y + 0.5)) c = [70, 50, 40];
    else if (!withSky || y >= 0.78 * H) { const n = 60 * noise(x, y); c = [50 + n, 100 + n, 35 + n * 0.5]; }
    else c = [110 + 20 * (y / H), 165 + 15 * (y / H), 230];
    rgba.set([...c, 255], (y * W + x) * 4);
  }
  return rgba;
}
const truth = (): Float32Array => { const t = new Float32Array(W * H); for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) t[y * W + x] = isBird(x + 0.5, y + 0.5) ? 1 : 0; return t; };
const at = (map: Float32Array, x: number, y: number) => map[Math.round(y) * W + Math.round(x)];

/** A stub SAM 2.1 answer: three candidates over the stretched square, the second best-rated. */
function stubSam(inside: (x: number, y: number) => boolean, opts: { score?: number; objectScore?: number } = {}): Sam2Answer {
  const n = SAM2_LOW_RES, plane = n * n;
  const logits = new Float32Array(3 * plane).fill(-6);
  for (let v = 0; v < n; v += 1) for (let u = 0; u < n; u += 1) {
    const x = ((u + 0.5) * W) / n, y = ((v + 0.5) * H) / n;
    if (inside(x, y)) logits[plane + v * n + u] = 6;
    if (Math.hypot(x - BODY.cx, y - BODY.cy) < 10) logits[v * n + u] = 6; // candidate 0: a part (the body's middle)
  }
  return { logits, scores: Float32Array.from([0.6, opts.score ?? 0.95, 0.5]), candidates: 3, objectScore: opts.objectScore ?? 15 };
}
/** What the model gets slightly wrong: a speck far away, a small hole in the body, and the bird itself. */
const samSees = (x: number, y: number) => (isBird(x, y) && Math.hypot(x - 225, y - 140) > 5) || Math.hypot(x - 60, y - 40) < 7;

/** The detector's box, a little tight (it clips both wingtips by 5 px). */
const DETECTOR: FracBox = { x: 155 / W, y: 88 / H, w: 170 / W, h: 96 / H };
const fakeClassical = (weights: Float32Array, confidence: SubjectFound['confidence'] = 'high'): SubjectFound => ({
  grid: subjectWeightsToGrid(weights, W, H), weights, box: { x: 0.3, y: 0.25, w: 0.4, h: 0.35 }, confidence, method: 'focus-and-separation', coverage: 0.04,
});

// ------------------------------------------------------------------ the prompt box

test('prompt box: the detector box the AF area falls in; else the best detector box; else the classical box; never cut to the AF area', () => {
  const af = { x: 0.48, y: 0.4, w: 0.04, h: 0.04 };
  const left = { box: { x: 0.05, y: 0.1, w: 0.2, h: 0.2 }, score: 0.9 };
  const bird = { box: { x: 0.4, y: 0.3, w: 0.25, h: 0.25 }, score: 0.6 };
  assert.deepEqual(fuseSubjectBox({ afBox: af, detections: [left, bird] }), { box: bird.box, source: 'af-and-detector' });
  assert.deepEqual(fuseSubjectBox({ afBox: { x: 0.9, y: 0.9, w: 0.05, h: 0.05 }, detections: [left, bird] }), { box: left.box, source: 'detector' });
  assert.deepEqual(fuseSubjectBox({ detections: [{ box: bird.box, score: 0.2 }], classical: { box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } } }),
    { box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, source: 'classical' }, 'a weak detection is not a prompt');
  assert.deepEqual(fuseSubjectBox({ afBox: af }), { box: af, source: 'af-point' }, 'the AF area alone is a tap, never a box');
  assert.equal(fuseSubjectBox({ detections: [{ box: { x: 0.2, y: 0.2, w: Number.NaN, h: 0.1 }, score: 0.9 }] }), null);
  const padded = paddedBox({ x: 0.4, y: 0.4, w: 0.2, h: 0.1 });
  assert.ok(padded.x < 0.4 && padded.x + padded.w > 0.6 && padded.y < 0.4);
  assert.deepEqual(paddedBox({ x: 0, y: 0, w: 1, h: 1 }), { x: 0, y: 0, w: 1, h: 1 }, 'clipped to the picture');
});

test('prompt box: a classical box is used only when it could be a subject; otherwise the AF area becomes a tap', () => {
  const classical = { box: { x: 0.3, y: 0.4, w: 0.15, h: 0.15 }, confidence: 'medium' as const };
  const afOnBird = { x: 0.59, y: 0.38, w: 0.03, h: 0.04 };
  assert.deepEqual(fuseSubjectBox({ classical }), { box: classical.box, source: 'classical' });
  assert.deepEqual(fuseSubjectBox({ classical, afBox: { x: 0.35, y: 0.45, w: 0.02, h: 0.02 } }), { box: classical.box, source: 'classical' }, 'the AF area is in the box');
  assert.deepEqual(fuseSubjectBox({ classical, afBox: afOnBird }), { box: afOnBird, source: 'af-point' }, 'the camera focused elsewhere');
  assert.deepEqual(fuseSubjectBox({ classical: { box: { x: 0, y: 0, w: 1, h: 1 }, confidence: 'medium' }, afBox: afOnBird }), { box: afOnBird, source: 'af-point' }, 'the whole frame is no subject');
  assert.equal(fuseSubjectBox({ classical: { box: { x: 0, y: 0, w: 1, h: 1 }, confidence: 'medium' } }), null);
  assert.equal(fuseSubjectBox({ classical: { ...classical, confidence: 'low' } }), null);
  const tap = samPromptFor({ box: { x: 0.5, y: 0.5, w: 0.1, h: 0.2 }, source: 'af-point' }, 100, 50).taps![0];
  assert.ok(Math.abs(tap.x - 55) < 1e-9 && Math.abs(tap.y - 30) < 1e-9 && tap.add);
  assert.ok(samPromptFor({ box: { x: 0.5, y: 0.5, w: 0.1, h: 0.2 }, source: 'detector' }, 100, 50).box);
  assert.equal(samPromptFor({ box: { x: 0.5, y: 0.5, w: 0.1, h: 0.2 }, source: 'detector' }, 100, 50).taps, undefined);
  // A box filling most of the frame (an airliner from below) also gets a point at its centre, so SAM does not answer the sky.
  const large = samPromptFor({ box: { x: 0.09, y: 0.01, w: 0.85, h: 0.95 }, source: 'detector' }, 100, 50);
  assert.ok(large.box);
  assert.equal(large.taps?.length, 1);
  assert.ok(Math.abs(large.taps![0].x - 51.5) < 1e-9 && Math.abs(large.taps![0].y - 24.25) < 1e-9 && large.taps![0].add);
});

test('AF-point prompt: the whole subject at the focus point, and the camera agreeing lifts a classical-box mask', () => {
  const rgba = picture();
  const af = { x: 236 / W, y: 136 / H, w: 8 / W, h: 8 / H };
  const result = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt: { box: af, source: 'af-point' }, classical: null, afBox: af });
  assert.ok(result && result.method === 'sam2.1');
  assert.ok(at(result.weights, 152, 92) > 0.3, 'the whole bird, not only the part under the AF area');
  assert.equal(at(result.weights, 60, 40), 0);
  const classicalBox = { box: DETECTOR, source: 'classical' as const };
  const withCamera = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt: classicalBox, classical: fakeClassical(truth()), afBox: af });
  assert.equal(withCamera?.confidence, 'high', 'the camera is the independent second source');
  const alone = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt: classicalBox, classical: fakeClassical(truth()) });
  assert.equal(alone?.confidence, 'medium', 'the classical subject chose the box, so its agreement is not independent');
  const landscape = { ...fakeClassical(new Float32Array(W * H).fill(1)), coverage: 0.7 };
  const notDoubted = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt: { box: af, source: 'af-point' }, classical: landscape, afBox: af });
  assert.equal(notDoubted?.confidence, 'medium', 'a landscape-sized classical result is no grounds to doubt the model');
});

test('a box that cuts the subject is grown on that side only; a box round it is left alone', () => {
  const weights = truth();
  const tight = { box: { x: 200 / W, y: 80 / H, w: 140 / W, h: 110 / H }, source: 'detector' as const }; // cuts the left wing
  const grown = grownPromptBox(tight, weights, W, H);
  assert.ok(grown);
  assert.ok(grown.box.x < tight.box.x, 'grown to the left');
  assert.equal(grown.box.y, tight.box.y, 'not upwards');
  assert.equal(grownPromptBox({ box: { x: 0.25, y: 0.2, w: 0.5, h: 0.45 }, source: 'detector' }, weights, W, H), null);
  assert.equal(grownPromptBox({ box: tight.box, source: 'af-point' }, weights, W, H), null);
});

// ------------------------------------------------------------------ the classical fallback is today's result

test('without SAM 2.1 (off, missing, failed, or it sees no object) the classical subject comes back unchanged', () => {
  const rgba = picture();
  const found = findSubjectClassical({ rgba, width: W, height: H });
  assert.ok(found, 'the classical finder sees the synthetic bird');
  const expected = classicalResult(found, W, H);
  const prompt = { box: DETECTOR, source: 'detector' as const };
  for (const sam of [null, stubSam(samSees, { objectScore: -4 })]) {
    const result = refineSubjectMask({ rgba, width: W, height: H, sam, prompt, classical: found });
    assert.deepEqual(result, expected);
    if (found && result) {
      assert.equal(result.grid, found.grid, 'the very same grid');
      assert.equal(result.weights, found.weights);
      assert.equal(result.confidence, found.confidence);
      assert.equal(result.method, found.method);
    }
  }
  assert.equal(refineSubjectMask({ rgba, width: W, height: H, sam: null, prompt: null, classical: null }), null);
});

// ------------------------------------------------------------------ the SAM path

test('SAM mask: the speck away from the box goes, the small hole is filled, the detached foot and both thin wingtips stay', () => {
  const rgba = picture();
  const result = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt: { box: DETECTOR, source: 'detector' }, classical: null });
  assert.ok(result);
  assert.equal(result.method, 'sam2.1');
  assert.equal(at(result.weights, 60, 40), 0, 'the speck in the sky is not the subject');
  assert.ok(at(result.weights, 225, 140) > 0.9, 'the hole in the body is filled');
  assert.ok(at(result.weights, FOOT.cx, FOOT.cy) > 0.5, 'the detached foot inside the box is kept');
  assert.ok(at(result.weights, 152, 92) > 0.3 && at(result.weights, 328, 92) > 0.3, 'both wingtips, outside the detector\'s tight box, are kept');
  // The framing extent holds every part, so a frame placed round it never cuts a wing or a foot.
  const f = result.framingBox;
  assert.ok(f.x * W <= 150 && (f.x + f.w) * W >= 330 && f.y * H <= 90 && (f.y + f.h) * H >= FOOT.cy + FOOT.r - 1, JSON.stringify(f));
  assert.ok(iou(result.weights, truth()) > 0.85, `close to the truth, IoU ${iou(result.weights, truth()).toFixed(3)}`);
  assert.ok(result.detail && result.detail.region.w < 0.6, 'a fine outline over the subject\'s own rectangle');
  assert.equal(result.confidence, 'medium', 'the model alone, with no second source agreeing, is never high');
});

test('SAM edge: tied to the photo\'s own edge, the refined mask is no further from the truth than the model\'s coarse cells', () => {
  const rgba = picture();
  // The model's mask, a little fat (one extra low-res cell all round).
  const fat = (x: number, y: number) => [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2]].some(([dx, dy]) => isBird(x + dx, y + dy));
  const sam = stubSam(fat);
  const result = refineSubjectMask({ rgba, width: W, height: H, sam, prompt: { box: DETECTOR, source: 'detector' }, classical: null });
  assert.ok(result);
  const t = truth();
  const coarse = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) coarse[y * W + x] = fat(x + 0.5, y + 0.5) ? 1 : 0;
  const error = (m: Float32Array) => { let e = 0; for (let i = 0; i < m.length; i += 1) e += Math.abs(m[i] - t[i]); return e; };
  assert.ok(error(result.weights) < error(coarse), `refined ${error(result.weights).toFixed(0)} vs coarse ${error(coarse).toFixed(0)}`);
  for (const v of result.weights) assert.ok(v >= 0 && v <= 1);
});

test('confidence: high needs the model to be sure and a second source to agree; disagreement and spills lower it', () => {
  const rgba = picture();
  const prompt = { box: DETECTOR, source: 'detector' as const };
  const agreeing = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt, classical: fakeClassical(truth()) });
  assert.equal(agreeing?.confidence, 'high');
  assert.ok((agreeing?.agreement ?? 0) > 0.8);
  const afAndDetector = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt: { box: DETECTOR, source: 'af-and-detector' }, classical: null });
  assert.equal(afAndDetector?.confidence, 'high', 'the AF area and the detector agreeing is a second source');
  const elsewhere = new Float32Array(W * H);
  for (let y = 250; y < 300; y += 1) for (let x = 20; x < 120; x += 1) elsewhere[y * W + x] = 1;
  const doubted = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt, classical: fakeClassical(elsewhere) });
  assert.equal(doubted?.confidence, 'medium', 'a confident classical subject elsewhere: sure model, but not high');
  const unsure = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees, { score: 0.8 }), prompt, classical: fakeClassical(elsewhere) });
  assert.equal(unsure?.confidence, 'low');
  // The model grabs the whole sky: most of the mask is outside the prompt box.
  const sky = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam((_x, y) => y < 0.7 * H), prompt, classical: null });
  assert.equal(sky?.confidence, 'low');
  assert.equal(samConfidenceFor(0.99, null, null, 'detector', 0.0001, 1), 'low', 'too small to be a subject');
  assert.equal(samConfidenceFor(0.99, null, null, 'detector', 0.95, 1), 'low', 'too large to be a subject');
  assert.equal(samConfidenceFor(0.7, 0.9, 'high', 'detector', 0.05, 1), 'low', 'the model is unsure');
});

test('pieces and holes: largest piece touching the box, parts wholly inside it, and only small enclosed holes filled', () => {
  const w = 40, h = 20;
  const mask = new Uint8Array(w * h);
  const fill = (x0: number, y0: number, x1: number, y1: number, v = 1) => { for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) mask[y * w + x] = v; };
  fill(10, 5, 25, 15); // the subject
  fill(27, 12, 29, 14); // a small detached part inside the box
  fill(0, 0, 3, 3); // a speck outside the box
  fill(12, 7, 14, 9, 0); // a small hole (4 px)
  fill(17, 6, 24, 14, 0); // a large enclosed gap (56 px, more than 5% of the subject)
  const inBox = (i: number) => { const x = i % w, y = Math.floor(i / w); return x >= 8 && x < 32 && y >= 3 && y < 17; };
  const kept = keepSubjectPieces(mask, w, h, inBox)!;
  assert.equal(kept[0], 0, 'speck dropped');
  assert.equal(kept[12 * w + 27], 1, 'detached part kept');
  const filled = fillSmallHoles(kept, w, h, 0.05);
  assert.equal(filled[7 * w + 12], 1, 'small hole filled');
  assert.equal(filled[10 * w + 20], 0, 'the large gap is real background and stays open');
  assert.equal(keepSubjectPieces(mask, w, h, () => false), null, 'nothing touches the box');
});

// ------------------------------------------------------------------ background and sky

test('background and sky: the background is everything but the subject; the sky is the smooth blue joined to the top, not the ground', () => {
  const rgba = picture();
  const result = refineSubjectMask({ rgba, width: W, height: H, sam: stubSam(samSees), prompt: { box: DETECTOR, source: 'detector' }, classical: null })!;
  const split = backgroundAndSky(result.weights, rgba, W, H);
  assert.ok(split && split.sky);
  assert.ok(at(split.background, 40, 300) > 0.99 && at(split.background, BODY.cx, BODY.cy) < 0.01);
  assert.ok(at(split.background, BODY.cx + BODY.rx + 1, BODY.cy) < 0.5, 'a guard round the subject: its edge is not edited as background');
  assert.ok(at(split.sky, 40, 40) > 0.9, 'open sky');
  assert.ok(at(split.sky, 400, 200) > 0.9, 'sky low in the frame, still joined to the top');
  assert.ok(at(split.sky, 100, 300) < 0.1, 'the ground is not sky');
  assert.ok(at(split.sky, BODY.cx, BODY.cy) < 0.01, 'the bird is not sky');
  assert.ok(split.skyShare > 0.6 && split.skyShare < 0.8, `sky share ${split.skyShare}`);
  assert.ok(split.skyGrid && split.backgroundGrid.w === 256);
  // A picture with no sky (busy texture to the top edge) offers none.
  const busy = picture(false);
  const none = backgroundAndSky(result.weights, busy, W, H);
  assert.ok(none);
  assert.equal(none.sky, null);
  assert.equal(backgroundAndSky(new Float32Array(3), rgba, W, H), null);
});

// ------------------------------------------------------------------ framing

test('framing: the whole extent goes to v3Framing; low confidence stays low there (no subject to frame round)', () => {
  const subject = framingSubject({ framingBox: { x: 0.3, y: 0.2, w: 0.4, h: 0.3 }, confidence: 'high' });
  assert.deepEqual(subject, { box: { x: 0.3, y: 0.2, w: 0.4, h: 0.3 }, confidence: 'high' });
  assert.deepEqual(trustedSubject(subject), { x: 0.3, y: 0.2, w: 0.4, h: 0.3 });
  const low = framingSubject({ framingBox: { x: 0.3, y: 0.2, w: 0.4, h: 0.3 }, confidence: 'low' });
  assert.equal(trustedSubject(low), null);
  assert.equal(framingSubject(null), null);
  assert.equal(framingSubject({ framingBox: { x: 0.3, y: 0.2, w: 0, h: 0.3 }, confidence: 'high' }), null);
});

// ------------------------------------------------------------------ an outline made on the small preview, used at the edit size

test('an outline kept on a coarse grid comes back at the edit size, its edge tied to the photo (wings kept, sky left out)', () => {
  const rgba = picture();
  const t = truth();
  const outline = outlineGridFrom({ weights: t, confidence: 'medium' }, W, H, 96);
  assert.ok(outline.width <= 96 && outline.height <= 96 && outline.data.length === outline.width * outline.height);
  const result = subjectFromOutline(outline, rgba, W, H, null);
  assert.ok(result);
  assert.equal(result.method, 'sam2.1');
  assert.equal(result.confidence, 'medium', 'the confidence it was given (the model alone is never high)');
  assert.ok(iou(result.weights, t) > 0.75, `close to the bird (IoU ${iou(result.weights, t).toFixed(2)})`);
  assert.ok(at(result.weights, BODY.cx, BODY.cy) > 0.9, 'the body is in');
  assert.ok(at(result.weights, 60, 40) < 0.1, 'the sky is out');
  assert.ok(result.framingBox.w >= result.box.w && result.framingBox.h >= result.box.h);
});

test('an unusable outline gives the classical subject unchanged', () => {
  const rgba = picture();
  const classical = findSubjectClassical({ rgba, width: W, height: H, focusBox: null });
  const expected = classicalResult(classical, W, H);
  assert.deepEqual(subjectFromOutline(null, rgba, W, H, classical), expected);
  assert.deepEqual(subjectFromOutline({ width: 4, height: 4, data: [1, 2] }, rgba, W, H, classical), expected, 'wrong shape');
  assert.deepEqual(subjectFromOutline({ width: 4, height: 4, data: new Array(16).fill(0) }, rgba, W, H, classical), expected, 'empty');
  assert.deepEqual(subjectFromOutline({ width: 4, height: 4, data: new Array(16).fill(255) }, rgba, W, H, classical), expected, 'the whole frame is not a subject');
});

test('a confident classical subject that strongly disagrees lowers the outline to low', () => {
  const rgba = picture();
  const classical = findSubjectClassical({ rgba, width: W, height: H, focusBox: null });
  const elsewhere = new Float32Array(W * H);
  for (let y = 250; y < 300; y += 1) for (let x = 20; x < 90; x += 1) elsewhere[y * W + x] = 1;
  const result = subjectFromOutline(outlineGridFrom({ weights: elsewhere, confidence: 'high' }, W, H), rgba, W, H, classical ? { ...classical, confidence: 'high', coverage: Math.min(classical.coverage, 0.1) } : null);
  assert.ok(result);
  assert.ok(classical, 'the synthetic bird has a classical subject');
  assert.equal(result.confidence, 'low');
});

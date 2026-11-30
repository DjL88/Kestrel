import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cropRectangle, DEFAULT_FRAMING } from './photoFraming';
import {
  baseFrameForRect, basePixels, baseRect, cleanBaseFrame, frameFields, frameOnSubject, frameShape, holdsBox, nudgeFrame,
  SHAPE_FIT_WORDS_EN, shapeOnPicture, shapePixels, subjectInBase, withFrameFields, type FrameBox,
} from './v3Framing';

const W = 6000, H = 4000;
const close = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);

/** A small deterministic random sequence. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

test('cleanBaseFrame keeps only what the export accepts', () => {
  assert.deepEqual(cleanBaseFrame(null), DEFAULT_FRAMING);
  const clean = cleanBaseFrame({ turns: -1, straighten: 80, ratio: -2, x: 3, y: Number.NaN, size: 0.01 });
  assert.deepEqual(clean, { ratio: null, turns: 3, straighten: 45, x: 1, y: 0.5, size: 0.08 });
});

test('base frame round-trips through a rectangle and through number fields', () => {
  const random = rng(7);
  for (let i = 0; i < 200; i += 1) {
    const turns = Math.floor(random() * 4);
    const w = 0.1 + random() * 0.9, h = 0.1 + random() * 0.9;
    const x0 = random() * (1 - w), y0 = random() * (1 - h);
    const base = baseFrameForRect(W, H, { turns, straighten: (random() - 0.5) * 20 }, { x0, y0, x1: x0 + w, y1: y0 + h });
    const back = baseRect(W, H, base);
    const tol = 2 / Math.min(W, H);
    close(back.x0, x0, tol, 'x0'); close(back.y0, y0, tol, 'y0'); close(back.x1, x0 + w, tol, 'x1'); close(back.y1, y0 + h, tol, 'y1');
    const fields = frameFields(W, H, base);
    const again = frameFields(W, H, withFrameFields(W, H, base, fields));
    for (const key of ['x', 'y', 'width', 'height', 'angle'] as const) close(again[key], fields[key], 0.06, key);
  }
});

test('the crop always stays inside the frame, whatever is typed', () => {
  const random = rng(11);
  for (let i = 0; i < 300; i += 1) {
    const typed = { x: (random() - 0.3) * 200, y: (random() - 0.3) * 200, width: random() * 150, height: random() * 150, angle: (random() - 0.5) * 200 };
    const base = withFrameFields(W, H, DEFAULT_FRAMING, typed);
    const r = baseRect(W, H, base);
    assert.ok(r.x0 >= 0 && r.y0 >= 0 && r.x1 <= 1 + 1e-9 && r.y1 <= 1 + 1e-9 && r.x1 > r.x0 && r.y1 > r.y0, JSON.stringify({ typed, r }));
    assert.ok(Math.abs(base.straighten) <= 45);
    const px = cropRectangle(W, H, base);
    assert.ok(px.x >= 0 && px.y >= 0 && px.x + px.width <= W && px.y + px.height <= H);
  }
});

test('arrow keys move by 1%, Shift by 10%, and resize', () => {
  const base = withFrameFields(W, H, DEFAULT_FRAMING, { x: 10, y: 10, width: 50, height: 50 });
  const moved = frameFields(W, H, nudgeFrame(W, H, base, 1, 0));
  close(moved.x, 11, 0.05, 'x');
  const big = frameFields(W, H, nudgeFrame(W, H, base, 0, 1, false, true));
  close(big.y, 20, 0.05, 'y');
  const grown = frameFields(W, H, nudgeFrame(W, H, base, 1, 1, true));
  close(grown.width, 51, 0.05, 'width'); close(grown.height, 51, 0.05, 'height');
});

test('frame on subject trims round a trusted subject, refuses an unsure one', () => {
  assert.deepEqual(frameOnSubject(W, H, DEFAULT_FRAMING, { box: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 }, confidence: 'low' }), { ok: false, reason: 'unsure' });
  assert.deepEqual(frameOnSubject(W, H, DEFAULT_FRAMING, null), { ok: false, reason: 'unsure' });
  const box = { x: 0.6, y: 0.3, w: 0.1, h: 0.15 };
  const framed = frameOnSubject(W, H, DEFAULT_FRAMING, { box, confidence: 'high' }, 'left');
  assert.ok(framed.ok);
  const r = baseRect(W, H, framed.framing);
  assert.ok(holdsBox(r, box), 'subject whole');
  assert.ok(box.x - r.x0 > r.x1 - (box.x + box.w), 'more room in front (facing left)');
});

test('a shape with no subject or an unsure one is the largest frame in the middle', () => {
  const frame = frameShape({ baseWidth: 6000, baseHeight: 4000, aspect: 1, subject: null })!;
  assert.equal(frame.fit, 'unsure');
  close(frame.rect.x0, (1 - 4000 / 6000) / 2, 1e-6, 'x0');
  assert.equal(frame.rect.y0, 0); assert.equal(frame.rect.y1, 1);
  assert.equal(subjectInBase({ box: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 }, confidence: 'low' }, { x0: 0, y0: 0, x1: 1, y1: 1 }), null);
});

test('auto-framing puts the subject on a third with room in front, and never cuts it', () => {
  // A bird on the left, facing right: square shape on a 3:2 base.
  const subject: FrameBox = { x: 0.2, y: 0.35, w: 0.1, h: 0.2 };
  const frame = frameShape({ baseWidth: 6000, baseHeight: 4000, aspect: 1, subject, facing: 'right' })!;
  assert.equal(frame.fit, 'subject');
  assert.ok(holdsBox(frame.rect, subject));
  const across = (subject.x + subject.w / 2 - frame.rect.x0) / (frame.rect.x1 - frame.rect.x0);
  assert.ok(across < 0.5, `room in front: subject at ${across} across`);
  // Facing left: room on the left, so it sits right of the middle (as far as the base frame allows).
  const left = frameShape({ baseWidth: 6000, baseHeight: 4000, aspect: 1, subject: { x: 0.5, y: 0.35, w: 0.1, h: 0.2 }, facing: 'left' })!;
  const leftAcross = (0.55 - left.rect.x0) / (left.rect.x1 - left.rect.x0);
  close(leftAcross, 2 / 3, 0.01, 'right third');
});

test('headroom: a subject near the top keeps room above it', () => {
  const subject: FrameBox = { x: 0.45, y: 0.2, w: 0.1, h: 0.1 };
  // A 16:9 shape on a 2:3 upright base: room to slide up and down.
  const frame = frameShape({ baseWidth: 4000, baseHeight: 6000, aspect: 16 / 9, subject })!;
  const h = frame.rect.y1 - frame.rect.y0;
  assert.ok((subject.y - frame.rect.y0) / h >= 0.1 - 1e-6, `headroom ${(subject.y - frame.rect.y0) / h}`);
  assert.ok(holdsBox(frame.rect, subject));
});

test('randomised: a subject that fits is never cut; one that cannot fit is said to be cut', () => {
  const random = rng(42);
  const aspects = [4 / 5, 1, 9 / 16, 16 / 9, 3 / 2, 1.91, 210 / 297];
  for (let i = 0; i < 2000; i += 1) {
    const w = 0.02 + random() * 0.9, h = 0.02 + random() * 0.9;
    const subject = { x: random() * (1 - w), y: random() * (1 - h), w, h };
    const aspect = aspects[i % aspects.length];
    const baseWidth = 2000 + Math.floor(random() * 6000), baseHeight = 2000 + Math.floor(random() * 6000);
    const frame = frameShape({ baseWidth, baseHeight, aspect, subject, facing: random() < 0.3 ? 'left' : random() < 0.5 ? 'right' : null })!;
    const r = frame.rect;
    assert.ok(r.x0 >= -1e-9 && r.y0 >= -1e-9 && r.x1 <= 1 + 1e-6 && r.y1 <= 1 + 1e-6, `inside the base ${JSON.stringify(r)}`);
    close((r.x1 - r.x0) * baseWidth / ((r.y1 - r.y0) * baseHeight), aspect, 1e-3, 'aspect kept');
    if (frame.fit !== 'cut') assert.ok(holdsBox(r, subject), `fit ${frame.fit} but cut: ${JSON.stringify({ subject, r, aspect })}`);
    const share = Math.min(1, aspect / (baseWidth / baseHeight)), shareH = Math.min(1, (baseWidth / baseHeight) / aspect);
    if (w <= share && h <= shareH) assert.notEqual(frame.fit, 'cut', 'a subject that fits is never called cut');
  }
});

test('a dragged shape stays inside the base, says when the subject is cut, and zoom never leaves the base', () => {
  const subject: FrameBox = { x: 0.1, y: 0.4, w: 0.2, h: 0.2 };
  const moved = frameShape({ baseWidth: 6000, baseHeight: 4000, aspect: 1, subject, override: { cx: 5, cy: -2 } })!;
  assert.equal(moved.rect.x1, 1); assert.equal(moved.rect.y0, 0);
  assert.equal(moved.fit, 'moved-cut');
  const zoomed = frameShape({ baseWidth: 6000, baseHeight: 4000, aspect: 1, subject, override: { cx: 0.2, cy: 0.5, zoom: 2 } })!;
  assert.equal(zoomed.fit, 'moved');
  close(zoomed.rect.y1 - zoomed.rect.y0, 0.5, 1e-6, 'half height at zoom 2');
});

test('shape pixels are whole, inside the base, never larger than it', () => {
  const px = shapePixels(5999, 4001, { x0: 0.1, y0: 0, x1: 0.9, y1: 1 });
  assert.ok(px.x + px.width <= 5999 && px.y + px.height <= 4001 && px.height === 4001);
  assert.deepEqual(basePixels(W, H, { ...DEFAULT_FRAMING, turns: 1 }), { width: 4000, height: 6000 });
  const on = shapeOnPicture({ x0: 0.1, y0: 0.1, x1: 0.5, y1: 0.9 }, { x0: 0.5, y0: 0, x1: 1, y1: 0.5 });
  assert.deepEqual(on, { x0: 0.30000000000000004, y0: 0.1, x1: 0.5, y1: 0.5 });
});

test('words never mention eyes', () => {
  for (const words of Object.values(SHAPE_FIT_WORDS_EN)) assert.doesNotMatch(words, /\beyes?\b/i);
});

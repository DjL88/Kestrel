import assert from 'node:assert/strict';
import test from 'node:test';
import { FRAME_MARGIN, frameFormat, largestFrame, subjectFits } from './formatFraming';

const W = 6000, H = 4000; // a 3:2 landscape frame
type Box = { x0: number; y0: number; x1: number; y1: number };
const shapeOf = (rect: Box, w = W, h = H) => ((rect.x1 - rect.x0) * w) / ((rect.y1 - rect.y0) * h);
const holds = (rect: Box, box: Box) => rect.x0 <= box.x0 + 1e-9 && rect.y0 <= box.y0 + 1e-9 && rect.x1 >= box.x1 - 1e-9 && rect.y1 >= box.y1 - 1e-9;
const inside = (rect: Box) => rect.x0 >= -1e-9 && rect.y0 >= -1e-9 && rect.x1 <= 1 + 1e-9 && rect.y1 <= 1 + 1e-9;

// The shapes people tick: 4:5, square, a 9:16 story, 16:9 widescreen, 3:2 print.
const SHAPES = { portrait: 1080 / 1350, square: 1, story: 1080 / 1920, wide: 1920 / 1080, print: 3 / 2 };

test('a small subject is held, whole and with room, by every shape, each inside the picture and of its own shape', () => {
  const bird = { x0: 0.55, y0: 0.38, x1: 0.67, y1: 0.58 };
  for (const [name, aspect] of Object.entries(SHAPES)) {
    const frame = frameFormat({ width: W, height: H, aspect, subject: bird });
    assert.ok(frame, name);
    assert.equal(frame.fit, 'held', name);
    assert.ok(frame.rect, name);
    assert.ok(Math.abs(shapeOf(frame.rect) - aspect) < 1e-6, `${name} keeps its shape in pixels`);
    assert.ok(holds(frame.rect, bird), `${name} holds the whole subject`);
    assert.ok(inside(frame.rect), `${name} stays inside the picture`);
  }
});

test('a subject wider than a shape can show is centred in the largest frame and reported as cut, never hidden', () => {
  // An aircraft across the frame: fine for 16:9 and 3:2, too wide for a 9:16 story (31% of the width) or a 4:5 post.
  const jet = { x0: 0.15, y0: 0.4, x1: 0.85, y1: 0.6 };
  assert.equal(frameFormat({ width: W, height: H, aspect: SHAPES.wide, subject: jet })?.fit, 'held');
  assert.equal(frameFormat({ width: W, height: H, aspect: SHAPES.print, subject: jet })?.fit, 'held');
  for (const aspect of [SHAPES.story, SHAPES.portrait, SHAPES.square]) {
    const frame = frameFormat({ width: W, height: H, aspect, subject: jet });
    assert.equal(frame?.fit, 'cut');
    assert.ok(frame?.rect && inside(frame.rect));
    assert.ok(Math.abs(shapeOf(frame.rect) - aspect) < 1e-6);
    // Centred on the subject: as much is lost on one side as on the other.
    const middle = (frame.rect.x0 + frame.rect.x1) / 2;
    assert.ok(Math.abs(middle - 0.5) < 1e-9, 'the frame sits on the middle of the subject');
    // And it is the largest frame of that shape, so as little as possible is lost.
    assert.ok(Math.abs((frame.rect.y1 - frame.rect.y0) - largestFrame(W / H, aspect).h) < 1e-9);
  }
});

test('a subject that only just fits is held without the usual room, and said to be tight', () => {
  // A 4:5 frame in a 3:2 picture is 53.3% of the width. A subject 50% wide is inside it, with under 6% to spare.
  const wide = { x0: 0.25, y0: 0.35, x1: 0.75, y1: 0.65 };
  assert.equal(subjectFits(wide, W / H, SHAPES.portrait), false);
  assert.equal(subjectFits(wide, W / H, SHAPES.portrait, 0), true);
  const frame = frameFormat({ width: W, height: H, aspect: SHAPES.portrait, subject: wide });
  assert.equal(frame?.fit, 'tight');
  assert.ok(frame?.rect && holds(frame.rect, wide), 'still the whole subject');
  assert.ok(FRAME_MARGIN > 0 && FRAME_MARGIN < 0.2);
});

test('a subject by the edge is still held, and the frame never leaves the picture', () => {
  for (const edge of [{ x0: 0.0, y0: 0.4, x1: 0.12, y1: 0.6 }, { x0: 0.88, y0: 0.02, x1: 1, y1: 0.2 }, { x0: 0.4, y0: 0.85, x1: 0.6, y1: 1 }]) {
    for (const [name, aspect] of Object.entries(SHAPES)) {
      const frame = frameFormat({ width: W, height: H, aspect, subject: edge });
      assert.ok(frame?.rect, name);
      assert.ok(inside(frame.rect), `${name} inside`);
      assert.ok(holds(frame.rect, edge), `${name} holds the subject at the edge`);
      assert.notEqual(frame.fit, 'cut');
    }
  }
});

test('with no subject, or a box that is not one, nothing is guessed: the format keeps its own middle', () => {
  assert.deepEqual(frameFormat({ width: W, height: H, aspect: SHAPES.story }), { rect: null, fit: 'none' });
  assert.deepEqual(frameFormat({ width: W, height: H, aspect: SHAPES.story, subject: null }), { rect: null, fit: 'none' });
  assert.deepEqual(frameFormat({ width: W, height: H, aspect: 1, subject: { x0: 0.5, y0: 0.5, x1: 0.4, y1: 0.6 } }), { rect: null, fit: 'none' });
  assert.deepEqual(frameFormat({ width: W, height: H, aspect: 1, subject: { x0: -0.2, y0: 0.1, x1: 0.4, y1: 0.6 } }), { rect: null, fit: 'none' });
  assert.deepEqual(frameFormat({ width: W, height: H, aspect: 1, subject: { x0: Number.NaN, y0: 0, x1: 1, y1: 1 } }), { rect: null, fit: 'none' });
});

test('a picture or a shape with no usable size gives nothing to do', () => {
  const bird = { x0: 0.4, y0: 0.4, x1: 0.6, y1: 0.6 };
  assert.equal(frameFormat({ width: 0, height: H, aspect: 1, subject: bird }), null);
  assert.equal(frameFormat({ width: W, height: Number.NaN, aspect: 1, subject: bird }), null);
  assert.equal(frameFormat({ width: W, height: H, aspect: 0, subject: bird }), null);
  assert.equal(frameFormat({ width: W, height: H, aspect: Number.POSITIVE_INFINITY, subject: bird }), null);
});

test('an upright picture works the same way round: a wide shape is the one that cuts a tall subject', () => {
  const heron = { x0: 0.3, y0: 0.08, x1: 0.7, y1: 0.92 };
  assert.equal(frameFormat({ width: 4000, height: 6000, aspect: SHAPES.story, subject: heron })?.fit, 'held');
  const wide = frameFormat({ width: 4000, height: 6000, aspect: SHAPES.wide, subject: heron });
  assert.equal(wide?.fit, 'cut');
  assert.ok(wide?.rect && Math.abs(shapeOf(wide.rect, 4000, 6000) - SHAPES.wide) < 1e-6);
  assert.ok(Math.abs((wide.rect.y0 + wide.rect.y1) / 2 - 0.5) < 1e-9);
});

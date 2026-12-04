import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_FRAMING } from '../../core/photoFraming';
import { savedFrameRect } from './adjustLogic';

const near = (a: number, b: number, eps = 0.002) => assert.ok(Math.abs(a - b) <= eps, `${a} is not near ${b}`);

test('savedFrameRect: null with no frame, the whole photo, or no size', () => {
  assert.equal(savedFrameRect(null, 1200, 800), null);
  assert.equal(savedFrameRect(DEFAULT_FRAMING, 1200, 800), null);
  assert.equal(savedFrameRect({ ...DEFAULT_FRAMING, ratio: 0.8 }, 0, 0), null);
});

test('savedFrameRect: a 4:5 frame inside a 3:2 photo is centred and full height', () => {
  const r = savedFrameRect({ ...DEFAULT_FRAMING, ratio: 0.8 }, 1200, 800)!;
  near(r.y0, 0);
  near(r.y1, 1);
  near((r.x1 - r.x0) * 1200, 640, 1);
  near((r.x0 + r.x1) / 2, 0.5);
});

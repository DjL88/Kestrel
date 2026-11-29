import test from 'node:test';
import assert from 'node:assert/strict';
import { answerSubjectStep, answerTransfer, type SubjectStepRequest } from './subjectStepsAnswer.ts';
import { findEye, lumaOf } from '../core/eyeFinder.ts';
import { SUBJECT_MODEL, toGrid } from '../core/subjectModel.ts';
import { detailStep, outlineStep, standInMapStep } from '../core/subjectSteps.ts';
import { cropWeights, eyeInCrop } from '../core/eyeCrop.ts';
import { padBox } from '../v2/engineClient/eyeZoom.ts';

// What the subject steps worker answers must be exactly what the page worked out before the steps moved there.
// `viaWorker` passes the request and the answer through structured cloning with their buffers transferred, as
// postMessage does, so the test sees what the page would receive.

const SIZE = SUBJECT_MODEL.inputSize;

function viaWorker<R extends SubjectStepRequest>(request: R) {
  const buffers = [...new Set([('rgba' in request ? request.rgba.buffer : null), ('map' in request ? request.map.buffer : null)])]
    .filter((b): b is ArrayBuffer => b instanceof ArrayBuffer);
  const arrived = structuredClone(request, { transfer: buffers });
  const answer = answerSubjectStep(arrived);
  return structuredClone(answer, { transfer: answerTransfer(answer) as ArrayBuffer[] });
}

/** A bird-ish synthetic photo: pale sky, a grey body, a dark eye with a catchlight. */
function bird(width: number, height: number) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    const body = ((x - width * 0.6) / (width * 0.25)) ** 2 + ((y - height * 0.55) / (height * 0.22)) ** 2 <= 1;
    const eye = Math.hypot(x - width * 0.75, y - height * 0.45) <= Math.max(2, width * 0.012);
    const glint = Math.hypot(x - width * 0.745, y - height * 0.445) <= Math.max(1, width * 0.003);
    const v = glint ? 245 : eye ? 20 : body ? 140 + 8 * Math.sin(x * 0.7) * Math.cos(y * 0.5) : 215;
    rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = body || eye ? v : 235; rgba[i + 3] = 255;
  }
  return rgba;
}

/** The body's outline grid, as the detector stores it. */
function bodyGrid(gw: number, gh: number) {
  let bytes = '';
  for (let y = 0; y < gh; y += 1) for (let x = 0; x < gw; x += 1) {
    bytes += String.fromCharCode((((x + 0.5) / gw - 0.6) / 0.25) ** 2 + (((y + 0.5) / gh - 0.55) / 0.22) ** 2 <= 1 ? 255 : 0);
  }
  return { w: gw, h: gh, data: btoa(bytes) };
}

test('the stand-in map arrives from the worker exactly as the page made it', () => {
  const rgba = bird(SIZE, SIZE);
  const expected = standInMapStep(rgba, SIZE);
  const answer = viaWorker({ type: 'standInMap', rgba: rgba.slice(), size: SIZE });
  assert.ok(answer instanceof Float32Array);
  assert.deepEqual(answer, expected);
});

test('the outline and the fine detail arrive from the worker exactly as the page made them', () => {
  const map = standInMapStep(bird(SIZE, SIZE), SIZE);
  assert.deepEqual(viaWorker({ type: 'outline', map: map.slice(), size: SIZE, w: 128, h: 192, maxCoverage: 0.98 }), outlineStep(map, SIZE, 128, 192, 0.98));
  assert.deepEqual(viaWorker({ type: 'outline', map: map.slice(), size: SIZE, w: 192, h: 128 }), outlineStep(map, SIZE, 192, 128));
  const rgba = bird(384, 256);
  assert.deepEqual(viaWorker({ type: 'detail', map: map.slice(), size: SIZE, rgba: rgba.slice(), w: 384, h: 256 }), detailStep(map, SIZE, rgba, 384, 256));
});

test('the eye in a crop is the one the page found before (brightness, subject weights, then the eye finder)', () => {
  const width = 600, height = 400;
  const rgba = bird(width, height);
  const region = padBox({ x: 0.35, y: 0.33, width: 0.5, height: 0.44 }, 0.12);
  for (const grid of [bodyGrid(120, 80), null]) {
    // What zoomTargets.ts did inline before.
    const luma = lumaOf(rgba, width, height);
    const weights = grid ? cropWeights(grid, region, width, height) : null;
    const before = { eye: findEye({ luma, subject: weights, width, height }), weighted: weights !== null };
    assert.deepEqual(eyeInCrop(luma, width, height, grid, region), before);
    assert.deepEqual(viaWorker({ type: 'eye', rgba: rgba.slice(), width, height, grid, region }), before);
    if (grid) assert.ok(before.eye, 'the synthetic eye is found');
  }
});

test('a grid the worker made is the grid the page would have made', () => {
  const map = standInMapStep(bird(SIZE, SIZE), SIZE);
  const answer = viaWorker({ type: 'outline', map: map.slice(), size: SIZE, w: 96, h: 64 });
  assert.equal(answer.grid.data, toGrid(map, SIZE, 96, 64).data);
});

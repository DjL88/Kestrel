import assert from 'node:assert/strict';
import test from 'node:test';
import { frameForInstagram, groupForExport, INSTAGRAM_PORTRAIT_ID, INSTAGRAM_SQUARE_ID, instagramRequest } from './instagramReady.ts';
import { applyFormats, ORIGINAL_FORMAT_ID } from './formatOps.ts';
import { readCrops } from './cropOps.ts';
import { readFormatHistory } from './formatHistory.ts';
import { planExport } from './exportOps.ts';
import { createDefaultSizes } from '../ui/stub.ts';
import type { PhotoFrame } from '../../core/types';

const defaults = createDefaultSizes();
const frame = (over: Partial<PhotoFrame> = {}): PhotoFrame => ({ id: 'p1', filename: 'robin.NEF', stableKey: 'k1', sequenceIndex: 0, ...over } as PhotoFrame);
const picture = { width: 6000, height: 4000 };
const bird = { x0: 0.55, y0: 0.35, x1: 0.72, y1: 0.6 };

test('a small subject switches on the 4:5 Instagram format and frames it round the subject, in the stored fields the canvas and export read', () => {
  const made = frameForInstagram(frame(), defaults, picture, bird, 1000);
  assert.ok(made);
  assert.equal(made.sizeId, INSTAGRAM_PORTRAIT_ID);
  assert.equal(made.keptOwnCrop, false);
  assert.equal(made.maxLongestEdgePx, undefined);
  const size = applyFormats(defaults, made.frame.formats, picture).find((entry) => entry.id === INSTAGRAM_PORTRAIT_ID);
  assert.equal(size?.enabled, true, 'the format is switched on for this photo');
  const crop = readCrops(made.frame.sizeCrops)[INSTAGRAM_PORTRAIT_ID];
  assert.ok(crop && crop.zoom >= 1, 'a crop was stored');
  assert.ok(readFormatHistory(made.frame.formatHistory).events.length >= 1, 'the change is in the format history');
  // The export plan picks it up with nothing else to press.
  const plan = planExport(instagramRequest(['p1'], made.sizeId, 'local-individual'), [made.frame], defaults);
  assert.ok('jobs' in plan, 'error' in plan ? plan.error : '');
  assert.equal(plan.jobs.length, 1);
  assert.deepEqual([plan.jobs[0].size.width, plan.jobs[0].size.height], [1080, 1350]);
  assert.equal(plan.jobs[0].format.format, 'jpeg');
  assert.ok((plan.jobs[0].format.outputSharpen ?? 0) > 0);
  assert.deepEqual(plan.jobs[0].crop, crop);
});

test('the person\'s own Instagram framing is kept, and running it twice changes nothing more', () => {
  const first = frameForInstagram(frame(), defaults, picture, bird, 1000)!;
  const again = frameForInstagram(first.frame, defaults, picture, bird, 2000)!;
  assert.equal(again.keptOwnCrop, true);
  assert.equal(again.frame, first.frame, 'nothing is rewritten');
  const mine = { ...first.frame, sizeCrops: { [INSTAGRAM_PORTRAIT_ID]: { ...readCrops(first.frame.sizeCrops)[INSTAGRAM_PORTRAIT_ID], zoom: 2.5, panX: 10 } } };
  const kept = frameForInstagram(mine as PhotoFrame, defaults, picture, bird, 3000)!;
  assert.equal(kept.keptOwnCrop, true);
  assert.equal(readCrops(kept.frame.sizeCrops)[INSTAGRAM_PORTRAIT_ID].zoom, 2.5);
});

test('a wide subject gets the square format; one too wide for that keeps the whole picture at 1080 across', () => {
  const square = frameForInstagram(frame(), defaults, picture, { x0: 0.25, y0: 0.3, x1: 0.75, y1: 0.7 }, 1)!;
  assert.equal(square.sizeId, INSTAGRAM_SQUARE_ID);
  const whole = frameForInstagram(frame(), defaults, picture, { x0: 0.1, y0: 0.35, x1: 0.9, y1: 0.65 }, 1)!;
  assert.equal(whole.sizeId, ORIGINAL_FORMAT_ID);
  assert.equal(whole.maxLongestEdgePx, 1080);
  assert.equal(whole.frame.sizeCrops, undefined, 'the whole picture is not cropped');
  const none = frameForInstagram(frame(), defaults, picture, null, 1)!;
  assert.equal(none.sizeId, ORIGINAL_FORMAT_ID);
  assert.equal(none.plan.reason, 'no-subject');
  // The Original, held to 1080 pixels: 6000 x 4000 comes out 1080 x 720.
  const plan = planExport(instagramRequest(['p1'], none.sizeId, 'local-individual', none.maxLongestEdgePx), [{ ...none.frame, exif: { width: 6000, height: 4000 } }], defaults);
  assert.ok('jobs' in plan, 'error' in plan ? plan.error : '');
  assert.deepEqual([plan.jobs[0].size.width, plan.jobs[0].size.height], [1080, 720]);
});

test('photos are grouped by the format they are saved in, one export for each', () => {
  const groups = groupForExport([
    { photoId: 'a', sizeId: INSTAGRAM_PORTRAIT_ID }, { photoId: 'b', sizeId: ORIGINAL_FORMAT_ID, maxLongestEdgePx: 1080 },
    { photoId: 'c', sizeId: INSTAGRAM_PORTRAIT_ID }, { photoId: 'd', sizeId: ORIGINAL_FORMAT_ID, maxLongestEdgePx: 1440 },
  ]);
  assert.deepEqual(groups.map((group) => group.photoIds), [['a', 'c'], ['b'], ['d']]);
  assert.equal(groups[1].maxLongestEdgePx, 1080);
});

test('a picture with no usable size gives nothing to do', () => {
  assert.equal(frameForInstagram(frame(), defaults, { width: 0, height: 0 }, bird, 1), null);
});

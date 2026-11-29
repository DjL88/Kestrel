import assert from 'node:assert/strict';
import test from 'node:test';
import { frameTickedFormats, shownRect, tickedFormats } from './tickedFormats.ts';
import { cropPatchForRect, patchCrop, readCrops } from './cropOps.ts';
import { readFormatHistory } from './formatHistory.ts';
import { addFormat, newCustomId, toggleFormat } from './formatOps.ts';
import { setSplitFrameCount } from './formatSplitOps.ts';
import { planExport } from './exportOps.ts';
import { instagramRequest } from './instagramReady.ts';
import { createDefaultSizes } from '../ui/stub.ts';
import type { PhotoFrame } from '../../core/types';

const defaults = createDefaultSizes();
const picture = { width: 6000, height: 4000 };
const bird = { x0: 0.55, y0: 0.38, x1: 0.67, y1: 0.58 };
const frame = (over: Partial<PhotoFrame> = {}): PhotoFrame => ({ id: 'p1', filename: 'robin.NEF', stableKey: 'k1', sequenceIndex: 0, exif: { width: 6000, height: 4000 }, ...over } as PhotoFrame);
/** A photo with these built-in formats ticked, as the Formats panel stores them. */
const ticking = (...ids: string[]): PhotoFrame => frame({ formats: ids.reduce<unknown>((set, id) => toggleFormat(set, id, false), undefined) });
const holds = (rect: { x0: number; y0: number; x1: number; y1: number }, box: typeof bird) =>
  rect.x0 <= box.x0 + 1e-6 && rect.y0 <= box.y0 + 1e-6 && rect.x1 >= box.x1 - 1e-6 && rect.y1 >= box.y1 - 1e-6;

test('a photo with nothing ticked but Original has no ticked formats, and there is nothing to frame', () => {
  assert.deepEqual(tickedFormats(frame(), defaults), []);
  assert.equal(frameTickedFormats(frame(), defaults, picture, bird, 1), null);
  assert.deepEqual(tickedFormats(ticking('ig-story', 'yt-wide'), defaults).map((size) => size.id), ['ig-story', 'yt-wide']);
  // The video format is not a photo format, and a format switched off again is not ticked.
  assert.deepEqual(tickedFormats(ticking('video-zoom'), defaults), []);
  assert.deepEqual(tickedFormats(frame({ formats: toggleFormat(toggleFormat(undefined, 'ig-square', false), 'ig-square', false) }), defaults), []);
});

test('every ticked format is framed round the subject, in the stored crop the canvas and the export read', () => {
  const photo = ticking('ig-portrait', 'ig-square', 'ig-story', 'yt-wide');
  const made = frameTickedFormats(photo, defaults, picture, bird, 1000);
  assert.ok(made);
  assert.deepEqual(made.formats.map((item) => [item.sizeId, item.outcome]), [['ig-portrait', 'held'], ['ig-square', 'held'], ['ig-story', 'held'], ['yt-wide', 'held']]);
  assert.equal(made.formats[2].label, 'Instagram / TikTok Story');
  const crops = readCrops(made.frame.sizeCrops);
  for (const size of tickedFormats(photo, defaults)) {
    const shown = shownRect(crops[size.id], picture.width / picture.height, size.width / size.height);
    assert.ok(holds(shown, bird), `${size.id} shows the whole bird`);
    assert.ok(shown.x0 >= -1e-6 && shown.y0 >= -1e-6 && shown.x1 <= 1 + 1e-6 && shown.y1 <= 1 + 1e-6, `${size.id} stays inside the picture`);
  }
  assert.equal(readFormatHistory(made.frame.formatHistory).events.length, 4, 'each framing is a step in the format history');
  // Formats and the edit are untouched: nothing was switched on or off.
  assert.equal(made.frame.formats, photo.formats);
  assert.equal(made.frame.edit, photo.edit);
  // One export carries all four, each at its own size, and not the Original the photo also has.
  const plan = planExport(instagramRequest([{ photoId: 'p1', sizeIds: made.formats.map((item) => item.sizeId) }], 'local-individual'), [made.frame], defaults);
  assert.ok('jobs' in plan, 'error' in plan ? plan.error : '');
  assert.deepEqual(plan.jobs.map((job) => [job.format.id, job.size.width, job.size.height]),
    [['ig-portrait', 1080, 1350], ['ig-square', 1080, 1080], ['ig-story', 1080, 1920], ['yt-wide', 1920, 1080]]);
  for (const job of plan.jobs) assert.deepEqual(job.crop, crops[job.format.id]);
});

test('a format the subject cannot fit is framed on its middle and reported, and the others are still held', () => {
  // An aircraft across the top of the frame: fine in 16:9 once the frame moves up, far too wide for a 9:16 story.
  const jet = { x0: 0.15, y0: 0.06, x1: 0.85, y1: 0.26 };
  const made = frameTickedFormats(ticking('ig-story', 'yt-wide'), defaults, picture, jet, 1)!;
  assert.deepEqual(made.formats.map((item) => item.outcome), ['cut', 'held']);
  // The story's largest frame already sits on the subject's middle, so there was nothing to store for it.
  assert.equal(readCrops(made.frame.sizeCrops)['ig-story'], undefined);
  const wide = readCrops(made.frame.sizeCrops)['yt-wide'];
  assert.ok(wide, 'the wide format was moved to hold it');
  assert.ok(holds(shownRect(wide, 1.5, 1920 / 1080), jet));
});

test('a framing a format already has is kept, so a second run changes nothing', () => {
  const first = frameTickedFormats(ticking('ig-portrait', 'ig-story'), defaults, picture, bird, 1000)!;
  const again = frameTickedFormats(first.frame, defaults, picture, bird, 2000)!;
  assert.deepEqual(again.formats.map((item) => item.outcome), ['kept', 'kept']);
  assert.equal(again.frame, first.frame, 'nothing is rewritten');
  // The person's own crop of one format is kept while the other is framed.
  const mine = { ...ticking('ig-portrait', 'ig-story'), sizeCrops: { 'ig-story': patchCrop(undefined, { zoom: 2.2, panX: 12 }) } } as PhotoFrame;
  const kept = frameTickedFormats(mine, defaults, picture, bird, 3000)!;
  assert.deepEqual(kept.formats.map((item) => item.outcome), ['held', 'kept']);
  assert.equal(readCrops(kept.frame.sizeCrops)['ig-story'].zoom, 2.2);
});

test('with no subject nothing is guessed: every ticked format keeps its middle and nothing is stored', () => {
  const photo = ticking('ig-portrait', 'x-feed');
  const made = frameTickedFormats(photo, defaults, picture, null, 1)!;
  assert.deepEqual(made.formats.map((item) => item.outcome), ['none', 'none']);
  assert.equal(made.frame, photo);
});

test('custom formats are framed like built-in ones, and a split format is left exactly as it is', () => {
  const customId = newCustomId('clubsite');
  const custom = addFormat(toggleFormat(undefined, 'yt-wide', false), 'Club site', 2000, 2500, customId);
  assert.ok(custom);
  const photo = frame({ formats: custom, formatSplits: setSplitFrameCount(undefined, 'yt-wide', 3) });
  const made = frameTickedFormats(photo, defaults, picture, bird, 1)!;
  assert.deepEqual(made.formats.map((item) => [item.sizeId, item.outcome]), [['yt-wide', 'split'], [customId, 'held']]);
  assert.equal(readCrops(made.frame.sizeCrops)['yt-wide'], undefined);
  assert.ok(holds(shownRect(readCrops(made.frame.sizeCrops)[customId], 1.5, 0.8), bird));
});

test('shownRect is the reverse of the crop patch, and a framing is only called held when the stored crop holds the subject', () => {
  const rect = { x0: 0.5, y0: 0.2, x1: 0.5 + 0.3, y1: 0.2 + 0.3 * 1.5 / 0.8 };
  const patch = cropPatchForRect(rect, 1.5, 0.8)!;
  const back = shownRect(patchCrop(undefined, patch), 1.5, 0.8);
  for (const key of ['x0', 'y0', 'x1', 'y1'] as const) assert.ok(Math.abs(back[key] - rect[key]) < 1e-9, key);
  // A 12:1 panorama with a story ticked: the subject is far to one side, further than a stored crop can pan (400%).
  const strip = { width: 12000, height: 1000 };
  const far = { x0: 0.955, y0: 0.2, x1: 0.985, y1: 0.8 };
  const made = frameTickedFormats(ticking('ig-story'), defaults, strip, far, 1)!;
  const shown = shownRect(readCrops(made.frame.sizeCrops)['ig-story'], 12, 1080 / 1920);
  assert.equal(made.formats[0].outcome, holds(shown, far) ? 'held' : 'cut');
  assert.equal(made.formats[0].outcome, 'cut', 'the stored frame falls short of the subject, and that is said');
});

test('a picture with no usable size gives nothing to do', () => {
  assert.equal(frameTickedFormats(ticking('ig-square'), defaults, { width: 0, height: 0 }, bird, 1), null);
});

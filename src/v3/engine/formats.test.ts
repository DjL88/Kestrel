import assert from 'node:assert/strict';
import test from 'node:test';
import type { V3Box, V3FormatId } from '../contract';
import { exportFormatsOf } from './export';
import { cleanFormats, formatFileName, formatSpec, holdFor, planFormat, planFormats, V3_FORMATS, V3_FORMAT_IDS, type V3Hold } from './formats';
import { outputPicture, renderFormats } from './formatsRender';
import { exportFileName } from './helpers';
import type { Rgb16Image } from '../../core/master16';

const SHAPED: V3FormatId[] = ['ig45', 'ig11', 'story', 'r32', 'r169'];
const none: V3Hold = { subject: null, focus: null };
const box = (x: number, y: number, w: number, h: number): V3Box => ({ x, y, w, h });

/** The subject's whole pixels lie inside the file's rectangle. */
function holds(rect: { x: number; y: number; width: number; height: number }, subject: V3Box, W: number, H: number) {
  return rect.x <= Math.floor(subject.x * W) && rect.y <= Math.floor(subject.y * H)
    && rect.x + rect.width >= Math.ceil((subject.x + subject.w) * W) && rect.y + rect.height >= Math.ceil((subject.y + subject.h) * H);
}
const insidePicture = (rect: { x: number; y: number; width: number; height: number }, W: number, H: number) =>
  rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= W && rect.y + rect.height <= H && Number.isInteger(rect.x) && Number.isInteger(rect.width);

test('the subject is kept whole in every shaped format, wherever it sits, and every crop stays inside the picture', () => {
  let seed = 11;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  let cropped = 0, keptWhole = 0;
  for (const [W, H] of [[6048, 4024], [4024, 6048], [8256, 5504], [1000, 1000], [5568, 3712]]) {
    for (let i = 0; i < 300; i += 1) {
      const w = 0.01 + next() * 0.9, h = 0.01 + next() * 0.9;
      const subject = box(next() * (1 - w), next() * (1 - h), w, h);
      for (const id of SHAPED) {
        const plan = planFormat(formatSpec(id)!, W, H, { subject, focus: null });
        assert.ok(plan, `${id} on ${W}x${H}`);
        assert.ok(insidePicture(plan.rect, W, H), `${id} inside ${JSON.stringify(plan.rect)}`);
        assert.ok(holds(plan.rect, subject, W, H), `${id} on ${W}x${H} cuts ${JSON.stringify(subject)}: ${JSON.stringify(plan.rect)} (${plan.fit})`);
        assert.ok(plan.width <= plan.rect.width && plan.height <= plan.rect.height, 'never enlarged');
        if (plan.fit === 'kept-whole') { keptWhole += 1; assert.deepEqual(plan.rect, { x: 0, y: 0, width: W, height: H }); }
        else { cropped += 1; assert.ok(plan.fit === 'subject' || plan.fit === 'tight', plan.fit); }
      }
    }
  }
  assert.ok(cropped > 1000 && keptWhole > 100, `both cases met (${cropped} cropped, ${keptWhole} kept whole)`);
});

test('a cropped format has its own shape and size: 4:5 is 1080 × 1350, a story 1080 × 1920, 16:9 1920 × 1080', () => {
  const bird = box(0.55, 0.4, 0.1, 0.15);
  const W = 6048, H = 4024;
  const want: Record<string, [number, number]> = { ig45: [1080, 1350], ig11: [1080, 1080], story: [1080, 1920], r32: [2048, 1365], r169: [1920, 1080] };
  for (const id of SHAPED) {
    const plan = planFormat(formatSpec(id)!, W, H, { subject: bird, focus: null })!;
    assert.equal(plan.fit, 'subject', id);
    assert.deepEqual([plan.width, plan.height], want[id], id);
    assert.ok(Math.abs(plan.rect.width / plan.rect.height - want[id][0] / want[id][1]) < 0.003, `${id} keeps its shape`);
    assert.equal(plan.sharpen, true, `${id} is made much smaller, so sharpened for a screen`);
  }
});

test('3:2 turns for an upright photo; 16:9 stays wide', () => {
  const r32 = planFormat(formatSpec('r32')!, 4024, 6048, none)!;
  assert.deepEqual([r32.width, r32.height], [1365, 2048]);
  const r169 = planFormat(formatSpec('r169')!, 4024, 6048, none)!;
  assert.deepEqual([r169.width, r169.height], [1920, 1080]);
});

test('a subject larger than a shape can show is never cut: that file keeps the whole picture and says so', () => {
  // An aircraft right across a 3:2 frame: fine at 16:9, too wide for a 9:16 story or a 4:5 post.
  const jet = box(0.1, 0.4, 0.8, 0.2);
  const story = planFormat(formatSpec('story')!, 6000, 4000, { subject: jet, focus: null })!;
  assert.equal(story.fit, 'kept-whole');
  assert.deepEqual(story.rect, { x: 0, y: 0, width: 6000, height: 4000 });
  assert.deepEqual([story.width, story.height], [1080, 720], 'the whole picture, fitted inside the story size');
  assert.equal(planFormat(formatSpec('r169')!, 6000, 4000, { subject: jet, focus: null })!.fit, 'subject');
});

test('no subject: the camera AF box is only slid into view, never zoomed on; with neither, the middle', () => {
  const W = 6000, H = 4000;
  const centred = planFormat(formatSpec('ig45')!, W, H, none)!;
  assert.equal(centred.fit, 'centred');
  assert.equal(centred.rect.height, H, 'the largest 4:5 frame');
  assert.ok(Math.abs(centred.rect.x + centred.rect.width / 2 - W / 2) <= 1);

  const af = box(0.85, 0.45, 0.04, 0.06);
  const focus = planFormat(formatSpec('ig45')!, W, H, { subject: null, focus: af })!;
  assert.equal(focus.fit, 'focus');
  assert.equal(focus.rect.height, H, 'still the largest frame: the AF box is a hint, not a subject');
  assert.ok(holds(focus.rect, af, W, H));
  assert.equal(focus.rect.x + focus.rect.width, W, 'slid to the edge it needs');
});

test('a low-confidence subject is not used; bad boxes are no subject', () => {
  const b = box(0.4, 0.4, 0.2, 0.2);
  assert.equal(holdFor({ box: b, confidence: 'low' }, null).subject, null);
  assert.deepEqual(holdFor({ box: b, confidence: 'medium' }, null).subject, b);
  assert.equal(holdFor({ box: box(0.9, 0.4, 0.3, 0.2), confidence: 'high' }, null).subject, null, 'off the picture');
  assert.equal(holdFor(null, box(Number.NaN, 0, 1, 1)).focus, null);
});

test('whole-picture formats: full size untouched, 2048 on the long edge, and never enlarged', () => {
  const full = planFormat(formatSpec('full')!, 6048, 4024, none)!;
  assert.deepEqual([full.width, full.height, full.fit, full.sharpen], [6048, 4024, 'whole', false]);
  const small = planFormat(formatSpec('long2048')!, 6048, 4024, none)!;
  assert.deepEqual([small.width, small.height], [2048, 1363]);
  const tiny = planFormat(formatSpec('long2048')!, 1200, 800, none)!;
  assert.deepEqual([tiny.width, tiny.height, tiny.sharpen], [1200, 800, false]);
  const tinyStory = planFormat(formatSpec('story')!, 1200, 800, none)!;
  assert.ok(tinyStory.width <= tinyStory.rect.width && tinyStory.height === 800, 'a small photo comes out at its own size');
});

test('formats come in the screen order, once each, and an old request still means one whole-picture file', () => {
  assert.deepEqual(cleanFormats(['story', 'nope', 'full', 'story']), ['full', 'story']);
  assert.deepEqual(V3_FORMAT_IDS, V3_FORMATS.map((f) => f.id));
  assert.deepEqual(exportFormatsOf({ longEdge: null }), ['full']);
  assert.deepEqual(exportFormatsOf({ longEdge: 2048 }), ['long2048']);
  assert.deepEqual(exportFormatsOf({ longEdge: null, formats: [] }), ['full']);
  assert.deepEqual(exportFormatsOf({ longEdge: null, formats: ['r169', 'ig45'] }), ['ig45', 'r169']);
  assert.equal(planFormats(['ig45', 'full'], 0, 100, none).length, 0);
});

test('file names: full size as before, each format named by its shape, never twice the same', () => {
  const used = new Set<string>();
  assert.equal(formatFileName('DSC_0001.NEF', 'full', 'jpeg', used), exportFileName('DSC_0001.NEF', 'jpeg', new Set()));
  assert.equal(formatFileName('DSC_0001.NEF', 'ig45', 'jpeg', used), 'DSC_0001-inflight-4x5.jpg');
  assert.equal(formatFileName('DSC_0001.NEF', 'ig11', 'jpeg', used), 'DSC_0001-inflight-1x1.jpg');
  assert.equal(formatFileName('DSC_0001.NEF', 'story', 'jpeg', used), 'DSC_0001-inflight-9x16.jpg');
  assert.equal(formatFileName('DSC_0001.NEF', 'r32', 'tiff16', used, 2048, 1365), 'DSC_0001-inflight-3x2.tif');
  assert.equal(formatFileName('DSC_0002.NEF', 'r32', 'jpeg', used, 1365, 2048), 'DSC_0002-inflight-2x3.jpg');
  assert.equal(formatFileName('DSC_0001.NEF', 'r169', 'jpeg', used), 'DSC_0001-inflight-16x9.jpg');
  assert.equal(formatFileName('DSC_0001.NEF', 'long2048', 'jpeg', used), 'DSC_0001-inflight-2048px.jpg');
  assert.equal(formatFileName('DSC_0001.JPG', 'ig45', 'jpeg', used), 'DSC_0001-inflight-4x5-2.jpg');
  assert.equal(formatFileName('a:b.jpg', 'ig45', 'jpeg', new Set()), 'a_b-inflight-4x5.jpg');
});

const picture = (W: number, H: number, at: (x: number, y: number) => number): Rgb16Image => {
  const data = new Uint16Array(W * H * 3);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data.fill(at(x, y), (y * W + x) * 3, (y * W + x) * 3 + 3);
  return { width: W, height: H, data };
};

test('rendering: one picture in, every format out, the edited picture never changed, no new white or black', async () => {
  // A grey picture with a bright subject (just under white) and a white patch already clipped.
  const W = 600, H = 400;
  const subject = box(0.6, 0.3, 0.1, 0.2);
  const source = picture(W, H, (x, y) => {
    if (x >= 360 && x < 420 && y >= 120 && y < 200) return (x + y) % 7 === 0 ? 65535 : 64000;
    return 20000 + ((x * 37 + y * 11) % 5) * 3000;
  });
  const before = source.data.slice();
  const seen: Rgb16Image[] = [];
  const files = await renderFormats(source, ['full', 'ig45', 'story', 'r169'], { subject, focus: null }, async (out) => {
    seen.push(out);
    return new Blob([String(out.width)]);
  });
  assert.deepEqual(files.map((f) => f.format), ['full', 'ig45', 'story', 'r169']);
  assert.deepEqual(source.data, before, 'the edited picture is not changed');
  assert.equal(seen[0], source, 'full size is the edit itself');
  for (const [index, out] of seen.entries()) {
    assert.equal(out.width, files[index].width);
    let black = 0, white = 0;
    for (const sample of out.data) { if (sample === 0) black += 1; if (sample === 65535) white += 1; }
    assert.equal(black, 0, 'no new black');
    // Only the patch that was already white may be white (made smaller, a fully white pixel needs a fully white area).
    let sourceWhite = 0;
    for (const sample of source.data) if (sample === 65535) sourceWhite += 1;
    assert.ok(white <= sourceWhite, `white ${white} of ${sourceWhite}`);
  }
  await assert.rejects(renderFormats(source, [], none, async () => new Blob()), /msgExportFailed/);
});

test('a screen-size file is made smaller in light: a bright spot keeps more of its brightness than plain averaging', () => {
  const W = 120, H = 120;
  const dark = 25 * 257, bright = 250 * 257;
  const source = picture(W, H, (x, y) => (x >= 58 && x < 61 && y >= 58 && y < 61 ? bright : dark));
  const out = outputPicture(source, { format: 'long2048', rect: { x: 0, y: 0, width: W, height: H }, width: 20, height: 20, fit: 'whole', sharpen: false });
  let peak = 0;
  for (const sample of out.data) peak = Math.max(peak, sample / 257);
  assert.ok(peak > 80, `peak ${peak} of 255`);
});

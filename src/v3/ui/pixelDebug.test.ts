import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containedSize, editSource, pixelAttrs, pixelDebugOn, timingWords, upscaleOf } from './PixelDebug';

test('pixel readout: upscale = CSS long edge × device pixels × zoom / source long edge, to 2 dp', () => {
  // A 512 px thumbnail fitted to 1000 CSS px on a 2× screen is shown 3.91× enlarged.
  assert.equal(upscaleOf({ width: 1000, height: 667 }, { width: 512, height: 341 }, 2, 1), 3.91);
  // The 4000 px exact picture in the same place is shown at half its pixels; zoomed 4× it is enlarged 2×.
  assert.equal(upscaleOf({ width: 1000, height: 667 }, { width: 4000, height: 2667 }, 2, 1), 0.5);
  assert.equal(upscaleOf({ width: 1000, height: 667 }, { width: 4000, height: 2667 }, 2, 4), 2);
  // Portrait: the long edge is the height on both sides.
  assert.equal(upscaleOf({ width: 400, height: 600 }, { width: 800, height: 1200 }, 1, 1), 0.5);
  // Unknown stays unknown: no source size, an empty box or a bad ratio give null, never a made-up number.
  assert.equal(upscaleOf({ width: 1000, height: 667 }, null, 2, 1), null);
  assert.equal(upscaleOf({ width: 0, height: 0 }, { width: 512, height: 341 }, 2, 1), null);
  assert.equal(upscaleOf({ width: 1000, height: 667 }, { width: 512, height: 341 }, Number.NaN, 1), null);
});

test('pixel readout: a contained img (object-fit: contain) is enlarged to fill its box, not capped at its own pixels', () => {
  // The Choose large view: a 512 × 341 thumbnail in a 1100 × 700 box is drawn about 1051 × 700 CSS px.
  const shown = containedSize({ width: 1100, height: 700 }, { width: 512, height: 341 });
  assert.ok(shown);
  assert.ok(Math.abs(shown.width - 1051.03) < 0.01, `width ${shown.width}`);
  assert.equal(shown.height, 700);
  // On a 2× screen that is a real upscale of about 4.1, not the 2.00 a fit capped at 1 would report.
  assert.equal(upscaleOf(shown, { width: 512, height: 341 }, 2, 1), 4.11);
  // A picture larger than its box is shrunk, by the tighter edge.
  assert.deepEqual(containedSize({ width: 500, height: 500 }, { width: 2000, height: 1000 }), { width: 500, height: 250 });
  // Unknown stays unknown.
  assert.equal(containedSize({ width: 0, height: 700 }, { width: 512, height: 341 }), null);
  assert.equal(containedSize({ width: 1100, height: 700 }, null), null);
});

test('pixel readout: which picture is on top, in the order the canvas stacks them', () => {
  const base = { picture: true, after: false, before: false, exact: false, draft: false, tiles: false };
  assert.equal(editSource(base), 'thumb512', 'only the thumbnail while it waits in the queue');
  assert.equal(editSource({ ...base, picture: false }), 'none');
  assert.equal(editSource({ ...base, after: true }), 'afterJpeg');
  assert.equal(editSource({ ...base, after: true, exact: true }), 'exactBitmap');
  assert.equal(editSource({ ...base, after: true, exact: true, draft: true }), 'draft');
  assert.equal(editSource({ ...base, after: true, exact: true, draft: true, tiles: true }), 'tiles');
  // Held for before: the before JPEG, whatever else exists.
  assert.equal(editSource({ ...base, after: true, exact: true, tiles: true, before: true }), 'beforeJpeg');
  assert.equal(editSource({ ...base, before: true }), 'thumb512');
  // The camera's mid preview (or the picture at 2,048 px) is the waiting picture once made, never mistaken for the thumbnail.
  assert.equal(editSource({ ...base, screen: true }), 'screenPreview');
  assert.equal(editSource({ ...base, screen: true, after: true }), 'afterJpeg');
  assert.equal(editSource({ ...base, screen: true, after: true, exact: true }), 'exactBitmap');
});

test('pixel readout: data attributes are always set, empty when unknown', () => {
  assert.deepEqual(pixelAttrs('thumb512', { width: 512, height: 341 }, 3.91), {
    'data-source': 'thumb512', 'data-source-px': '512x341', 'data-upscale': '3.91',
  });
  assert.deepEqual(pixelAttrs('afterJpeg', null, null), { 'data-source': 'afterJpeg', 'data-source-px': '', 'data-upscale': '' });
});

test('pixel readout: the overlay is only on with ?debug=pixels', () => {
  assert.equal(pixelDebugOn(''), false);
  assert.equal(pixelDebugOn('?v3speed=1'), false);
  assert.equal(pixelDebugOn('?debug=pixel'), false);
  assert.equal(pixelDebugOn('?debug=pixels'), true);
  assert.equal(pixelDebugOn('?a=1&debug=pixels&b=2'), true);
});

test('pixel readout: timing in words, queue wait from queued to started', () => {
  assert.deepEqual(timingWords(undefined), []);
  assert.deepEqual(timingWords({ queuedAt: 100 }), []);
  assert.deepEqual(timingWords({ queuedAt: 100, startedAt: 1350.4, developMs: 80.6, analyseMs: 912 }), [
    'Waited 1250 ms', 'Develop 81 ms', 'Analyse 912 ms',
  ]);
});

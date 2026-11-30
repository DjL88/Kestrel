import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLLAGE_TEMPLATE_DEFINITIONS, COLLAGE_TEMPLATE_IDS, captureMonthDay, fillFourSeasons, fillTemplate, seasonOfMonth, suggestSeasonPicks } from './collageTemplates';
import { readCustomLayout } from './collageCustom';
import { framePixelReports, photobookTrimMm } from './collagePixels';

test('every built-in template is a valid custom layout with frames inside the page', () => {
  for (const id of COLLAGE_TEMPLATE_IDS) {
    const filled = fillTemplate(id, []);
    assert.ok(readCustomLayout(filled.layout), id);
    assert.equal(filled.roles.length, COLLAGE_TEMPLATE_DEFINITIONS[id].frames.length);
  }
  assert.equal(COLLAGE_TEMPLATE_DEFINITIONS['staggered-four'].aspect, 0.8);
  assert.deepEqual(fillTemplate('before-after', []).roles, ['before', 'after']);
});

test('filling assigns picks in order and returns any that did not fit', () => {
  const filled = fillTemplate('before-after', ['a', null, 'c']);
  assert.deepEqual(filled.layout.frames.map((f) => f.photoId), ['a', null]);
  assert.deepEqual(filled.emptyFrames, [1]);
  assert.deepEqual(filled.unplaced, ['c']);
});

test('season picks come from capture dates; undated photos stay unknown', () => {
  const s = suggestSeasonPicks([
    { photoId: 'mar', capturedAt: '2025:03:02 08:00:00' },
    { photoId: 'apr', capturedAt: '2025-04-14T10:00:00' },
    { photoId: 'jul', capturedAt: '2024-07-20' },
    { photoId: 'dec', capturedAt: '2023:12:31 23:59:00' },
    { photoId: 'nodate', capturedAt: null },
    { photoId: 'junk', capturedAt: 'yesterday' },
  ]);
  const by = Object.fromEntries(s.seasons.map((x) => [x.season, x]));
  assert.equal(by.spring.photoId, 'apr', 'closest to mid-spring wins');
  assert.deepEqual(by.spring.alternatives, ['mar']);
  assert.equal(by.summer.photoId, 'jul');
  assert.equal(by.autumn.photoId, null);
  assert.equal(by.autumn.reasonKey, 'collage.seasons.noPhotoThisSeason');
  assert.equal(by.winter.photoId, 'dec');
  assert.deepEqual(s.undated, ['nodate', 'junk']);
  assert.deepEqual(fillFourSeasons(s).layout.frames.map((f) => f.photoId), ['apr', 'jul', null, 'dec']);
});

test('southern hemisphere seasons are flipped; dates are read without time-zone shifting', () => {
  assert.equal(seasonOfMonth(1, 'south'), 'summer');
  assert.equal(seasonOfMonth(7, 'south'), 'winter');
  assert.deepEqual(captureMonthDay('2025-12-31T23:30:00-08:00'), { month: 12, day: 31 });
  assert.equal(captureMonthDay('2025-13-01'), null);
});

test('pixel sufficiency: effective ppi per frame, upsizing flagged, unknown stays unknown', () => {
  const trim = photobookTrimMm('20x20cm');
  const frames = [
    { id: 'big', photoId: 'p6000', w: 50, h: 50 },
    { id: 'small', photoId: 'p800', w: 50, h: 50 },
    { id: 'zoomed', photoId: 'p6000', w: 50, h: 50, zoom: 4 },
    { id: 'unknown', photoId: 'missing', w: 50, h: 50 },
    { id: 'empty', photoId: null, w: 50, h: 50 },
  ];
  const sizes: Record<string, { width: number; height: number }> = { p6000: { width: 6000, height: 4000 }, p800: { width: 800, height: 600 } };
  const r = framePixelReports(frames, trim, 300, (id) => sizes[id] ?? null);
  // 100 mm frame = 3.937 in; 4000 px short side → 1016 ppi.
  assert.equal(r[0].status, 'collage.pixels.ok');
  assert.equal(Math.round(r[0].effectivePpi!), 1016);
  assert.deepEqual(r[0].neededPx, { width: 1182, height: 1182 });
  assert.equal(r[1].status, 'collage.pixels.upsized');
  assert.equal(r[1].upsized, true);
  assert.equal(Math.round(r[1].effectivePpi!), 152);
  assert.equal(r[1].upsizeFactor, 1.97);
  assert.equal(r[2].status, 'collage.pixels.upsized', 'zoom uses fewer pixels');
  assert.equal(r[3].status, 'collage.pixels.sourceUnknown');
  assert.equal(r[3].upsized, null);
  assert.equal(r[4].status, 'collage.pixels.empty');
  assert.deepEqual(photobookTrimMm('8x10in', 'landscape'), { width: 254, height: 203.2 });
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { V3Photo } from '../contract';
import { carouselPanels, DEFAULT_CAROUSEL, panelCount, usableMark, type CarouselSettings } from './share/CarouselView';
import type { PhotoBase } from './sharePlan';

const photo = { id: 'a', name: 'Kite.NEF', rating: 0, exif: {}, edit: {} } as unknown as V3Photo;
const base = { width: 6000, height: 4000, subject: null, rect: { x0: 0, y0: 0, x1: 1, y1: 1 } } as unknown as PhotoBase;
const kite = { kind: 'kite', text: '', size: 0.1, opacity: 0.8, at: 'bottom-right' } as const;

test('Carousel › Grid: rows × columns tiles of one photo, touching, every file named with its posting number', () => {
  const settings: CarouselSettings = { ...DEFAULT_CAROUSEL, how: 'grid', rows: 2, cols: 3, shape: '11' };
  const panels = carouselPanels(settings, photo, [photo]);
  assert.equal(panels.length, 6);
  assert.equal(panelCount(settings, [photo]), 6);
  assert.deepEqual(panels.map((p) => p.fileTag), ['grid-post-6', 'grid-post-5', 'grid-post-4', 'grid-post-3', 'grid-post-2', 'grid-post-1']);
  const cuts = panels.map((p) => p.cut(base)!);
  const whole = panels[0].whole(base)!;
  assert.equal(cuts[0].x, whole.x);
  assert.equal(cuts[5].x + cuts[5].width, whole.x + whole.width, 'the last tile ends where the grid ends');
  assert.equal(cuts[3].y, cuts[0].y + cuts[0].height, 'the second row starts where the first ends');
  assert.equal(cuts[0].width, cuts[0].height, '1:1 tiles');
  assert.ok(whole.height <= 4000 && whole.width <= 6000, 'never larger than the photo');
});

test('a one-wide-photo carousel keeps its old file names; the whole is the strip', () => {
  const panels = carouselPanels({ ...DEFAULT_CAROUSEL, panels: 3 }, photo, [photo]);
  assert.deepEqual(panels.map((p) => p.fileTag), ['carousel-1', 'carousel-2', 'carousel-3']);
  const strip = panels[0].whole(base)!;
  assert.equal(panels[2].cut(base)!.x + panels[2].cut(base)!.width, strip.x + strip.width);
});

test('"Add my watermark" carries the Formats watermark to every panel only when it is on and there is one', () => {
  const mark = usableMark(kite, null);
  assert.ok(mark);
  assert.equal(carouselPanels({ ...DEFAULT_CAROUSEL }, photo, [photo], mark)[0].mark, null, 'off by default');
  assert.equal(carouselPanels({ ...DEFAULT_CAROUSEL, mark: true }, photo, [photo], mark).every((p) => p.mark === mark), true);
  assert.equal(usableMark({ ...kite, kind: 'none' }, null), null);
  assert.equal(usableMark({ ...kite, kind: 'image' }, null), null, 'an own logo that is not loaded is not offered');
  assert.equal(usableMark({ ...kite, kind: 'signature', text: '  ' }, null), null);
});

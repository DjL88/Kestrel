import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAROUSEL_ASPECT, movePhoto, planCarousel, stripOffset } from './carouselSplit';

test('a seamless split: panels touch, share one size, keep their shape and never exceed the photo', () => {
  for (const panels of [2, 3, 5, 10]) {
    for (const shape of ['45', '11', '916'] as const) {
      const plan = planCarousel({ width: 8256, height: 2752, panels, panelAspect: CAROUSEL_ASPECT[shape], subject: null })!;
      assert.equal(plan.cuts.length, panels);
      for (let i = 1; i < panels; i += 1) assert.equal(plan.cuts[i].x, plan.cuts[i - 1].x + plan.cuts[i - 1].width, 'no pixel lost or repeated');
      assert.ok(plan.strip.x >= 0 && plan.strip.x + plan.strip.width <= 8256 && plan.strip.y + plan.strip.height <= 2752);
      assert.ok(Math.abs(plan.panelSize.width / plan.panelSize.height - CAROUSEL_ASPECT[shape]) < 0.01, `${panels} × ${shape}`);
      assert.ok(plan.panelSize.width <= 8256 / panels && plan.panelSize.height <= 2752, 'never upsized');
    }
  }
  assert.equal(planCarousel({ width: 0, height: 10, panels: 3, panelAspect: 1, subject: null }), null);
  assert.equal(planCarousel({ width: 100, height: 100, panels: 99, panelAspect: 1, subject: null })!.panels, 10, 'at most 10 panels');
});

test('joins are slid off the subject where the photo has room, and marked when they cannot be', () => {
  // A wide panorama: a 2 × 1:1 strip is 2:1 inside 4:1, so the strip can slide.
  const subject = { x: 0.3, y: 0.3, w: 0.08, h: 0.4 };
  const kept = planCarousel({ width: 8000, height: 2000, panels: 2, panelAspect: 1, subject })!;
  assert.ok(kept.joins.every((j) => !j.onSubject), JSON.stringify(kept.joins));
  const s0 = subject.x * 8000, s1 = (subject.x + subject.w) * 8000;
  assert.ok(kept.strip.x <= s0 && kept.strip.x + kept.strip.width >= s1, 'the subject stays in the strip');
  const naive = planCarousel({ width: 8000, height: 2000, panels: 2, panelAspect: 1, subject, keepOffJoins: false })!;
  assert.ok(naive.joins.some((j) => j.onSubject), 'centred on the subject, a join crosses it');
  // A subject wider than a panel always has a join on it, and it is said.
  const big = planCarousel({ width: 6000, height: 2000, panels: 3, panelAspect: 1, subject: { x: 0.2, y: 0.2, w: 0.6, h: 0.5 } })!;
  assert.ok(big.joins.some((j) => j.onSubject));
});

test('the person can slide the strip, and the slide reads back', () => {
  const plan = planCarousel({ width: 8000, height: 2000, panels: 3, panelAspect: 1, subject: null, offset: -1 })!;
  assert.equal(plan.strip.x, 0);
  assert.equal(stripOffset(plan, 8000), -1);
  const right = planCarousel({ width: 8000, height: 2000, panels: 3, panelAspect: 1, subject: null, offset: 1 })!;
  assert.equal(right.strip.x + right.strip.width, 8000);
});

test('several photos in order can be reordered', () => {
  assert.deepEqual(movePhoto(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(movePhoto(['a', 'b', 'c'], 5, 0), ['a', 'b', 'c']);
});

import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Owner, 1 Dec: swipe must feel organic. The photo follows the finger; on release a quick flick or a long drag carries
// on to the next photo (which springs into place), and a short or slow swipe springs back. Toward an end the photo gives
// with resistance and springs back. Calm motion turns the springs into jumps. One finger through Chromium's own touch
// input (CDP) on the phone's Edit photo, which swipes up and down. Drawn photos.

const layer = '.v3-edit-place .v3-frame > .v3-zoom-layer';

async function slideY(page: Page): Promise<number> {
  const t = await page.locator(layer).first().evaluate((el) => (el as HTMLElement).style.transform);
  return Number(/translate\([-\d.e]+px, ([-\d.e]+)px\)/.exec(t)![1]);
}

/** Starts recording the photo's slide on every frame for `ms`; the returned function waits and gives the values. */
async function recordSlides(page: Page, ms: number): Promise<() => Promise<number[]>> {
  await page.evaluate(({ selector, ms }) => {
    const el = document.querySelector<HTMLElement>(selector)!;
    const seen: number[] = [];
    const t0 = performance.now();
    (window as unknown as { slides: Promise<number[]> }).slides = new Promise<number[]>((done) => {
      const tick = () => {
        seen.push(Number(/translate\([-\d.e]+px, ([-\d.e]+)px\)/.exec(el.style.transform)![1]));
        if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(seen);
      };
      tick();
    });
  }, { selector: layer, ms });
  return () => page.evaluate(() => (window as unknown as { slides: Promise<number[]> }).slides);
}

/**
 * One finger: down at (x, y), `steps` moves to dy, `gap` ms apart, then (after `hold` ms) up. Each event carries the
 * time a finger would have given it (CDP's timestamp), so a busy test machine delivering them late never turns a flick
 * into a slow swipe.
 */
async function drag(cdp: CDPSession, x: number, y: number, dy: number, { steps = 6, gap = 30, hold = 0, lift = true } = {}) {
  const t0 = Date.now() / 1000;
  const send = (type: string, touchPoints: { x: number; y: number }[], ms: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: t0 + ms / 1000 } as never);
  // Sent back to back (each carries its own time), so a busy machine cannot spread them out into a hold.
  const sent = [send('touchStart', [{ x, y }], 0)];
  for (let k = 1; k <= steps; k += 1) sent.push(send('touchMove', [{ x, y: y + (dy * k) / steps }], k * gap));
  const up = steps * gap + hold + 8;
  if (lift) sent.push(send('touchEnd', [], up));
  await Promise.all(sent);
  return t0 + up / 1000;
}

/** A quick flick: four moves 8 ms apart, lifted 8 ms after the last. */
const flickBy = (cdp: CDPSession, x: number, y: number, dy: number) => drag(cdp, x, y, dy, { steps: 4, gap: 8 });

/** Lifts the finger at the given time (from `drag(..., { lift: false })`) plus `later` ms. */
const liftAt = (cdp: CDPSession, at: number, later = 0) =>
  cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: at + later / 1000 } as never);

async function phoneEdit(page: Page) {
  await openEdit(page, 3, { rest: true });
  await expect(page.getByTestId('v3-edit-position')).toContainText('1 of 3');
  const box = (await page.locator('.v3-edit-place .v3-frame').first().boundingBox())!;
  return { cdp: await page.context().newCDPSession(page), x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height };
}

test('swipe: the photo follows the finger; short or slow springs back, a flick or a long drag carries on', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  const { cdp, x, y, height } = await phoneEdit(page);
  const position = page.getByTestId('v3-edit-position');

  // Following: 90 px up, finger still down, the photo is 90 px up (1:1).
  const held = await drag(cdp, x, y + 60, -90, { lift: false });
  await expect.poll(() => slideY(page), { message: 'the photo follows the finger 1:1' }).toBeCloseTo(-90, 0);
  // Slow (held still before letting go) and short: it springs back, with a small bounce past home, and stays.
  await page.waitForTimeout(150);
  const back = await recordSlides(page, 700);
  await liftAt(cdp, held, 150);
  const slides = await back();
  testInfo.annotations.push({ type: 'spring back', description: [...new Set(slides.map((s) => Math.round(s)))].join(', ') });
  // Eased home over frames, not a jump (the spring's small bounce past home is proven in gestures.test.ts; a busy test
  // machine may draw too few frames to catch it).
  expect(new Set(slides.filter((s) => s < -2 && s > -88).map(Math.round)).size, 'eased home over several frames').toBeGreaterThanOrEqual(2);
  await expect.poll(() => slideY(page)).toBe(0);
  await expect(position).toContainText('1 of 3');

  // A quick flick, 80 px: on to the next photo, which comes in from below and springs into place.
  const flick = await recordSlides(page, 900);
  await flickBy(cdp, x, y + 60, -80);
  const flicked = await flick();
  await expect(position).toContainText('2 of 3');
  testInfo.annotations.push({ type: 'flick', description: [...new Set(flicked.map((s) => Math.round(s)))].join(', ') });
  expect(flicked.some((s) => s > 20), 'the next photo comes in from below').toBe(true);
  await expect.poll(() => slideY(page)).toBe(0);

  // A slow drag past a third of the photo's height: it carries on even so.
  await drag(cdp, x, y + height * 0.25, -height * 0.45, { steps: 10, gap: 40, hold: 150 });
  await expect(position).toContainText('3 of 3');

  // At the last photo, up has nothing: the photo gives with resistance (less than the finger) and springs back.
  const atEnd = await drag(cdp, x, y + 60, -160, { steps: 8, lift: false });
  await page.waitForTimeout(60);
  const given = await slideY(page);
  testInfo.annotations.push({ type: 'at the end', description: `finger −160 px, photo ${Math.round(given)} px` });
  expect(given).toBeLessThan(0);
  expect(given).toBeGreaterThan(-120);
  await liftAt(cdp, atEnd);
  await expect.poll(() => slideY(page)).toBe(0);
  await expect(position).toContainText('3 of 3');
  // Down goes back.
  await flickBy(cdp, x, y - 60, 90);
  await expect(position).toContainText('2 of 3');
  await cdp.detach();
});

test('swipe with calm motion: the photo still follows, then jumps (no spring)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  await page.addInitScript(() => {
    try { localStorage.setItem('inflight.v3.settings', JSON.stringify({ calmMotion: true })); } catch { /* fails soft */ }
  });
  const { cdp, x, y } = await phoneEdit(page);
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-calm-motion', 'true');
  const held = await drag(cdp, x, y + 60, -90, { lift: false });
  await expect.poll(() => slideY(page)).toBeCloseTo(-90, 0);
  const back = await recordSlides(page, 400);
  await liftAt(cdp, held, 150);
  const slides = await back();
  testInfo.annotations.push({ type: 'calm', description: [...new Set(slides.map((s) => Math.round(s)))].join(', ') });
  expect(slides.filter((s) => s !== 0 && s > -89), 'no frames between').toHaveLength(0);
  const flick = await recordSlides(page, 500);
  await flickBy(cdp, x, y + 60, -80);
  const flicked = await flick();
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 3');
  expect(flicked.filter((s) => s > 0), 'no spring in from below').toHaveLength(0);
  await cdp.detach();
});

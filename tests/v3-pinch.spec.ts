import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Owner, 1 Dec: pinch is the main gesture. It must zoom about the fingers' midpoint, follow the fingers 1:1, and settle
// smoothly at the fit and 100% limits; with calm or reduced motion the settle is a jump. Two fingers through Chromium's
// own touch input (CDP) on the phone's Edit photo. Drawn photos.

interface View { scale: number; x: number; y: number }

async function view(page: Page): Promise<View> {
  const t = await page.locator('.v3-edit-place .v3-frame > .v3-zoom-layer').first().evaluate((el) => (el as HTMLElement).style.transform);
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(t)!;
  return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]) };
}

async function frameCentre(page: Page) {
  const box = (await page.locator('.v3-edit-place .v3-frame').first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

/** Two fingers: starts them `gap` px apart about (cx, cy), moves them to `to` px apart about (cx + dx, cy + dy). */
async function pinch(cdp: CDPSession, cx: number, cy: number, gap: number, to: number, { dx = 0, dy = 0, steps = 8, lift = true } = {}) {
  const send = (type: string, touchPoints: { x: number; y: number; id: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints } as never);
  const at = (k: number) => {
    const f = k / steps, g = gap + (to - gap) * f, x = cx + dx * f, y = cy + dy * f;
    return [{ x: x - g / 2, y, id: 1 }, { x: x + g / 2, y, id: 2 }];
  };
  await send('touchStart', at(0));
  for (let k = 1; k <= steps; k += 1) await send('touchMove', at(k));
  if (lift) await send('touchEnd', []);
  return at(steps);
}

async function phoneEdit(page: Page) {
  await openEdit(page, 2, { rest: true });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  await expect(page.getByTestId('v3-zoom-level')).toBeVisible();
  return page.context().newCDPSession(page);
}

test('pinch: zooms about the fingers\' midpoint, follows them 1:1, and the point under them stays under them', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  const cdp = await phoneEdit(page);
  const c = await frameCentre(page);
  const before = await view(page);
  // Off-centre, and the fingers drift as they open: 60 px apart to 150 px (2.5×, so the photo is larger than the frame
  // both ways and free to move, and clear of 100%, where a release would land), the midpoint moving 20 px right, 30 down.
  // (At 2× a landscape photo is still shorter than phone Edit's taller frame since #2197, so it rightly stays centred
  // up and down.)
  const mx = c.x - 50, my = c.y + 40;
  await pinch(cdp, mx, my, 60, 150, { dx: 20, dy: 30, lift: false });
  await page.waitForTimeout(100);
  const during = await view(page);
  testInfo.annotations.push({ type: 'pinch 2.5×', description: `scale ${before.scale.toFixed(3)} → ${during.scale.toFixed(3)}` });
  expect(during.scale / before.scale, 'the scale is the fingers\' own (1:1)').toBeCloseTo(2.5, 1);
  // The picture point first under the midpoint (from the frame's centre) is under the moved midpoint now.
  const p0 = { x: (mx - c.x - before.x) / before.scale, y: (my - c.y - before.y) / before.scale };
  const p1 = { x: (mx + 20 - c.x - during.x) / during.scale, y: (my + 30 - c.y - during.y) / during.scale };
  expect(Math.abs(p1.x - p0.x), 'same point under the fingers (x)').toBeLessThan(2);
  expect(Math.abs(p1.y - p0.y), 'same point under the fingers (y)').toBeLessThan(2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] } as never);
  // Released inside the limits: it stays where the fingers left it (zoomed in), nothing snaps back.
  await page.waitForTimeout(400);
  expect((await view(page)).scale).toBeCloseTo(during.scale, 1);
  await cdp.detach();
});

test('pinch: past fit it still gives (never stops dead), then settles smoothly back to fit; near 100% it lands on 100%', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  const cdp = await phoneEdit(page);
  const c = await frameCentre(page);
  const fit = await view(page);
  const fitWords = (await page.getByTestId('v3-zoom-level').textContent())!;
  // Fingers closing from 160 px to 80 px at fit: the picture shrinks with resistance (between half and fit).
  await pinch(cdp, c.x, c.y, 160, 80, { lift: false });
  await page.waitForTimeout(80);
  const under = await view(page);
  testInfo.annotations.push({ type: 'past fit', description: `scale ${under.scale.toFixed(3)} (fingers 0.5×)` });
  expect(under.scale).toBeLessThan(fit.scale - 0.05);
  expect(under.scale).toBeGreaterThan(0.5);
  // Release: the settle is eased over several frames, not a jump.
  const frames = page.evaluate(() => new Promise<number[]>((done) => {
    const seen: number[] = [];
    const layer = document.querySelector<HTMLElement>('.v3-edit-place .v3-frame > .v3-zoom-layer')!;
    const t0 = performance.now();
    const tick = () => {
      seen.push(Number(/scale\(([-\d.e]+)\)/.exec(layer.style.transform)![1]));
      if (performance.now() - t0 < 600) requestAnimationFrame(tick); else done(seen);
    };
    requestAnimationFrame(tick);
  }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] } as never);
  const seen = await frames;
  const between = [...new Set(seen.filter((s) => s > under.scale + 0.01 && s < 0.999).map((s) => s.toFixed(3)))];
  testInfo.annotations.push({ type: 'settle frames', description: between.join(', ') });
  expect(between.length, 'several frames between the pinch and fit').toBeGreaterThanOrEqual(3);
  await expect.poll(async () => (await view(page)).scale).toBe(1);
  await expect(page.getByTestId('v3-zoom-level')).toHaveText(fitWords);

  // Opening to within a few per cent of 100% (double-tap's level) lands exactly on it.
  const ratio = Number(/(\d+)%/.exec(fitWords)![1]) / 100; // fit shows this share of the pixels
  const gap = 60, to = Math.round((gap / ratio) * 0.95);
  await pinch(cdp, c.x, c.y, gap, to);
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  await cdp.detach();
});

test('pinch with calm motion: the settle is a jump, never an animation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  await page.addInitScript(() => {
    try { localStorage.setItem('inflight.v3.settings', JSON.stringify({ calmMotion: true })); } catch { /* fails soft */ }
  });
  const cdp = await phoneEdit(page);
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-calm-motion', 'true');
  const c = await frameCentre(page);
  await pinch(cdp, c.x, c.y, 160, 80, { lift: false });
  await page.waitForTimeout(80);
  expect((await view(page)).scale).toBeLessThan(0.95);
  const frames = page.evaluate(() => new Promise<number[]>((done) => {
    const seen: number[] = [];
    const layer = document.querySelector<HTMLElement>('.v3-edit-place .v3-frame > .v3-zoom-layer')!;
    const t0 = performance.now();
    const tick = () => { seen.push(Number(/scale\(([-\d.e]+)\)/.exec(layer.style.transform)![1])); if (performance.now() - t0 < 400) requestAnimationFrame(tick); else done(seen); };
    requestAnimationFrame(tick);
  }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] } as never);
  const seen = await frames;
  const after = seen.slice(seen.findIndex((s) => s === 1));
  testInfo.annotations.push({ type: 'calm frames', description: [...new Set(seen.map((s) => s.toFixed(3)))].join(', ') });
  expect(seen.filter((s) => s > 0.951 && s < 0.999), 'no in-between frames').toHaveLength(0);
  expect(after.every((s) => s === 1)).toBe(true);
  await cdp.detach();
});

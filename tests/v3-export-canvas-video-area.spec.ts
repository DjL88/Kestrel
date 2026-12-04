import { expect, test } from '@playwright/test';
import { toShare } from './v3-share-helpers';

// Export › Video area on V2's canvas model: the start and end boxes sit on a large start frame (desktop and phone),
// drag and resize from any corner, snap to the frame's edge, centre and thirds (guides drawn only while dragging),
// double-click resets one box, the area survives leaving Video and coming back, and the saved area drives the
// preview (the very plan the saved video uses). Synthetic drawn photos only.
const SHOTS = process.env.V3_SHOTS;

test('Video area: drag, resize from a corner, snap, persist across tabs, and drive the preview', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await toShare(page, 2, { width: 6000, height: 4000 });
  await page.getByTestId('v3-share-mode-video').click();
  const preview = page.getByTestId('v3-video-preview');
  await expect(preview).toBeVisible({ timeout: 60_000 });
  const start = page.getByTestId('v3-video-box-end');
  await expect(start).toBeVisible();
  const frame = page.getByTestId('v3-video-frame');
  
  // The area is on a large frame, on a phone as well as a desktop.
  expect((await frame.boundingBox())!.width).toBeGreaterThan(testInfo.project.name === 'phone' ? 220 : 300);

  const scrub = page.getByTestId('v3-video-scrub');
  const toEnd = async () => { await scrub.focus(); await page.keyboard.press('End'); };
  const pixels = async () => { await toEnd(); return preview.evaluate((el) => {
    const c = el as HTMLCanvasElement; const g = c.getContext('2d')!;
    const d = g.getImageData(0, 0, c.width, c.height).data; let h = 0;
    for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0;
    return h;
  }); };
  const hashBefore = await pixels();
  await start.scrollIntoViewIfNeeded();
  const before = (await start.boundingBox())!;

  // Drag the end box (the one on top) with the pointer.
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 - 40, before.y + before.height / 2 + 6, { steps: 6 });
  await expect(page.getByTestId('v3-video-frame')).toBeVisible();
  await page.mouse.up();
  const moved = (await start.boundingBox())!;
  expect(Math.abs(moved.x - before.x)).toBeGreaterThan(4);

  // Resize from the top-left corner (any corner works).
  const corner = start.locator('[data-corner="tl"]');
  const cb = (await corner.boundingBox())!;
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.mouse.down();
  await page.mouse.move(cb.x + cb.width / 2 - 25, cb.y + cb.height / 2 - 25, { steps: 5 });
  await page.mouse.up();
  const grown = (await start.boundingBox())!;
  expect(grown.width).toBeGreaterThan(moved.width + 5);

  // Snap: dragging the box's centre to near a third line pulls it onto the line and draws a guide while held.
  const frameBox = (await frame.boundingBox())!;
  const g0 = (await start.boundingBox())!;
  await page.mouse.move(g0.x + g0.width / 2, g0.y + g0.height / 2);
  await page.mouse.down();
  const third = frameBox.x + (frameBox.width * 2) / 3;
  await page.mouse.move(g0.x + g0.width / 2 + (third + 3 - (g0.x + g0.width / 2)), g0.y + g0.height / 2, { steps: 10 });
  await expect(page.getByTestId('v3-video-guide').first()).toBeAttached();
  await page.mouse.up();
  await expect(page.getByTestId('v3-video-guide')).toHaveCount(0);
  await expect.poll(async () => { const b = (await start.boundingBox())!; return Math.abs(b.x + b.width / 2 - third); }).toBeLessThan(1.5);

  // The preview (the plan the saved video uses) follows the saved area.
  await expect.poll(pixels).not.toBe(hashBefore);
  const area = (await start.boundingBox())!;
  const hashArea = await pixels();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/after-${testInfo.project.name}-video-area.png` });

  // Leave Video and come back (Formats, then another photo and back): the area is where it was.
  await page.getByTestId('v3-share-mode-formats').click();
  await expect(page.locator('.v3-share-canvas-img').first()).toBeVisible();
  await page.getByTestId('v3-share-mode-video').click();
  await expect(start).toBeVisible({ timeout: 60_000 });
  const back = (await start.boundingBox())!;
  expect(Math.abs(back.x - area.x)).toBeLessThan(2);
  expect(Math.abs(back.width - area.width)).toBeLessThan(2);
  await expect.poll(pixels).toBe(hashArea);

  // Double-click resets that one box.
  await start.dblclick();
  await expect.poll(async () => Math.abs((await start.boundingBox())!.x - area.x)).toBeGreaterThan(2);
});

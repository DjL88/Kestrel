import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { decode } from 'jpeg-js';
import { expectThumbReach, toShare } from './v3-share-helpers';

test('Collage zooms the whole preview without changing its crop or saved JPEG', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors = await toShare(page, 3, { width: 1100, height: 2470 });
  await page.getByTestId('v3-share-mode-collage').click();
  const sheet = page.getByTestId('v3-collage-page');
  const viewport = page.getByTestId('v3-collage-viewport');
  const save = page.getByTestId('v3-share-save');
  const cell = sheet.getByTestId('v3-share-cell').first();
  const image = cell.locator('img').first();
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  const saved = async () => {
    const done = page.waitForEvent('download', { timeout: 90_000 });
    await save.click();
    const file = await done;
    const path = await file.path();
    return readFile(path!);
  };

  const toolbar = page.getByTestId('v3-collage-preview-tools');
  await expect(toolbar.getByRole('button', { name: 'Fit' })).toHaveAttribute('aria-pressed', 'true');
  const pageWidth = (await sheet.boundingBox())!.width;
  const imageWidth = () => image.evaluate((el: HTMLImageElement) => parseFloat(el.style.width));
  const crop = await imageWidth();
  const original = await saved();
  const originalJpeg = decode(original, { useTArray: true });
  expect([originalJpeg.width, originalJpeg.height]).toEqual([2160, 2700]);

  for (let i = 0; i < 6; i += 1) await toolbar.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(pageWidth * 1.5);
  expect(await imageWidth()).toBeCloseTo(crop);
  await expect.poll(() => viewport.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
  expect((await saved()).equals(original)).toBe(true);

  await toolbar.getByRole('button', { name: 'Move view' }).click();
  await expect(toolbar.getByRole('button', { name: 'Move view' })).toHaveAttribute('aria-pressed', 'true');
  if (info.project.name === 'phone') {
    const rect = (await viewport.boundingBox())!;
    const x = Math.round(rect.x + rect.width * 0.7), y = Math.round(rect.y + 60);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let dx = 15; dx <= 120; dx += 15) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - dx, y }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    await expectThumbReach(page);
  } else {
    await viewport.focus();
    await page.keyboard.press('ArrowRight');
  }
  await expect.poll(() => viewport.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await toolbar.getByRole('button', { name: 'Fit' }).click();
  await expect(toolbar.getByRole('button', { name: 'Fit' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeCloseTo(pageWidth);

  // Cell zoom is still a photo crop: it changes the image within the cell, not the whole preview.
  await cell.focus();
  await page.keyboard.press('+');
  await expect.poll(imageWidth).toBeGreaterThan(crop);
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeCloseTo(pageWidth);
  expect(errors).toEqual([]);
});

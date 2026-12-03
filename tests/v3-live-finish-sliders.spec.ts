import { readFile } from 'node:fs/promises';
import { expect, test, type Locator } from '@playwright/test';
import { toShare } from './v3-share-helpers';

const ink = (canvas: Locator) => canvas.evaluate((element: HTMLCanvasElement) => {
  const ctx = element.getContext('2d')!;
  return Array.from(ctx.getImageData(Math.round(element.width * 0.075), Math.round(element.height / 2), 1, 1).data);
});
const black = [0, 0, 0, 255];

test('Border paints before release; Escape cancels and one Undo restores the prior width', async ({ page }) => {
  await toShare(page, 1);
  const frame = page.locator('[data-shape="frame"] .v3-share-canvas-img');
  await page.getByRole('tab', { name: 'Border' }).click();
  await page.getByTestId('v3-share-border-kind').getByRole('radio', { name: 'Black' }).click();
  const width = page.getByRole('slider', { name: 'Width', exact: true });
  await expect(width).toHaveValue('4');
  await expect.poll(() => ink(frame)).not.toEqual(black);
  const original = await ink(frame);
  await width.focus();
  await page.keyboard.down('End');
  await expect(width).toHaveValue('15');
  await expect.poll(() => ink(frame)).toEqual(black);
  await page.keyboard.press('Escape');
  await page.keyboard.up('End');
  await expect(width).toHaveValue('4');
  await expect.poll(() => ink(frame)).toEqual(original);

  await page.keyboard.down('End');
  await expect.poll(() => ink(frame)).toEqual(black);
  await page.keyboard.up('End');
  await expect(width).toHaveValue('15');
  const saving = page.waitForEvent('download');
  await page.getByTestId('v3-share-save').click();
  const saved = await saving;
  const bytes = await readFile(await saved.path());
  const exported = await page.evaluate(async (data) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/jpeg' }));
    const c = document.createElement('canvas');
    c.width = image.width; c.height = image.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    image.close();
    return Array.from(ctx.getImageData(Math.round(c.width * 0.075), Math.round(c.height / 2), 1, 1).data);
  }, [...bytes]);
  expect(exported.slice(0, 3).every((channel) => channel <= 3)).toBe(true);

  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue('4');
  await expect.poll(() => ink(frame)).toEqual(original);
});

test('a real Border pointer drag updates the canvas before mouse-up', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop mouse drag');
  await toShare(page, 1);
  const frame = page.locator('[data-shape="frame"] .v3-share-canvas-img');
  await page.getByRole('tab', { name: 'Border' }).click();
  await page.getByTestId('v3-share-border-kind').getByRole('radio', { name: 'Black' }).click();
  const width = page.getByRole('slider', { name: 'Width', exact: true });
  await width.scrollIntoViewIfNeeded();
  const box = (await width.boundingBox())!;
  await expect.poll(() => ink(frame)).not.toEqual(black);
  await page.mouse.move(box.x + box.width * 0.22, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
  await expect(width).toHaveValue('15');
  await expect.poll(() => ink(frame)).toEqual(black);
  await page.mouse.up();
  await expect(width).toHaveValue('15');
});

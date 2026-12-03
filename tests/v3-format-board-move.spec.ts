import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';
import { expectExportReady } from './v3-share-helpers';

test('Formats moves one card without changing its crop or displayed pixels', async ({ page }, info) => {
  await openEdit(page, 1);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expectExportReady(page, 1, 60000);
  if (info.project.name === 'phone') {
    await expect(page.getByTestId('v3-share-move-card')).toHaveCount(0);
    await expect(page.getByTestId('v3-share-add')).toBeVisible();
    return;
  }
  const board = page.getByTestId('v3-share-canvas');
  const frame = page.locator('[data-testid="v3-share-shape"][data-shape="frame"]');
  const fit = page.getByRole('button', { name: 'Fit all', exact: true });
  const canvas = frame.locator('canvas.v3-share-canvas-img');
  await expect(canvas).toBeVisible();
  await expect.poll(async () => (await canvas.boundingBox())!.width / (await board.boundingBox())!.width).toBeGreaterThan(0.45);

  await page.getByTestId('v3-share-add').click();
  await page.getByTestId('v3-share-preset-ig11').click();
  const square = page.locator('[data-testid="v3-share-shape"][data-shape="ig11"]');
  await expect(square).toBeVisible();
  await fit.click();
  const grip = frame.getByTestId('v3-share-move-card');
  const other = (await square.boundingBox())!;
  const start = (await frame.boundingBox())!;
  const pixelData = () => canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL());
  const before = await pixelData();
  const handle = (await grip.boundingBox())!;
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 75, { steps: 4 });
  await page.mouse.up();
  expect((await frame.boundingBox())!.x - start.x).toBeCloseTo(60, 0);
  expect((await frame.boundingBox())!.y - start.y).toBeCloseTo(75, 0);
  expect(await square.boundingBox()).toEqual(other);
  expect(await pixelData()).toBe(before);
  await expect(frame.getByTestId('v3-share-fit')).toContainText('Whole frame');

  await grip.press('ArrowRight');
  expect((await frame.boundingBox())!.x - start.x).toBeCloseTo(70, 0);
  expect(await pixelData()).toBe(before);
  const tidy = page.getByTestId('v3-share-tidy-board');
  await expect(tidy).toBeVisible();
  await fit.click();
  await expect(tidy).toBeVisible();
  expect((await frame.boundingBox())!.y - (await square.boundingBox())!.y).toBeGreaterThan(10);
  await tidy.click();
  await expect(tidy).toBeHidden();
  expect((await frame.boundingBox())!.x).toBeCloseTo(start.x, 0);
  expect((await frame.boundingBox())!.y).toBeCloseTo(start.y, 0);
  expect(await pixelData()).toBe(before);
});

import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('Masks does not finish a mouse stroke on a different brush mask', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'A finger moves the photo; painting uses mouse or pen.');
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  const add = page.getByTestId('v3-mask-add-brush');
  await openMaskAdd(page);
  await add.click();
  await openMaskAdd(page);
  await add.click();
  const rows = page.getByTestId('v3-mask-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');

  const liveStroke = page.locator('.v3-mask-stroke');
  const overlay = page.getByTestId('v3-mask-overlay');
  const coverage = () => overlay.evaluate((element: HTMLCanvasElement) => {
    const data = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data;
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
    return painted;
  });
  const box = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
  const start = () => page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.48);
  const move = () => page.mouse.move(box.x + box.width * 0.59, box.y + box.height * 0.55, { steps: 5 });

  await start();
  await page.mouse.down();
  await move();
  await expect(liveStroke).toBeVisible();
  // Keep mouse capture on the canvas while a keyboard action changes the selected area.
  await rows.first().press('Enter');
  await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.up();
  await expect(liveStroke).toHaveCount(0);
  expect(await coverage()).toBe(0);
  await rows.last().click();
  expect(await coverage()).toBe(0);

  await start();
  await page.mouse.down();
  await move();
  await page.mouse.up();
  await expect.poll(coverage).toBeGreaterThan(50);
});

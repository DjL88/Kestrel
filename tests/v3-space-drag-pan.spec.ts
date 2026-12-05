import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('Space-drag moves the zoomed photo without painting its active brush mask', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Space-drag uses a keyboard and mouse.');
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-brush').click();
  const frame = page.getByTestId('v3-edit-canvas');
  const layer = frame.locator('.v3-zoom-layer:not(.v3-zoom-over)');
  const stroke = page.locator('.v3-mask-stroke');
  const overlay = page.getByTestId('v3-mask-overlay');
  const coverage = () => overlay.evaluate((canvas: HTMLCanvasElement) => {
    const rgba = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 0) painted++;
    return painted;
  });
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('2');
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 200%');
  expect(await coverage()).toBe(0);
  const initial = await layer.evaluate((el) => getComputedStyle(el).transform);
  const box = (await frame.boundingBox())!;
  const drag = async () => {
    await page.mouse.move(box.x + box.width * 0.46, box.y + box.height * 0.46);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.64, box.y + box.height * 0.52, { steps: 8 });
  };

  await page.keyboard.down('Space');
  await expect(frame).toHaveClass(/is-pan-held/);
  await drag();
  const liveDuringPan = await stroke.count();
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect(frame).not.toHaveClass(/is-pan-held/);
  await expect.poll(() => layer.evaluate((el) => getComputedStyle(el).transform)).not.toBe(initial);
  expect(liveDuringPan).toBe(0);
  expect(await coverage()).toBe(0);

  await drag();
  await expect(stroke).toBeVisible();
  await page.mouse.up();
  await expect.poll(coverage).toBeGreaterThan(50);
});

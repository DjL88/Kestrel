import { expect, test } from '@playwright/test';
import { toShare } from './v3-share-helpers';

test('Carousel fits the dock and opens the swipe preview on the selected panel', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  await toShare(page, 3);
  await page.getByTestId('v3-share-mode-carousel').click();
  const carousel = page.getByTestId('v3-share-carousel');
  const panels = carousel.getByTestId('v3-share-strip-panel');
  await expect(panels).toHaveCount(3);
  const strip = carousel.locator('.v3-share-strip');
  const summary = carousel.getByText('Preview as it swipes', { exact: true });
  const stage = carousel.locator('.v3-share-swipe-stage');
  const dimensions = carousel.getByTestId('v3-share-will-save');
  const saveSize = await dimensions.textContent();
  const original = (await strip.boundingBox())!.width;
  await page.setViewportSize(phone ? { width: 320, height: 740 } : { width: 900, height: 760 });
  await expect.poll(async () => (await strip.boundingBox())!.width).toBeLessThan(original);
  await expect.poll(async () => strip.evaluate((node) => {
    const stripBox = node.getBoundingClientRect();
    const dockBox = node.closest('.v3-dock-stage')!.getBoundingClientRect();
    return stripBox.left >= dockBox.left && stripBox.right <= dockBox.right;
  })).toBe(true);
  await expect(dimensions).toHaveText(saveSize!);
  await expect(stage).toBeHidden();
  await panels.nth(1).click();
  await summary.click();
  await expect(stage.getByRole('img', { name: 'Panel 2 of 3' })).toBeVisible();
  await stage.focus();
  await page.keyboard.press('ArrowRight');
  await expect(stage.getByRole('img', { name: 'Panel 3 of 3' })).toBeVisible();
  await summary.click();
  await expect(stage).toBeHidden();
});

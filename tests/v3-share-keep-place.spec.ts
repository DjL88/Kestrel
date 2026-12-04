import { expect, test } from '@playwright/test';
import { toShare } from './v3-share-helpers';

// Owner, 4 Dec 2026: going between places keeps your position for the selected photo. Set a video area in
// Share › Video, go to Edit, come back: the Video tab and the moved start box are still there; Reset to defaults clears it.

test('Share › Video keeps its area and tab after going to Edit and back', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the box editor is desktop only');
  test.setTimeout(300_000);
  await toShare(page, 1);
  await page.getByTestId('v3-share-mode-video').click();
  const start = page.getByTestId('v3-video-box-start');
  await expect(start).toBeVisible({ timeout: 60_000 });
  const before = (await start.boundingBox())!;
  await start.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(async () => (await start.boundingBox())!.x).toBeLessThan(before.x);
  const moved = (await start.boundingBox())!;

  const places = page.getByRole('navigation', { name: 'Places' });
  await places.getByRole('button', { name: /^Edit/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await places.getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');

  await expect(page.getByTestId('v3-share-mode-video')).toHaveAttribute('aria-selected', 'true');
  await expect(start).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => Math.round((await start.boundingBox())!.x)).toBe(Math.round(moved.x));
  await expect(page.getByRole('button', { name: 'Reset boxes' })).toBeVisible();

  await page.getByTestId('v3-video-reset-defaults').click();
  await expect(page.getByRole('button', { name: 'Reset boxes' })).toHaveCount(0);
});

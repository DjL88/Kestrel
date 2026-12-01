import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Phone Edit: the photo comes first (owner's wireframe "Phone · Edit (resting)"). The Jobs line steps aside in Edit (the
// tab bar's Jobs tab opens the same list); the photo went from 55% to about 61% of a 390 × 844 screen. Drawn photos.

test('Phone Edit: the photo is at least 58% of the screen, and Jobs still opens from the tab bar', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the phone layout');
  await openEdit(page, 2, { rest: true });
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-layout', 'phone');
  const share = await page.evaluate(() => {
    const f = document.querySelector('.v3-edit-place .v3-frame')!.getBoundingClientRect();
    return (f.width * f.height) / (innerWidth * innerHeight);
  });
  test.info().annotations.push({ type: 'phone edit', description: `photo ${(share * 100).toFixed(1)}% of the screen` });
  expect(share).toBeGreaterThanOrEqual(0.58);
  await expect(page.getByTestId('v3-jobs-line')).toBeHidden();
  await page.getByTestId('v3-tabbar').getByRole('button', { name: /^Jobs/ }).click();
  await expect(page.getByTestId('v3-jobs-list')).toBeVisible();
});

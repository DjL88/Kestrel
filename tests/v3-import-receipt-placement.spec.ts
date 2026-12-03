import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

const importToast = (page: Page) => page.getByTestId('v3-message').filter({ hasText: /photos? read\. Your originals were not changed\./ });

test('successful imports leave the receipt in Jobs without covering Edit controls', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  if (phone) await page.setViewportSize({ width: 320, height: 667 });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2);
  await expect(page.getByText('All 2 measured', { exact: true }).first()).toBeAttached({ timeout: 60_000 });

  await page.getByTestId(phone ? 'v3-jobs-line' : 'v3-jobs-toggle').click();
  const jobs = page.getByTestId('v3-jobs-list');
  const done = jobs.getByTestId('v3-jobs-done');
  const receipt = done.getByTestId('v3-receipt').filter({ hasText: 'Import done · 2 read' });
  await expect(receipt).toHaveCount(1);
  await done.locator(':scope > summary').click();
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText('2 read · originals untouched');
  // Recent messages is the same persistent log as the floating stack. The duplicate must not be queued at all,
  // including when it would appear later or has already timed out by the time Jobs opens.
  await expect(done.locator('.v3-recent-list')).not.toContainText(/photos? read\. Your originals were not changed\./);
  if (phone) await page.keyboard.press('Escape');
  else await page.getByTestId('v3-jobs-toggle').click();
  await expect(jobs).toHaveCount(0);

  await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await expect(importToast(page)).toHaveCount(0);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await expect(page.getByRole('tab', { name: /^Masks/ })).toHaveAttribute('aria-selected', 'true');
});

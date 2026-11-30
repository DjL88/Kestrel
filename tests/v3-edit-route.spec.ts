import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Owner, 30 Nov 2026: "Editing 20 photos is very slow. We need a non-Auto Edit route as well, or an Auto-button in
// editing that does the same task." Edit my best with "Auto edit all" off opens Edit with no batch: the photo on screen
// is prepared as shot, and Edit's Auto button auto edits that one photo (one Undo step). The choice is remembered.
// Synthetic pictures only.

test('Edit by hand: no batch auto edit; Auto edits only the photo on screen, as one Undo step; the choice is remembered', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const phone = testInfo.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);

  const autoAll = page.getByTestId('v3-auto-edit-all');
  await expect(autoAll).toBeChecked({ timeout: 60_000 });
  await autoAll.uncheck();
  await page.getByRole('button', { name: /^Edit my best 3\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();

  // The photo on screen is prepared (as shot), and nothing else is queued: no "Editing your best" job.
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  await expect(page.getByTestId('v3-job').filter({ hasText: 'Editing your best' })).toHaveCount(0);

  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') {
    await sheet.getByRole('tab', { name: /^Auto/ }).click();
    await expect(sheet).toHaveAttribute('data-sheet', 'half');
  }
  const auto = page.getByTestId('v3-auto-this');
  await expect(auto).toBeEnabled({ timeout: 60_000 });
  await auto.click();
  // Auto is now on for this photo (the button says so and rests), and one Undo takes it back.
  await expect(auto).toBeDisabled({ timeout: 30_000 });
  await expect(page.getByTestId('v3-job').filter({ hasText: 'Editing your best' })).toHaveCount(0);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect(auto).toBeEnabled({ timeout: 30_000 });

  // Remembered: back in Choose, "Auto edit all" is still off.
  if (!phone) {
    await page.getByRole('button', { name: /^Choose$/ }).first().click();
    await expect(page.getByTestId('v3-auto-edit-all')).not.toBeChecked();
  }
  expect(errors, 'no uncaught page errors').toEqual([]);
});

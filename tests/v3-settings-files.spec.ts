import { expect, test } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';

test('photo preparation and file preferences live together, not under Bring your own or Appearance', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  const sheet = page.getByTestId('v3-settings');
  const preferences = ['v3-combine-switch', 'v3-prewarm-switch', 'v3-place-in-files'];

  await openV3SettingsTab(page, 'own');
  await expect(sheet.getByTestId('v3-own-ai').getByRole('heading', { name: 'Your own AI' })).toBeVisible();
  for (const id of preferences) await expect(sheet.getByTestId(id)).toHaveCount(0);

  await openV3SettingsTab(page, 'appearance');
  await expect(sheet.getByTestId('v3-place-in-files')).toHaveCount(0);

  // The browser/phone can set these preferences even if the optional Copy to section is unavailable.
  await openV3SettingsTab(page, 'files');
  for (const id of preferences) await expect(sheet.getByTestId(id)).toBeVisible();
  await sheet.getByTestId('v3-combine-switch').check();
  await sheet.getByTestId('v3-prewarm-switch').uncheck();
  await sheet.getByTestId('v3-place-in-files').check();
  await page.reload();
  await openV3SettingsTab(page, 'files');
  await expect(sheet.getByTestId('v3-combine-switch')).toBeChecked();
  await expect(sheet.getByTestId('v3-prewarm-switch')).not.toBeChecked();
  await expect(sheet.getByTestId('v3-place-in-files')).toBeChecked();
});

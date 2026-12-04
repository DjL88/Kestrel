import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('Masks says which side changes before and after inverting, and after Undo', async ({ page }, testInfo) => {
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  const invert = page.getByTestId('v3-mask-invert');
  const area = page.getByTestId('v3-mask-coverage');
  const selected = page.getByTestId('v3-mask-row');
  await expect(invert).not.toBeChecked();
  await expect(area).toHaveText('Inside the area');
  await expect(invert).toHaveAccessibleDescription('Inside the area');

  // Separate creation and inversion across the engine's mask-history coalescing window.
  await page.waitForTimeout(800);
  if (testInfo.project.name === 'phone') await invert.tap();
  else { await invert.focus(); await page.keyboard.press('Space'); }
  await expect(invert).toBeChecked();
  await expect(area).toHaveText('Outside the area');
  await expect(invert).toHaveAccessibleDescription('Outside the area');
  await expect(selected).toContainText('Outside the area');

  await page.getByTestId('v3-undo').click();
  await expect(invert).not.toBeChecked();
  await expect(area).toHaveText('Inside the area');
  await expect(selected).not.toContainText('Outside the area');
});

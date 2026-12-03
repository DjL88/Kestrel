import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

test('Masks keeps its selection tools in one disclosure and closes it after choosing a tool', async ({ page }) => {
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  const add = page.getByTestId('v3-mask-add-menu');
  const oval = page.getByTestId('v3-mask-add-oval');
  const haze = page.getByTestId('v3-mask-atmosphere-haze');
  const mask = page.getByTestId('v3-mask-row');
  await expect(add).toHaveAttribute('aria-expanded', 'false');
  await expect(oval).toBeHidden();
  await expect(haze).toBeHidden();
  await add.press('Enter');
  await expect(oval).toBeVisible();
  await expect(haze).toBeVisible();
  await oval.press('Escape');
  await expect(add).toBeFocused();
  await expect(oval).toBeHidden();
  await expect(mask).toHaveCount(0);
  await add.click();
  await oval.click();
  await expect(add).toHaveAttribute('aria-expanded', 'false');
  await expect(oval).toBeHidden();
  await expect(mask).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('v3-mask-exposure')).toBeVisible();
});

import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

test('More separates whole-photo Effects from checking, repairs and history', async ({ page }) => {
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Tools/ }).click();
  const look = page.getByRole('region', { name: 'Look and colour' });
  const repair = page.getByRole('region', { name: 'Check and repair' });
  const history = page.getByRole('region', { name: 'History and reuse' });
  await expect(look.getByRole('button')).toHaveCount(5);
  await expect(repair.getByRole('button')).toHaveCount(2);
  await expect(history.getByRole('button')).toHaveCount(2);
  await expect(repair.getByTestId('v3-more-heal')).toBeVisible();
  await expect(history.getByTestId('v3-more-copy')).toBeVisible();
  const effects = look.getByTestId('v3-more-effects');
  await expect(effects).toContainText('Whole photo');
  await effects.press('Enter');
  await expect(page.getByTestId('v3-tool-effects')).toBeVisible();
  await expect(page.getByTestId('v3-fx-dehaze')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(effects).toBeFocused();
});

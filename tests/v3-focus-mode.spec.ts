import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Focus mode (X12): one switch for the whole shell. ` and (in Edit) Shift+F toggle it; Esc leaves it.
test('focus mode turns on with ` and Shift+F, and Esc leaves it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'keyboard focus mode is checked on the computer layout');
  await openEdit(page, 2);
  const shell = page.locator('.v3-shell');
  const leave = page.getByTestId('v3-focus-exit');
  await expect(leave).toHaveCount(0);
  await page.keyboard.press('Backquote');
  await expect(shell).toHaveAttribute('data-focus-mode', 'on');
  await expect(leave).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shell).not.toHaveAttribute('data-focus-mode', 'on');
  await expect(leave).toHaveCount(0);
  await page.keyboard.press('Shift+F');
  await expect(shell).toHaveAttribute('data-focus-mode', 'on');
  await expect(page.getByTestId('v3-edit')).toHaveAttribute('data-focus', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-edit')).not.toHaveAttribute('data-focus', 'true');
});

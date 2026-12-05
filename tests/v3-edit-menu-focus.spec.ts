import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

test('the Edit photo menu keeps shortcuts from acting on a different photo', async ({ page }) => {
  await openEdit(page);
  const position = page.getByTestId('v3-edit-position');
  const trigger = page.getByTestId('v3-edit-menu');
  const copy = page.getByTestId('v3-make-copy');
  const remove = page.getByTestId('v3-remove-photo');
  await expect(position).toContainText('1 of 3');
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(copy).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(remove).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(position).toContainText('1 of 3', { timeout: 1000 });
  await expect(remove).toBeFocused();
  await page.keyboard.press('g');
  await expect(page.getByTestId('v3-picks-grid')).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(position).toContainText('2 of 3');
});

test('Tab passes the Edit menu and the displayed copy shortcut still works', async ({ page }) => {
  await openEdit(page);
  const trigger = page.getByTestId('v3-edit-menu');
  const menu = page.getByTestId('v3-edit-menu-list');
  await trigger.focus();
  await page.keyboard.press('Tab');
  const next = await page.evaluateHandle(() => document.activeElement);
  await trigger.press('Enter');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(menu).toHaveCount(0);
  expect(await next.evaluate((element) => document.activeElement === element)).toBe(true);
  await next.dispose();

  await trigger.press('Enter');
  await page.keyboard.press("Control+'");
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 4');
});

import { expect, test } from '@playwright/test';
import { toShare } from './v3-share-helpers';

test('Carousel radio groups use one Tab stop and arrows change only the chosen setting', async ({ page }, { project }) => {
  test.setTimeout(240_000);
  await toShare(page, 2);
  await page.getByTestId('v3-share-mode-carousel').click();

  const how = page.getByRole('radiogroup', { name: 'Carousel from' });
  const wide = how.getByTestId('v3-share-how-wide');
  const grid = how.getByTestId('v3-share-how-grid');
  const several = how.getByTestId('v3-share-how-several');
  await expect(wide).toBeVisible();
  if (project.name === 'phone') {
    // Simulated touch should retain the same selection and the same single Tab stop for an attached keyboard.
    await grid.tap();
    await expect(grid).toHaveAttribute('aria-checked', 'true');
    await expect(how.locator('[tabindex="0"]')).toHaveCount(1);
    await expect(wide).toHaveAttribute('tabindex', '-1');
    return;
  }
  await wide.focus();
  await page.keyboard.press('ArrowUp');
  await expect(several).toBeFocused();
  await expect(several).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(wide).toBeFocused();
  await expect(wide).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Fewer panels' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(wide).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(grid).toBeFocused();
  await expect(grid).toHaveAttribute('aria-checked', 'true');

  const presets = page.getByRole('radiogroup', { name: await grid.innerText() });
  await expect(presets.getByRole('radio', { checked: true })).toHaveCount(1);
  await page.getByTestId('v3-share-grid-3x3').click();
  await page.getByRole('button', { name: 'More rows', exact: true }).click();
  await expect(presets.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(presets.locator('[tabindex="0"]')).toHaveCount(1);

  const square = page.getByRole('radio', { name: '1:1', exact: true });
  const portrait = page.getByRole('radio', { name: '4:5', exact: true });
  await portrait.focus();
  await page.keyboard.press('ArrowRight');
  await expect(square).toBeFocused();
  await expect(square).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('v3-share-photo-of')).toHaveText('Photo 1 of 2');
});

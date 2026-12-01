import { expect, test } from '@playwright/test';

/**
 * Add, the home screen (owner-approved board, 1 Dec 2026): on a computer a 340 px column (logo, one line, the Add your
 * photos card) beside the open shoot and Projects; on a phone one column with Projects above the Add card, its main
 * button in thumb reach. Add photos is the only pill; the other ways have 8 px corners.
 */
test('Add: two columns on a computer, one on a phone (Projects above the Add card); only Add photos is a pill', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const left = (await page.locator('.v3-add-left').boundingBox())!;
  const right = (await page.locator('.v3-add-right').boundingBox())!;
  if (testInfo.project.name === 'phone') {
    expect(right.y + right.height, 'Projects sit above the Add card').toBeLessThanOrEqual(left.y + 1);
    // No sideways scroll.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  } else {
    expect(Math.round(left.width)).toBe(340);
    expect(right.x, 'the right column starts beside the left one').toBeGreaterThan(left.x + left.width);
    const photos = page.getByTestId('v3-add-photos');
    const folder = page.getByTestId('v3-add-folder');
    const radius = (el: typeof photos) => el.evaluate((node) => parseFloat(getComputedStyle(node).borderTopLeftRadius));
    expect(await radius(photos)).toBeGreaterThan(20);
    expect(await radius(folder)).toBe(8);
  }
  // Nothing about how it works or a repeated privacy card; what it opens is folded away.
  await expect(page.locator('.v3-how, .v3-privacy')).toHaveCount(0);
  await expect(page.getByTestId('v3-add-opens')).toContainText('Photos it can open');
  expect(errors).toEqual([]);
});

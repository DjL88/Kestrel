import { expect, test, type Locator } from '@playwright/test';
import { toShare } from './v3-share-helpers';

async function expectCompactRows(list: Locator) {
  // Check geometry rather than class names: each choice gets its own full-width, easily tappable row.
  await expect.poll(() => list.getByRole('button').evaluateAll((buttons) => {
    const rows = buttons.map((element) => element.getBoundingClientRect());
    const body = buttons[0]?.closest('.v3-sheet-body')?.getBoundingClientRect();
    return !!body && rows.length > 1 && rows.every((row, i) =>
      row.height >= 44 && row.left >= body.left && row.right <= body.right &&
      Math.abs(row.width - rows[0].width) <= 1 && (i === 0 || row.top >= rows[i - 1].bottom) &&
      buttons[i].scrollWidth <= buttons[i].clientWidth);
  })).toBe(true);
}

test('Add a format keeps social and print sizes in readable rows, with scope and custom ratios intact', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 667 });
  await toShare(page, 2);
  const add = page.getByTestId('v3-share-add').first();
  await add.click();
  const sheet = page.getByTestId('v3-share-add-sheet');
  const platforms = sheet.getByTestId('v3-share-platforms');
  const social = sheet.getByTestId('v3-share-social-sizes');
  const prints = sheet.getByTestId('v3-share-prints');
  await expectCompactRows(social);
  await expectCompactRows(prints);
  await expect(social.getByTestId('v3-share-preset-ig45')).toContainText('1,080 × 1,350');
  await expect(prints.getByTestId('v3-share-preset-a7')).toContainText(/74 × 105 mm.*ppi.*sharp/);
  await expect(prints.getByTestId('v3-share-preset-a0')).toContainText(/841 × 1189 mm.*ppi.*soft/);
  const facebook = platforms.getByRole('button', { name: 'Facebook', exact: true });
  await expect(facebook.locator('svg').first()).toBeVisible();
  await facebook.press('Enter');
  await expect(facebook).toHaveAttribute('aria-pressed', 'true');
  await expectCompactRows(social);

  await sheet.getByRole('radio', { name: 'All photos' }).click();
  const ratio = sheet.getByRole('textbox', { name: /Ratio, for example/ });
  await ratio.fill('wrong');
  await ratio.press('Enter');
  await expect(ratio).toHaveAttribute('aria-invalid', 'true');
  await ratio.fill('5:4');
  await ratio.press('Enter');
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Next photo', exact: true }).first().click();
  await expect(page.getByTestId('v3-share-photo-of')).toHaveText('Photo 2 of 2');
  const custom = info.project.name === 'phone'
    ? page.getByRole('tab', { name: 'Custom 5:4' })
    : page.getByTestId('v3-share-shape').filter({ hasText: 'Custom 5:4' });
  await expect(custom).toBeVisible();
});

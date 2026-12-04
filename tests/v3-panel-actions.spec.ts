import { expect, test, type Page } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

// Owner, 4 Dec 2026: "Done / Save / Delete buttons are often at the very bottom of the menus and hard to find", and a
// saved frame did not show on the photo. Edit's sub-panels keep one sticky action bar in view, on desktop and phone,
// and a frame saved with Done shows on the canvas and survives moving to another photo and back.

async function tab(page: Page, name: string) {
  await page.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('tab', { name: new RegExp(`^${name}`) })).toHaveAttribute('aria-selected', 'true');
}

async function goPick(page: Page, phone: boolean, n: number, of: number) {
  if (phone) {
    await page.getByTestId('v3-picks-open').click();
    await page.getByTestId('v3-picks-grid').locator('.v3-pick').nth(n - 1).click();
  } else await page.getByTestId(n > 1 ? 'v3-edit-next' : 'v3-edit-prev').click();
  await expect(page.getByTestId('v3-edit-position')).toContainText(`${n} of ${of}`);
}

test('Frame and a mask area keep Done, Cancel and Remove in view without scrolling', async ({ page }) => {
  await openEdit(page, 2);
  await tab(page, 'Frame');
  await page.getByTestId('v3-frame-r45').click();
  await expect(page.getByTestId('v3-frame-done')).toBeInViewport();
  await expect(page.getByTestId('v3-frame-cancel')).toBeInViewport();
  await page.getByTestId('v3-frame-cancel').click();

  await tab(page, 'Masks');
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  await expect(page.getByTestId('v3-mask-detail')).toBeVisible();
  await expect(page.getByTestId('v3-mask-remove')).toBeInViewport();
  await expect(page.getByTestId('v3-mask-done')).toBeInViewport();
  // Remove is in words, reached by keyboard, asks first, and is one Undo step.
  await page.getByTestId('v3-mask-remove').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('v3-mask-remove-yes')).toBeInViewport();
  await page.getByTestId('v3-mask-remove-yes').click();
  await expect(page.getByTestId('v3-mask-row')).toHaveCount(0);
});

test('a frame saved with Done shows on the canvas and survives switching photos', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  await openEdit(page, 2);
  await expect(page.getByTestId('v3-saved-frame')).toHaveCount(0);
  await tab(page, 'Frame');
  await page.getByTestId('v3-frame-r45').click();
  await page.getByTestId('v3-frame-done').click();
  await tab(page, 'Adjust');
  const framed = page.getByTestId('v3-saved-frame');
  await expect(framed).toBeVisible();
  const rect = (await framed.getAttribute('data-rect'))!.split(',').map(Number);
  expect((rect[2] - rect[0]) * 1200).toBeCloseTo(640, -1); // 4:5 of a 1200 × 800 photo

  await goPick(page, phone, 2, 2);
  await expect(page.getByTestId('v3-saved-frame')).toHaveCount(0);
  await goPick(page, phone, 1, 2);
  await expect(page.getByTestId('v3-saved-frame')).toHaveAttribute('data-rect', rect.map((v) => v.toFixed(4)).join(','));
});

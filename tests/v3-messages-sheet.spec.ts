import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Edit with the sheet (a phone; a tablet held upright): a message ("4 photos read") sits just above the sheet, over the
// row of words and buttons under the photo, never over the photo and never over the sheet's tabs (owner's wireframe
// review, 1 Dec: the message hid Auto, Adjust and Masks until it went). Drawn photos.

for (const size of [{ name: 'phone', w: 390, h: 844 }, { name: 'tablet upright', w: 820, h: 1180 }]) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.w, height: size.h }, hasTouch: true, isMobile: true });
    test(`${size.name}: a message sits above the Edit sheet, clear of its tabs and of the photo`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name === 'phone', 'sizes are set here');
      await page.goto('/v3.html');
      await expect(page.getByTestId('v3-heading').first()).toBeVisible({ timeout: 30_000 });
      await addEditPhotos(page, 2);
      await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).first().click({ timeout: 90_000 });
      await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
      const sheet = page.getByTestId('v3-edit-sheet');
      await expect(sheet).toHaveAttribute('data-sheet', 'peek');
      // Messages hide by themselves after 3 to 5 s (owner, 2 Dec), so the walk raises one now: Copy edit says "Edit copied."
      await page.keyboard.press('Control+Shift+C');
      const message = page.getByTestId('v3-message').filter({ hasText: 'Edit copied.' });
      await expect(message).toBeVisible();
      const m = (await message.boundingBox())!;
      const tabs = (await sheet.getByRole('tablist').boundingBox())!;
      const photo = (await page.locator('.v3-edit-place .v3-frame').boundingBox())!;
      testInfo.annotations.push({ type: size.name, description: `message ${Math.round(m.y)}–${Math.round(m.y + m.height)}, photo ends ${Math.round(photo.y + photo.height)}, tabs start ${Math.round(tabs.y)}` });
      expect(m.y + m.height, 'the message ends above the sheet tabs').toBeLessThanOrEqual(tabs.y + 1);
      expect(m.y, 'the message starts below the photo').toBeGreaterThanOrEqual(photo.y + photo.height - 1);
      // The tabs take a tap at once, and the message moves up with the sheet.
      await sheet.getByRole('tab', { name: /^Adjust/ }).click({ timeout: 5_000 });
      await expect(sheet).toHaveAttribute('data-sheet', 'half');
      if (await message.isVisible()) {
        const after = (await message.boundingBox())!, tabsNow = (await sheet.getByRole('tablist').boundingBox())!;
        expect(after.y + after.height).toBeLessThanOrEqual(tabsNow.y + 1);
      }
    });
  });
}

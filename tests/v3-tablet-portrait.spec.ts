import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// A tablet held upright (iPad Air, 820 × 1180, touch): the owner's tablet wireframe keeps the rail at the side and puts
// Edit's panel in a bottom sheet under the photo. V3 used the phone layout there (a tab bar and phone-sized controls on
// a 10-inch screen). Held sideways the same tablet docks the panel beside the photo. Drawn photos.

test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });

test('Tablet upright: the rail, and Edit\'s panel is a bottom sheet under a photo as wide as the screen allows', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the tablet size is set here');
  await openEdit(page, 2, { rest: true });
  const shell = page.locator('.v3-shell');
  await expect(shell).toHaveAttribute('data-layout', 'tablet');
  await expect(page.locator('.v3-rail')).toBeVisible();
  await expect(page.getByTestId('v3-tabbar')).toHaveCount(0);
  // The rail's Jobs button shows only on a phone held sideways (#2077); upright, Jobs is the bar along the bottom, so
  // only the buttons on screen are measured (as in v3-places).
  for (const button of await page.locator('.v3-rail-button:visible').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // The panel is the sheet, resting at peek, under the photo; the photo spans the stage beside the rail.
  const sheet = page.getByTestId('v3-edit-sheet');
  await expect(sheet).toHaveAttribute('data-sheet', 'peek');
  const m = await page.evaluate(() => {
    const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const frame = box('.v3-edit-place .v3-frame'), rail = box('.v3-rail'), sheetBox = box('[data-testid="v3-edit-sheet"]');
    return { share: (frame.width * frame.height) / (innerWidth * innerHeight), frameW: frame.width, frameBottom: frame.bottom, railR: rail.right, sheetTop: sheetBox.top, vw: innerWidth };
  });
  testInfo.annotations.push({ type: 'tablet upright', description: `photo ${(m.share * 100).toFixed(1)}% of the window, ${Math.round(m.frameW)} px wide` });
  expect(m.frameW, 'the photo takes the width beside the rail').toBeGreaterThanOrEqual(m.vw - m.railR - 2);
  expect(m.sheetTop, 'the sheet is under the photo').toBeGreaterThanOrEqual(m.frameBottom - 1);
  expect(m.share).toBeGreaterThanOrEqual(0.45);

  // A tap on a tab opens the sheet to half, as on a phone.
  await sheet.getByRole('tab', { name: /^Adjust/ }).click();
  await expect(sheet).toHaveAttribute('data-sheet', 'half');
  await expect(sheet.getByRole('tab', { name: /^Adjust/ })).toHaveAttribute('aria-selected', 'true');

  // Held sideways, the panel docks beside the photo again.
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(page.getByTestId('v3-edit-sheet')).toHaveCount(0);
  await expect(page.getByTestId('v3-dock-panel')).toBeVisible();
});

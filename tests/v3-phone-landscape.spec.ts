import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// A phone held sideways (844 × 390, touch): the owner's wireframe "Phone · Landscape" keeps the photo the biggest thing,
// places on the left and tools on the right. V3 used its tablet layout there and the row under the photo wrapped to
// three lines, leaving the photo a 472 × 200 strip (29% of the window). Drawn photos (v3-edit-helpers.ts).

test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

test('Phone landscape: the photo gets most of the height, the tools stay one line, Jobs opens from the rail', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the landscape size is set here; the phone project is portrait');
  await openEdit(page, 2, { rest: true });
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-layout', 'tablet');
  const m = await page.evaluate(() => {
    const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const frame = box('.v3-frame'), row = box('.v3-edit-place .v3-photo-row');
    return { share: (frame.width * frame.height) / (innerWidth * innerHeight), frameH: frame.height, rowH: row.height, rowBottom: row.bottom, vh: innerHeight };
  });
  test.info().annotations.push({ type: 'phone landscape', description: `photo ${(m.share * 100).toFixed(0)}% of the window, ${Math.round(m.frameH)} px tall; row ${Math.round(m.rowH)} px` });
  expect(m.share, 'the photo is the biggest thing on screen').toBeGreaterThanOrEqual(0.4);
  expect(m.rowH, 'the row under the photo is one line, not three').toBeLessThanOrEqual(60);
  expect(m.rowBottom, 'nothing spills below the window').toBeLessThanOrEqual(m.vh + 1);
  // The Jobs bar's line steps aside here; the rail's Jobs button opens the same list.
  await expect(page.getByTestId('v3-jobs-toggle')).toBeHidden();
  await page.getByTestId('v3-jobs-button').click();
  await expect(page.getByTestId('v3-jobs-list')).toBeVisible();
});

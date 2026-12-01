import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Touch targets on a tablet held sideways (owner's mobile and tablet wireframes: every control 44-48 px). The slider
// value you tap to type a number was a 32 px row; on touch it is a full-size target like the rest of the dock.

test.use({ viewport: { width: 1180, height: 820 }, hasTouch: true });

test('Tablet (touch): the slider value to type a number is at least 44 px tall', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the tablet size is set here; the phone project has its own sheet');
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Adjust/ }).first().click();
  const values = page.getByRole('button', { name: /^Type a value for / });
  await expect(values.first()).toBeVisible();
  const heights = await values.evaluateAll((all) => all.filter((e) => (e as HTMLElement).offsetParent).map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(heights.length).toBeGreaterThan(0);
  for (const h of heights) expect(h, `slider value heights ${heights.join(', ')}`).toBeGreaterThanOrEqual(44);
});

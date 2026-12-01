import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Phone Edit: the photo buttons under the picture are one row that scrolls sideways, and Full screen and Zoom to eye
// sat off its edge with no sign they were there (owner's wireframe review). While the row overflows, "More ›" is on
// screen at its end and brings the hidden buttons into view; then "‹ Back" returns. On a computer the row fits and
// there is no More. Drawn photos.

test('Edit photo buttons: "More" shows the buttons off the edge of a phone row, and only when the row overflows', async ({ page }, testInfo) => {
  await openEdit(page);
  const row = page.getByRole('toolbar', { name: 'Photo' });
  const more = page.getByTestId('v3-tools-more');
  if (testInfo.project.name !== 'phone') {
    await expect(more).toHaveCount(0);
    return;
  }
  const view = page.viewportSize()!;
  const full = row.getByRole('button', { name: /full screen/i });
  const inView = async () => {
    const box = await full.boundingBox();
    const clip = (await row.boundingBox())!;
    return Boolean(box && box.x >= clip.x - 1 && box.x + box.width <= clip.x + clip.width + 1);
  };
  // The row overflows: something is out of view, and More says so in words, inside the window, at touch size.
  expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth + 2), 'the phone row is wider than the screen').toBe(true);
  expect(await inView(), 'Full screen starts out of view').toBe(false);
  await expect(more).toBeVisible();
  await expect(more).toContainText('More');
  const box = (await more.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(view.width + 1);
  expect(box.height).toBeGreaterThanOrEqual(44);

  await more.click();
  await expect(more).toHaveAttribute('data-at-end', 'yes');
  await expect.poll(inView, { message: 'Full screen is in view after More' }).toBe(true);
  await expect(more).toContainText('Back');

  await more.click();
  await expect(more).toHaveAttribute('data-at-end', 'no');
  await expect.poll(() => row.evaluate((el) => el.scrollLeft), { message: 'Back returns to the start of the row' }).toBeLessThanOrEqual(2);
});

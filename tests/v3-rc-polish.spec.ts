import { expect, test, type Locator } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Rough edges from the release walkthrough of 1 Dec (phone 390 × 844), each checked where it was seen:
// - Edit's top bar: "Picks" ran into the ⋯ menu beside it ("Picks•••");
// - Choose: the "photos read" message lay over the filter chips at the top;
// - Share: after Save the progress was below the fold, so a long save showed nothing where the person was looking.
// Drawn photos.

const overlap = async (a: Locator, b: Locator) => {
  const x = (await a.boundingBox())!, y = (await b.boundingBox())!;
  return x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
};

test('Phone: messages clear of Choose\'s chips, Picks clear of the ⋯ menu, and a Share save shows its progress', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the phone layout');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2);
  // Choose: the message sits above the pick bar, not over the filter chips.
  const message = page.getByTestId('v3-message').first();
  await expect(message).toBeVisible();
  const chips = page.locator('.v3-filters').first();
  expect(await overlap(message, chips), 'the message is not over the filter chips').toBe(false);
  const bar = (await page.getByTestId('v3-pick-thumb').boundingBox())!; // on a phone the pick controls are in the thumb row
  const m = (await message.boundingBox())!;
  expect(m.y + m.height, 'the message ends above the pick controls').toBeLessThanOrEqual(bar.y + 1);

  // Edit: Picks (▦) and the ⋯ menu sit side by side.
  await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).first().click({ timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const picks = page.getByTestId('v3-picks-open');
  await expect(picks).toHaveAccessibleName(/Picks/);
  const menu = page.getByRole('button', { name: /More for this photo/ });
  expect(await overlap(picks, menu), 'Picks does not run into the ⋯ menu').toBe(false);
  expect((await picks.boundingBox())!.width).toBeGreaterThanOrEqual(43);

  // Share: Save brings the progress line into view.
  await page.getByTestId('v3-share-photo').click();
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', 'share');
  const download = page.waitForEvent('download', { timeout: 120_000 });
  await page.getByTestId('v3-share-save').click();
  await download;
  const progress = page.getByTestId('v3-share-progress').first();
  await expect(progress).toBeInViewport({ timeout: 10_000 });
});

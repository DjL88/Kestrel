import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Edit › Adjust › Colour › White balance (V2's Kelvin and eyedropper in V3). The drawn photos are JPEGs (v3-edit-helpers:
// synthetic, a blue-grey ground under a white sky), so the section says a JPEG has no recorded light and keeps relative
// Warmth and Tint; the kelvin slider only appears for a RAW with an estimate (unit-tested in
// src/core/whiteBalanceControl.test.ts, and in crates/kestrel-raw for the estimate itself).

async function colour(page: Page) {
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  await page.getByTestId('v3-adj-group-colour').click();
  // A phone shows one wide slider at a time; white balance is in "All sliders".
  const all = page.getByTestId('v3-adj-all');
  if (await all.count()) await all.click();
  await expect(page.getByTestId('v3-wb')).toBeVisible();
}

const warmth = (page: Page) => page.getByTestId('v3-adj-warmth').locator('input[type="range"]');

test('White balance: a JPEG says it has no recorded light; one click on a neutral spot sets Warmth and Tint as one Undo step', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openEdit(page, 1);
  await colour(page);
  await expect(page.getByTestId('v3-wb-source')).toHaveAttribute('data-source', 'relative');
  await expect(page.getByTestId('v3-wb-source')).toContainText('A JPEG keeps no record of the light');
  await expect(page.getByTestId('v3-wb-kelvin')).toHaveCount(0);

  // Pick: the hint is in the panel, never over the photo.
  await page.getByTestId('v3-wb-pick').click();
  await expect(page.getByTestId('v3-wb-pick')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('v3-wb-picking')).toBeVisible();
  const canvas = page.getByTestId('v3-edit-canvas');
  const img = canvas.locator('img').first();
  const box = (await img.count()) ? (await img.boundingBox())! : (await canvas.boundingBox())!;
  const panel = (await page.getByTestId('v3-wb-picking').boundingBox())!;
  const overlaps = panel.x < box.x + box.width && panel.x + panel.width > box.x && panel.y < box.y + box.height && panel.y + panel.height > box.y;
  expect(overlaps, 'the picking hint does not cover the photo').toBe(false);

  const before = Number(await warmth(page).inputValue());
  // The blue-grey ground, low on the left (clear of the sky and the subject).
  await page.mouse.click(box.x + box.width * 0.06, box.y + box.height * 0.5);
  // Picking ends with the click: nothing of the eyedropper stays.
  await expect(page.getByTestId('v3-wb-pick')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('v3-wb-picking')).toHaveCount(0);
  await expect(page.getByTestId('v3-wb-note')).toHaveText(/White balance set from the spot you picked|Set as far as the sliders go/);
  // A blue-grey spot is warmed.
  await expect.poll(async () => Number(await warmth(page).inputValue())).toBeGreaterThan(before + 0.04);
  await expect(page.getByTestId('v3-adj-group-colour')).toContainText('Changed');

  // One Undo step back; As shot clears Warmth and Tint.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+z');
  await expect.poll(async () => Number(await warmth(page).inputValue())).toBeCloseTo(before, 2);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => Number(await warmth(page).inputValue())).toBeGreaterThan(before + 0.04);
  await page.getByTestId('v3-wb-as-shot').click();
  await expect.poll(async () => Number(await warmth(page).inputValue())).toBe(0);
  await expect(page.getByTestId('v3-wb-as-shot')).toBeDisabled();

  // Esc stops picking without changing anything; the clipped white sky cannot be read and says so.
  await page.getByTestId('v3-wb-pick').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-wb-pick')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await page.getByTestId('v3-wb-pick').click();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.08);
  await expect(page.getByTestId('v3-wb-note')).toContainText('too bright, too dark or outside the photo');
  expect(await warmth(page).inputValue()).toBe('0');
  expect(errors).toEqual([]);
});

import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Choose: decisions, stars and picks can be undone (owner's release walkthrough, 1 Dec: "picks and rejects with
// Undo"). Ctrl/Cmd+Z takes back the last choice, Shift+Ctrl/Cmd+Z does it again, and the top bar has Undo and Redo in
// Choose. Drawn photos, shown one per tile.

test('Choose: Keep, Set aside and stars are undone with Ctrl+Z and redone; the top bar has Undo in Choose', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the keys and the top bar are checked on the computer layout');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first()).toBeVisible({ timeout: 90_000 });
  const tiles = page.getByTestId('v3-tile');
  await tiles.first().click();
  await page.getByTestId('v3-grid').focus();
  const first = await tiles.first().getAttribute('data-photo-id');
  const tile = (id: string | null) => page.locator(`[data-testid="v3-tile"][data-photo-id="${id}"]`);

  await page.keyboard.press('p');
  await expect(tile(first)).toContainText('Kept');
  await page.keyboard.press('x');
  await expect(tile(first)).toContainText('Set aside');
  await page.keyboard.press('3');

  await page.keyboard.press('Control+z'); // the 3 stars
  await page.keyboard.press('Control+z'); // Set aside, back to Kept
  await expect(tile(first)).toContainText('Kept');
  await expect(tile(first)).not.toContainText('Set aside');
  await page.keyboard.press('Control+z'); // Keep, back to undecided
  await expect(tile(first)).not.toContainText('Kept');
  await page.keyboard.press('Control+Shift+z');
  await expect(tile(first)).toContainText('Kept');

  // The top bar's Undo works in Choose too.
  const undo = page.getByRole('button', { name: 'Undo' }).first();
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(tile(first)).not.toContainText('Kept');
});

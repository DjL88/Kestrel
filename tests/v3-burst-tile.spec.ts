import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// A burst stack in Choose shows its picture. The "×N" badge on a stack tile once shared its class with the burst-compare
// overlay (position: fixed, full window, page-coloured), so the badge painted over the whole tile and every burst
// looked like an empty tile on every screen. Three drawn photos (no one's photo) are one burst.

test('Choose: a burst stack tile shows its picture, with the ×N badge as a small word', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading').or(page.getByTestId('v3-tabbar')).first()).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  // All measured: the three are stacked into one burst tile.
  await expect(page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first()).toBeVisible({ timeout: 60_000 });
  const tile = page.getByTestId('v3-tile').filter({ has: page.locator('.v3-burst-count') }).first();
  await expect(tile).toBeVisible({ timeout: 30_000 });
  await expect(tile.locator('.v3-burst-count')).toHaveText(/×3/);
  const img = tile.locator('[data-testid="v3-tile-picture"] img');
  await expect(img).toHaveJSProperty('complete', true, { timeout: 30_000 });
  // What is drawn at the middle of the picture is the picture itself, not something laid over it.
  const onTop = await img.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return at === el;
  });
  expect(onTop, 'the tile picture is what is on screen at its centre').toBe(true);
  const badge = await tile.locator('.v3-burst-count').boundingBox();
  const box = await tile.boundingBox();
  expect(badge!.height, 'the badge is a word-sized label, not the size of the tile').toBeLessThan(box!.height / 3);
});

import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Owner, 3 Dec 2026: "We should have a spinner or something to show a photo's quality is rendering." While the picture
// in Edit is still being refined, a chip with a turning ring sits in the photo's corner; once the exact picture is on
// screen it goes. Drawn photos only.

test('Edit: a busy chip shows while the picture is refined, and goes once it is exact', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  // Watch for the chip from before Edit opens, so a quick refine is not missed.
  await page.evaluate(() => {
    const w = window as unknown as { __busySeen: string[] };
    w.__busySeen = [];
    new MutationObserver(() => {
      const chip = document.querySelector('[data-testid="v3-canvas-busy"]');
      if (chip) w.__busySeen.push(`${chip.textContent}|${chip.querySelector('.v3-busy') ? 'ring' : 'none'}`);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await addEditPhotos(page, 2);
  await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  await expect(page.getByTestId('v3-canvas-busy')).toHaveCount(0);
  const seen = await page.evaluate(() => (window as unknown as { __busySeen: string[] }).__busySeen);
  expect(seen.length, 'the chip showed while the picture was refined').toBeGreaterThan(0);
  expect(seen.every((entry) => entry.endsWith('|ring')), 'it always carries the busy ring').toBe(true);
  expect(seen.some((entry) => /Refining detail|Making full detail|Full detail waiting/.test(entry)), seen.join(', ')).toBe(true);
  expect(errors).toEqual([]);
});

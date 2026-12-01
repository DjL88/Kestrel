import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Choose: a selected photo is never folded away inside a burst stack. Three drawn photos (v3-edit-helpers.ts) are one
// burst; while they are measured and the ranking settles, the stack's cover can change (#2104 saw the layout flip
// between one "Burst of 3" tile and three tiles, and the cover move). The photo the person selected must stay on screen
// as the selected tile the whole time, so Space opens what they see. Synthetic photos drawn in the page.

test('Choose: the selected photo stays the visible, selected tile of its burst while the ranking settles', async ({ page }, testInfo) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  const phone = testInfo.project.name === 'phone';

  // Select a photo at once, while the shoot is still being measured. On a phone a tap opens it full screen.
  const tile = page.getByTestId('v3-tile').last();
  const chosen = await tile.getAttribute('data-photo-id');
  expect(chosen).toBeTruthy();
  await tile.click();
  const large = page.getByTestId('v3-large');
  if (phone) {
    await expect(large).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(large).toBeHidden();
  }

  // Until every photo is measured (the Edit button offers all three) and a moment after, while the ranking settles:
  // exactly one tile is selected, and it is the chosen photo, on every check.
  const selectedNow = () => page.locator('[data-testid="v3-tile"][aria-selected="true"]').evaluateAll((tiles) => tiles.map((t) => t.getAttribute('data-photo-id')));
  const seen: string[] = [];
  const measured = page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first();
  const started = Date.now();
  let settledAt: number | null = null;
  while (Date.now() - started < 120_000) {
    const ids = await selectedNow();
    seen.push(ids.join(',') || '(none)');
    expect(ids, `selected tiles on screen, check ${seen.length}: ${seen.slice(-5).join(' → ')}`).toEqual([chosen]);
    if (settledAt === null && await measured.isVisible()) settledAt = Date.now();
    if (settledAt !== null && Date.now() - settledAt > 3_000) break;
    await page.waitForTimeout(100);
  }
  expect(settledAt, 'every photo measured').not.toBeNull();
  testInfo.annotations.push({ type: 'checks', description: `${seen.length} checks, all showed ${chosen} as the one selected tile` });

  // Space opens the large view of that photo, the one on screen.
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Space');
  await expect(large).toBeVisible();
  await expect(page.locator(`[data-testid="v3-tile"][data-photo-id="${chosen}"]`)).toHaveCount(1);
});

import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// "Exact" always means the exact picture is on screen (EditPicture.tsx ExactLayer). Picks edited in the background lane
// send a JPEG alone: they read Preview until opened, then the exact picture is rendered once from the kept working copy,
// with no slider moved. Drawn photos only (v3-edit-helpers.ts).

test('Edit my best: a background pick reads Preview, then Exact once its exact picture is drawn, with no slider moved', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the engine behaviour is the same on a phone; ← → are checked on the computer');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  await page.getByRole('button', { name: /^Edit my best 3\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();

  // Record any moment the status word says Exact while the engine has no exact picture (its data-seq is 0).
  await page.evaluate(() => {
    const w = window as unknown as { saidExactTooSoon: string[] };
    w.saidExactTooSoon = [];
    const check = () => {
      const word = document.querySelector('[data-testid="v3-render-state"]');
      if (word?.getAttribute('data-render') === 'exact' && word.getAttribute('data-seq') === '0') w.saidExactTooSoon.push(word.textContent ?? '');
    };
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-render', 'data-seq'] });
    check();
  });

  const word = page.getByTestId('v3-render-state');
  const layer = page.getByTestId('v3-exact-layer');
  // The first pick: the exact picture is drawn without any slider being moved, then the word reads Exact.
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 90_000 });
  await expect.poll(async () => Number(await layer.getAttribute('data-seq')), { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
  await expect(word).toHaveAttribute('data-render', 'exact');
  await expect(word).toContainText('Exact');

  // Wait until every pick is edited (the others in the background lane), then open the next one.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('g');
  const grid = page.getByTestId('v3-picks-grid');
  await expect(grid).toBeVisible();
  await expect(grid.getByRole('button', { name: /edit-/ })).toHaveCount(3);
  await expect(grid.getByText(/^(Editing|Waiting)$/)).toHaveCount(0, { timeout: 90_000 });
  await page.keyboard.press('Escape');
  await expect(grid).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 3');
  // This pick's own exact picture is drawn (the layer shows it only once it is this photo's), then the word says Exact.
  await expect(layer).toHaveClass(/is-showing/, { timeout: 60_000 });
  await expect(word).toHaveAttribute('data-render', 'exact');
  expect(Number(await word.getAttribute('data-seq'))).toBeGreaterThanOrEqual(1);

  expect(await page.evaluate(() => (window as unknown as { saidExactTooSoon: string[] }).saidExactTooSoon)).toEqual([]);
  expect(errors).toEqual([]);
});

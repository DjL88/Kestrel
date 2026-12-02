import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

for (const theme of ['dark', 'light'] as const) {
  test(`Choose keeps Show usable at phone widths in the ${theme} theme`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'Uses the touch layout.');
    await page.addInitScript((value) => localStorage.setItem('inflight.v3.settings', JSON.stringify({ theme: value })), theme);
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible();
    await expect(page.locator('.v3-shell')).toHaveAttribute('data-v2-theme', theme);
    await addEditPhotos(page, 2, { width: 320, height: 240 });
    const show = page.getByRole('combobox', { name: 'Show', exact: true });
    await expect(show).toHaveValue('all');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => show.evaluate((node) => {
        const target = node.getBoundingClientRect();
        const row = node.closest('.v3-filters')!.getBoundingClientRect();
        return Math.min(target.right, row.right, innerWidth) - Math.max(target.left, row.left, 0);
      }), `visible width at ${width}px`).toBeGreaterThanOrEqual(44);
      await expect.poll(async () => (await show.boundingBox())?.height, `height at ${width}px`).toBeGreaterThanOrEqual(44);
      const result = await new AxeBuilder({ page }).include('[data-testid="v3-choose-filter"]')
        .withRules(['target-size']).analyze();
      expect(result.violations, `axe target size at ${width}px`).toEqual([]);
    }
    await show.selectOption('kept');
    await expect(show).toHaveValue('kept');
    // Search shares the scrolling row: it stays large enough to type into, rather than shrinking to an icon.
    const search = page.getByTestId('v3-choose-search');
    await search.scrollIntoViewIfNeeded();
    await expect(search).toBeInViewport({ ratio: 0.95 });
    await expect.poll(async () => (await search.boundingBox())?.width).toBeGreaterThanOrEqual(96);
    await search.fill('edit-1');
    await expect(search).toHaveValue('edit-1');
  });
}

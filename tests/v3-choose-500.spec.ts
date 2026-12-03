import { expect, test } from '@playwright/test';

// Real file-input import and engine analysis of synthetic JPEGs. This is a browser
// Choose regression, not a 500-RAW installed-app or photographic recall benchmark.
test('500 photos: windowed far-end selection, offline decisions, Undo and counted filters', async ({ page, context }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const images = await page.evaluate(() => Array.from({ length: 500 }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 120; canvas.height = 80;
    const g = canvas.getContext('2d')!;
    g.fillStyle = `hsl(${i * 137.5 % 360} 35% 45%)`;
    g.fillRect(0, 0, 120, 80);
    // Unique, deterministic pixels: no duplicate-file shortcut and no model fixture.
    for (let bit = 0; bit < 9; bit++) {
      g.fillStyle = (i & (1 << bit)) ? '#eee' : '#111';
      g.fillRect(5 + bit * 12, 25, 8, 30);
    }
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }));
  const started = Date.now();
  await page.getByTestId('v3-add-input').setInputFiles(images.map((data, i) => ({
    name: `synthetic-${String(i + 1).padStart(3, '0')}.jpg`,
    mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64'),
  })));
  await expect(page.getByTestId('v3-choose-summary')).toContainText('All 500 measured', { timeout: 180_000 });
  console.log(`[choose-500:${info.project.name}] import and measurement ${Date.now() - started} ms (120x80 synthetic JPEGs)`);
  await page.getByLabel('Stack bursts').uncheck();
  const show = page.getByRole('combobox', { name: 'Show', exact: true });
  await show.selectOption('all');
  await expect(show.locator('option[value="all"]')).toContainText('(500)');
  await expect(show.locator('option[value="setAside"]')).toContainText('(0)');
  const grid = page.getByTestId('v3-grid');
  const tiles = page.getByTestId('v3-tile');
  expect(await tiles.count()).toBeLessThan(80);
  expect(await tiles.count()).toBeGreaterThan(0);

  await context.setOffline(true);
  await grid.focus();
  await page.keyboard.press('End');
  const selected = grid.locator('[data-testid="v3-tile"][aria-selected="true"]');
  await expect(selected).toBeVisible();
  const lastId = await selected.getAttribute('data-photo-id');
  expect(lastId).toBeTruthy();
  await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);
  // The active descendant must exist after virtual scrolling, on both layouts.
  await expect.poll(async () => grid.evaluate((el) => {
    const id = el.getAttribute('aria-activedescendant');
    return !!id && el.contains(document.getElementById(id));
  })).toBe(true);
  await page.keyboard.press('x');
  await expect(selected).toContainText('Set aside');
  await page.keyboard.press('Control+z');
  await expect(selected).not.toContainText('Set aside');
  await page.keyboard.press('p');
  await expect(selected).toContainText('Kept');
  await show.selectOption('kept');
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toHaveAttribute('data-photo-id', lastId!);
  await expect(show.locator('option[value="kept"]')).toContainText('(1)');
  await show.selectOption('all');
  await grid.focus();
  await page.keyboard.press('Home');
  await expect(selected).toBeVisible();
  await expect(selected).not.toHaveAttribute('data-photo-id', lastId!);
  await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeLessThan(100);
  expect(await tiles.count()).toBeLessThan(80);
  expect(errors).toEqual([]);
});

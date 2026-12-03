import { expect, test, type Locator } from '@playwright/test';

async function topPhoto(grid: Locator) {
  return grid.evaluate((element) => {
    const top = element.getBoundingClientRect().top;
    const tile = [...element.querySelectorAll<HTMLElement>('[data-photo-id]')]
      .find((photo) => photo.getBoundingClientRect().bottom > top + 2);
    if (!tile) return null;
    return { id: tile.dataset.photoId, offset: tile.getBoundingClientRect().top - top, width: tile.offsetWidth };
  });
}

test('Choose keeps the viewed photo through resize and regroup, but reveals on Home and End', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop viewport can resize in place');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  const images = await page.evaluate(() => Array.from({ length: 128 }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 120; canvas.height = 80;
    const g = canvas.getContext('2d')!;
    g.fillStyle = `hsl(${i * 137.5 % 360} 35% 45%)`;
    g.fillRect(0, 0, 120, 80);
    for (let bit = 0; bit < 7; bit += 1) {
      g.fillStyle = (i & (1 << bit)) ? '#eee' : '#111';
      g.fillRect(5 + bit * 12, 25, 8, 30);
    }
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }));
  await page.getByTestId('v3-add-input').setInputFiles(images.map((data, i) => ({
    name: `scroll-anchor-${String(i).padStart(3, '0')}.jpg`,
    mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64'),
  })));
  await expect(page.getByTestId('v3-choose-summary')).toContainText('All 128 measured', { timeout: 120_000 });
  await page.getByLabel('Stack bursts').uncheck();
  await page.getByTestId('v3-choose-filter').selectOption('all');

  const grid = page.getByTestId('v3-grid');
  await grid.focus();
  await page.keyboard.press('Home');
  const selected = grid.locator('[data-testid="v3-tile"][aria-selected="true"]');
  await expect(selected).toBeInViewport();
  const initial = await selected.getAttribute('id');
  await expect(grid).toHaveAttribute('aria-activedescendant', initial!);

  await grid.evaluate((element) => { element.scrollTop = 1500; });
  await expect(selected).toHaveCount(0);
  const anchor = await topPhoto(grid);
  expect(anchor?.id).toBeTruthy();
  const anchored = grid.locator(`[data-photo-id="${anchor!.id}"]`);
  await expect(anchored).toBeInViewport();

  const size = page.viewportSize()!;
  await page.setViewportSize({ width: size.width - 30, height: size.height - 6 });
  await expect.poll(async () => (await topPhoto(grid))?.width).not.toBe(anchor!.width);
  await expect(anchored).toBeInViewport();
  await expect.poll(() => anchored.evaluate((tile) => tile.getBoundingClientRect().top - tile.closest('.v3-grid')!.getBoundingClientRect().top))
    .toBeCloseTo(anchor!.offset, -1);
  await expect(selected).toHaveCount(0);

  await page.getByTestId('v3-groupbar').locator('[data-group-by="none"]').click();
  await expect(anchored).toBeInViewport();
  await expect(selected).toHaveCount(0);

  await grid.focus();
  await page.keyboard.press('Home'); // same id still selected in state, but explicitly reveal it again
  await expect(selected).toBeInViewport();
  await expect(grid).toHaveAttribute('aria-activedescendant', initial!);
  await page.keyboard.press('End');
  await expect(selected).toBeInViewport();
  await expect.poll(() => grid.getAttribute('aria-activedescendant')).not.toBe(initial);
  await expect.poll(() => grid.evaluate((element) => element.scrollTop)).toBeGreaterThan(1500);
});

import { expect, test } from '@playwright/test';

// Settings › Saving speed › Faster saves: off by default, says what it costs, and the engine follows it (the develop
// pool's memory figure comes from the setting while it is on). The pool size itself is unit-tested in v3LaneBudget.test.ts.
test('Faster saves: off by default, explained, and followed by the develop pool', async ({ page }) => {
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 60_000 });
  if (await page.getByTestId('v3-more-menu').count()) await page.getByTestId('v3-more-menu').click(); // phone: the ⋯ menu
  await page.getByTestId('v3-settings-button').first().click();
  const sw = page.getByTestId('v3-faster-saves');
  await expect(sw).not.toBeChecked();
  await expect(page.getByText('Faster saves (uses more memory)')).toBeVisible();
  await expect(page.getByText(/about 3\.5 GB more memory/)).toBeVisible();
  const pool = () => page.evaluate(() => (window as unknown as { __inflightV3: { engine: { developPool(): { memoryFrom: string } | null } } }).__inflightV3.engine.developPool());
  await sw.check();
  await expect.poll(async () => (await pool())?.memoryFrom).toBe('setting');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('inflight.v3.settings') ?? '{}').fasterSaves)).toBe(true);
  await sw.uncheck();
  await expect.poll(async () => (await pool())?.memoryFrom).not.toBe('setting');
});

import { expect, test } from '@playwright/test';

/**
 * A web engine too old to read photos (Safari before 16.4 on an un-updated Mac, or an old browser) is told so in plain
 * words before anything starts (src/core/webEngine.ts, src/v3/main.tsx): no engine, no workers, nothing read or written.
 * The Mac app starts from macOS 11, where Safari can be updated to 16.4; this is for a Mac that has not been. Desktop
 * project only: the check is the same on every layout.
 */
test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop', 'one layout is enough for a startup check'); });

test('without OffscreenCanvas (Safari before 16.4) the browser is told it is too old, and V3 does not start', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { Reflect.deleteProperty(globalThis, 'OffscreenCanvas'); });
  await page.goto('/v3.html');
  const notice = page.getByTestId('v3-engine-too-old');
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(notice.getByRole('heading', { level: 1 })).toHaveText('An update is needed');
  await expect(notice).toContainText('This browser is too old for InFlight.');
  await expect(notice).toContainText('Nothing was changed. Your photos are as they were.');
  await expect(page.getByTestId('v3-heading')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('in the desktop app the same check says how to update the Mac’s web engine', async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(globalThis, 'OffscreenCanvas');
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async (command: string) => { throw new Error(`no native command ${command} in this test`); },
      transformCallback: () => 0,
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    };
  });
  await page.goto('/v3.html');
  const notice = page.getByTestId('v3-engine-too-old');
  await expect(notice).toBeVisible({ timeout: 30_000 });
  await expect(notice).toContainText('On a Mac, install the latest Safari from Software Update.');
});

test('a current engine opens V3 as usual', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('v3-engine-too-old')).toHaveCount(0);
});

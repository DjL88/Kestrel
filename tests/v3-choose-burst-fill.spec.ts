import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Owner, 4 Dec: in Choose, after searching ("1 found") and expanding a burst ("Burst of 13 · every frame") with the
// "This photo" panel open, a black band appeared at the bottom of the window (content stopped about 85% down).
// Drawn photos (no one's photo) make one burst. The shell, the page and the Choose content must all reach the bottom
// edge of the window, before and after the search and the expansion, at a small desktop window and at phone sizes.

async function noGap(page: Page, label: string, fillsWindow = true) {
  const m = await page.evaluate(() => {
    const h = window.innerHeight;
    const bottomOf = (sel: string) => { const el = document.querySelector(sel); return el ? el.getBoundingClientRect().bottom : null; };
    const deepest = Math.max(...Array.from(document.querySelectorAll('[data-testid="v3-choose"], .v3-choose-dock'))
      .map((el) => el.getBoundingClientRect().bottom), 0);
    const scrolled = Array.from(document.querySelectorAll('html, body, .v3-root, .v3-shell-column')).filter((e) => e.scrollTop > 0).length;
    return { h, shell: bottomOf('.v3-shell'), root: bottomOf('.v3-root'), deepest, scroll: document.documentElement.scrollHeight, scrolled };
  });
  const why = JSON.stringify(m);
  expect(m.root ?? m.h, `${label}: the app reaches the bottom ${why}`).toBeGreaterThanOrEqual(m.h - 1);
  expect(m.shell ?? m.h, `${label}: the shell reaches the bottom ${why}`).toBeGreaterThanOrEqual(m.h - 1);
  expect(m.scrolled, `${label}: nothing has scrolled the shell up ${why}`).toBe(0);
  // A visually hidden label far down the grid must not make the page scrollable (that let a scroll slide the shell up).
  expect(m.scroll, `${label}: the page does not scroll ${why}`).toBeLessThanOrEqual(m.h + 1);
  // On a computer the Choose content ends near the window's foot (pick bar, messages), not at 85%.
  if (fillsWindow) expect(m.deepest, `${label}: the Choose content fills the window ${why}`).toBeGreaterThanOrEqual(m.h * 0.93);
}

async function start(page: Page) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading').or(page.getByTestId('v3-tabbar')).first()).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 6);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
}

for (const size of [{ width: 1000, height: 600 }, { width: 1280, height: 720 }]) {
  test(`Choose: search then expand a burst with This photo open leaves no gap at the bottom (${size.width}x${size.height})`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'the phone size is in the next test');
    await page.setViewportSize(size);
    await start(page);
    await noGap(page, 'start');
    await page.getByTestId('v3-choose-search').fill('edit');
    await expect(page.getByTestId('v3-search-note')).toBeVisible();
    await page.getByTestId('v3-tile').first().click();
    await expect(page.getByTestId('v3-dock-panel')).toBeVisible();
    await noGap(page, 'searched, This photo open');
    await page.getByTestId('v3-burst-expand').click();
    await expect(page.getByTestId('v3-tile')).toHaveCount(6);
    await expect(page.getByTestId('v3-message')).toHaveCount(0, { timeout: 30_000 });
    await noGap(page, 'burst expanded');
  });
}

test('Choose: search then expand a burst leaves no gap at the bottom on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone project only');
  await start(page);
  await page.getByTestId('v3-choose-search').fill('edit');
  await page.getByTestId('v3-burst-expand').click();
  await expect(page.getByTestId('v3-tile')).toHaveCount(6);
  await expect(page.getByTestId('v3-message')).toHaveCount(0, { timeout: 30_000 });
  await noGap(page, 'phone, burst expanded', false);
});

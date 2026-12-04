import { expect, test, type Page } from '@playwright/test';
import { measureDesktopDetail } from '../scripts/bench-desktop-detail.mjs';
import { addEditPhotos } from './v3-edit-helpers';

const inPage = (page: Page) => (script: string, args: unknown[] = []) =>
  page.evaluate(({ script, args }) => new Function(script)(...args), { script, args });

test('the installed-app benchmark drives Choose and 100% Edit in the production browser', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'installed app layout');
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2, { width: 4608, height: 3072 });
  await expect(page.getByRole('button', { name: /^Edit 2 picks?\b/ })).toBeEnabled();
  const detail = await measureDesktopDetail(inPage(page), 2, { editTimeoutMs: 60_000, detailTimeoutMs: 90_000 });
  expect(detail.outcome).toBe('covered');
  expect(detail.firstTileMs).toEqual(expect.any(Number));
  expect(detail.viewportMs).toBeGreaterThanOrEqual(detail.firstTileMs);
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-screen-word')).toHaveAttribute('data-covered', 'yes');
});

test('the desktop probe ignores coarse tiles and distinguishes a first tile from full coverage', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'same observer on both layouts');
  await page.setContent(`<button>Edit 2 picks</button><section data-testid="v3-edit">
    <div class="v3-frame"></div><span data-testid="v3-render-state" data-render="exact"></span>
    <canvas data-testid="v3-detail-tiles" data-step="2" data-count="1"></canvas>
    <span data-testid="v3-screen-word" data-covered="yes"></span></section>
    <script>
      const job = {kind:'edit-best',status:'running',done:0,total:2};
      window.__inflightV3 = { engine: {snapshot: () => ({jobs:[job]})} };
      document.querySelector('.v3-frame').ondblclick = () => {
        const canvas = document.querySelector('canvas'), word = document.querySelector('[data-covered]');
        setTimeout(() => { performance.mark('v3:detail-ready'); }, 20);
        setTimeout(() => { word.dataset.covered = 'no'; canvas.dataset.step = '1'; job.done = 1; }, 60);
        setTimeout(() => { job.done = 2; job.status = 'done'; word.dataset.covered = 'yes'; }, 210);
      };
    </script>`);
  const detail = await measureDesktopDetail(inPage(page), 2, { pollMs: 10, editTimeoutMs: 600, detailTimeoutMs: 1_500 });
  expect(detail.outcome).toBe('covered');
  expect(detail.stageReadyMs).toEqual(expect.any(Number));
  expect(detail.firstTileMs).toBeGreaterThan(detail.stageReadyMs);
  expect(detail.viewportMs).toBeGreaterThan(detail.firstTileMs + 80);
  expect(detail.batchAtZoom).toEqual({ status: 'running', done: 0, total: 2 });
  expect(detail.batchAtFirstTile).toEqual({ status: 'running', done: 1, total: 2 });
  expect(detail.batchAtViewport).toEqual({ status: 'done', done: 2, total: 2 });
});

test('an uncovered view is a timeout, not an instant full viewport', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'same observer on both layouts');
  await page.setContent(`<button>Edit 2 picks</button><section data-testid="v3-edit">
    <div class="v3-frame"></div><span data-testid="v3-render-state" data-render="exact"></span>
    <canvas data-testid="v3-detail-tiles" data-step="2" data-count="1"></canvas>
    <span data-testid="v3-screen-word" data-covered="yes"></span></section>`);
  const detail = await measureDesktopDetail(inPage(page), 2, { pollMs: 10, editTimeoutMs: 400, detailTimeoutMs: 150 });
  expect(detail).toMatchObject({ outcome: 'detail-timeout', firstTileMs: null, viewportMs: null });
  expect(await page.evaluate(() => '__v3DetailProbe' in window)).toBe(false);
});

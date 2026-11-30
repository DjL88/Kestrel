import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// The pixel readout (W01): one look tells a thumbnail waiting in the queue from a finished picture being enlarged.
// The Edit picture always says which source is on screen (data-source), how many pixels it has and how far it is
// enlarged; the engine times the queue wait, the develop and the analyse as user-timing measures. The overlay that
// shows all this in words is only there with ?debug=pixels. Synthetic JPEGs drawn in the page; nothing leaves it.

test.use({ deviceScaleFactor: 2 });
test.skip(({ isMobile }) => isMobile, 'Desktop canvas at 2× (the phone project has its own Edit specs)');

/** Record every source the Edit picture shows, frame by frame, from before Edit opens. */
async function watchSources(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __v3Sources: string[] }).__v3Sources = seen;
    const tick = () => {
      const el = document.querySelector<HTMLElement>('[data-testid="v3-edit-canvas"] [data-source]');
      const source = el?.dataset.source;
      if (source && seen[seen.length - 1] !== source) seen.push(source);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function openEditAt(page: Page, path: string) {
  await watchSources(page);
  await page.goto(path);
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  await page.getByRole('button', { name: /^Edit my best 3\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
}

test('Edit picture says its source: the thumbnail while queued, then the edited picture, with a real upscale', async ({ page }) => {
  await openEditAt(page, '/v3.html');
  const picture = page.locator('[data-testid="v3-edit-canvas"] [data-source]');
  await expect(picture).toHaveAttribute('data-source', /^(afterJpeg|exactBitmap|draft|tiles)$/, { timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });

  const sources = await page.evaluate(() => (window as unknown as { __v3Sources: string[] }).__v3Sources);
  const thumbAt = sources.indexOf('thumb512');
  const editedAt = sources.findIndex((s) => s === 'afterJpeg' || s === 'exactBitmap');
  expect(thumbAt, `sources seen: ${sources.join(' → ')}`).toBeGreaterThanOrEqual(0);
  expect(editedAt, `sources seen: ${sources.join(' → ')}`).toBeGreaterThan(thumbAt);

  await expect(picture).toHaveAttribute('data-upscale', /^\d+(\.\d+)?$/);
  const upscale = Number(await picture.getAttribute('data-upscale'));
  expect(Number.isFinite(upscale)).toBe(true);
  expect(upscale).toBeGreaterThan(0);
  await expect(picture).toHaveAttribute('data-source-px', /^\d+x\d+$/);

  const measures = await page.evaluate(() => performance.getEntriesByType('measure')
    .filter((m) => m.name === 'v3:develop' || m.name === 'v3:analyse' || m.name === 'v3:lock-wait')
    .map((m) => ({ name: m.name, duration: m.duration })));
  expect(measures.some((m) => (m.name === 'v3:develop' || m.name === 'v3:analyse') && m.duration > 0), JSON.stringify(measures)).toBe(true);
  expect(measures.some((m) => m.name === 'v3:lock-wait'), JSON.stringify(measures)).toBe(true);
  const report = `sources ${sources.join(' → ')}; upscale ${upscale}; ${measures.map((m) => `${m.name} ${Math.round(m.duration)} ms`).join(', ')}`;
  test.info().annotations.push({ type: 'pixels', description: report });
  console.log(`[v3-pixels] ${report}`);

  // Off by default: no overlay in the page at all.
  await expect(page.getByTestId('v3-pixel-debug')).toHaveCount(0);
});

test('With ?debug=pixels the readout is on screen in words', async ({ page }) => {
  await openEditAt(page, '/v3.html?debug=pixels');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const overlay = page.getByTestId('v3-pixel-debug');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText(/Source (afterJpeg|exactBitmap|draft|tiles)/);
  await expect(overlay).toContainText(/Upscale \d+(\.\d+)?×/);
  await expect(overlay).toContainText(/Analyse \d+ ms/);
});

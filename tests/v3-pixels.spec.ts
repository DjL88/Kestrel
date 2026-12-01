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

/** The long edge of a `data-source-px` value ("512x341"). */
function longEdge(px: string | null): number {
  const [width, height] = (px ?? '').split('x').map(Number);
  return Math.max(width, height);
}

async function openEditAt(page: Page, path: string) {
  await watchSources(page);
  await page.goto(path);
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  await page.getByRole('button', { name: /^Edit 3 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
}

test('Edit picture says its source: the thumbnail while queued, then the edited picture, with a real upscale', async ({ page }) => {
  await openEditAt(page, '/v3.html');
  const picture = page.locator('[data-testid="v3-edit-canvas"] [data-source]');
  await expect(picture).toHaveAttribute('data-source', /^(afterJpeg|exactBitmap|draft|tiles)$/, { timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });

  const sources = await page.evaluate(() => (window as unknown as { __v3Sources: string[] }).__v3Sources);
  // While queued the picture is the thumbnail, or the camera's mid preview once Choose has made it (W03).
  const thumbAt = sources.findIndex((s) => s === 'thumb512' || s === 'screenPreview');
  const editedAt = sources.findIndex((s) => s === 'afterJpeg' || s === 'exactBitmap');
  expect(thumbAt, `sources seen: ${sources.join(' → ')}`).toBeGreaterThanOrEqual(0);
  expect(editedAt, `sources seen: ${sources.join(' → ')}`).toBeGreaterThan(thumbAt);

  await expect(picture).toHaveAttribute('data-upscale', /^\d+(\.\d+)?$/);
  await expect(picture).toHaveAttribute('data-source-px', /^\d+x\d+$/);
  // The upscale matches the geometry on screen: the picture's drawn long edge × 2 (the screen) over the source's long edge.
  const upscale = Number(await picture.getAttribute('data-upscale'));
  const box = (await picture.boundingBox())!;
  const expected = (Math.max(box.width, box.height) * 2) / longEdge(await picture.getAttribute('data-source-px'));
  expect(Math.abs(upscale - expected), `data-upscale ${upscale}, geometry ${expected.toFixed(3)}`).toBeLessThanOrEqual(0.01);

  const measures = await page.evaluate(() => performance.getEntriesByType('measure')
    .filter((m) => m.name === 'v3:develop' || m.name === 'v3:analyse' || m.name === 'v3:lock-wait')
    .map((m) => ({ name: m.name, duration: m.duration })));
  expect(measures.some((m) => (m.name === 'v3:develop' || m.name === 'v3:analyse') && m.duration > 0), JSON.stringify(measures)).toBe(true);
  // Each on its own: a JPEG develops in about 0 ms, so the line above alone would pass on the analyse with no develop measure.
  expect(measures.some((m) => m.name === 'v3:develop' && Number.isFinite(m.duration) && m.duration >= 0), JSON.stringify(measures)).toBe(true);
  expect(measures.some((m) => m.name === 'v3:analyse' && m.duration > 0), JSON.stringify(measures)).toBe(true);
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

test('Choose large view says its source: the 512 px thumbnail or the mid preview, with the upscale of the picture as drawn (contained, so enlarged)', async ({ page }) => {
  // A big window, so the large view's frame is bigger than the thumbnail and the img enlarges it to fill.
  await page.setViewportSize({ width: 2200, height: 1400 });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  // Since the round-2 train a double click opens the photo in Edit; Space opens the large view (as in v3-choose).
  // Select by keyboard, not by clicking a tile: the three drawn photos are stacked into one burst, and its cover (and
  // the tiles' sizes) can still change after "All measured" while the ranking settles, so a click could land on a tile
  // that was then folded away, leaving nothing selected and Space opening nothing (seen 5 in 40 runs under load).
  // Home selects the first photo of the list by id, wherever its tile is drawn.
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Home');
  // (Its tile can be folded into the stack a moment later; the selection is the photo, so Space still opens it.)
  await page.keyboard.press('Space');
  const large = page.getByTestId('v3-large');
  await expect(large).toBeVisible();
  const picture = large.locator('img[data-source]');
  // The grid thumbnail, until the camera's mid preview (or the picture at 2,048 px) is made for the selected photo (W03).
  await expect(picture).toHaveAttribute('data-source', /^(thumb512|screenPreview)$/);
  await expect(picture).toHaveAttribute('data-source-px', /^\d+x\d+$/, { timeout: 30_000 });
  await expect(picture).toHaveAttribute('data-upscale', /^\d+(\.\d+)?$/);
  // The img is object-fit: contain, so the picture is drawn at the contain ratio of its box, enlarged when the box is
  // bigger than the picture. On a 2× screen: that ratio × 2. Read in one go, so a swap to the mid preview cannot split it.
  // While a new picture loads (the thumbnail swapped for the mid preview) its size is not known yet and both attributes
  // are empty: that read is "not ready" (null), never NaN. The check uses the very read that satisfied the poll, so a
  // swap between two reads cannot split it (it failed once with "Received NaN").
  const read = () => picture.evaluate((img) => {
    if (!/^\d+x\d+$/.test(img.dataset.sourcePx ?? '') || !/^\d+(\.\d+)?$/.test(img.dataset.upscale ?? '')) return null;
    const [width, height] = (img.dataset.sourcePx ?? '').split('x').map(Number);
    const box = img.getBoundingClientRect();
    const expected = Math.min(box.width / width, box.height / height) * 2;
    const upscale = Number(img.dataset.upscale);
    return { source: img.dataset.source ?? '', width, height, boxWidth: box.width, boxHeight: box.height, expected, upscale };
  });
  const settled: { read: Awaited<ReturnType<typeof read>> } = { read: null };
  await expect.poll(async () => {
    const now = await read();
    if (now && Math.abs(now.upscale - now.expected) <= 0.01) settled.read = now;
    return settled.read !== null;
  }, { timeout: 30_000 }).toBe(true);
  const r = settled.read!;
  expect(Math.abs(r.upscale - r.expected), `data-upscale ${r.upscale}, geometry ${r.expected.toFixed(3)}`).toBeLessThanOrEqual(0.01);
  console.log(`[v3-pixels] large view ${r.source} ${r.width}x${r.height} in ${Math.round(r.boxWidth)}x${Math.round(r.boxHeight)} CSS px: upscale ${r.upscale}`);
  // The box is bigger than the thumbnail, so the thumbnail is drawn enlarged: more than the screen's 2× alone.
  if (r.source === 'thumb512') {
    expect(r.upscale, `the thumbnail drawn larger than its pixels in a ${Math.round(r.boxWidth)}x${Math.round(r.boxHeight)} box`).toBeGreaterThan(2);
  }
});

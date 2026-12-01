import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Sharp at every zoom (owner, 1 Dec: "on the exe the full preview is still soft"). On a Windows laptop at 150% (1920 ×
// 1080 CSS, devicePixelRatio 1.5) and on a 4K monitor at 150% (2560 × 1440 CSS), the picture drawn at Fit, in the
// window and full screen, has at least one source pixel per device pixel (data-upscale ≤ 1): the working copy is sized
// to the screen's device pixels (rawSource.ts workingEdgeFor), never an enlarged 2560 px copy. Between Fit and 100% the
// detail tiles are made at a step that still fills every device pixel (canvasView.ts detailStep). Synthetic JPEGs
// drawn in the page; nothing leaves it.

test.use({ deviceScaleFactor: 1.5 });
test.skip(({ isMobile }) => isMobile, 'Windows scaling on a computer (the phone project has its own Edit specs)');

async function openEdit(page: Page, size: { width: number; height: number }) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1.5);
  await addEditPhotos(page, 1, size);
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 120_000 });
}

/** The drawn picture: its source, its pixels and device pixels per source pixel, measured from the page's own geometry. */
async function drawn(page: Page) {
  const picture = page.locator('[data-testid="v3-edit-canvas"] [data-source]');
  await expect(picture).toHaveAttribute('data-upscale', /^\d+(\.\d+)?$/);
  const source = await picture.getAttribute('data-source');
  const px = (await picture.getAttribute('data-source-px'))!.split('x').map(Number);
  const box = (await picture.boundingBox())!;
  const devicePerSource = (Math.max(box.width, box.height) * 1.5) / Math.max(px[0], px[1]);
  return { source, px, devicePerSource, upscale: Number(await picture.getAttribute('data-upscale')) };
}

async function fullScreenFit(page: Page) {
  await page.getByTestId('v3-full-screen').click();
  await page.getByTestId('v3-zoom-fit').click().catch(() => {});
  await page.waitForTimeout(500);
}

test('Fit at 150% on a 1920 × 1080 laptop: the exact picture is never enlarged, in the window or full screen', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openEdit(page, { width: 6000, height: 4000 });
  const inWindow = await drawn(page);
  expect(inWindow.source).toBe('exactBitmap');
  expect(inWindow.devicePerSource, `in the window: ${JSON.stringify(inWindow)}`).toBeLessThanOrEqual(1.001);
  expect(inWindow.upscale).toBeLessThanOrEqual(1);
  await fullScreenFit(page);
  const full = await drawn(page);
  expect(full.devicePerSource, `full screen: ${JSON.stringify(full)}`).toBeLessThanOrEqual(1.001);
  expect(full.upscale).toBeLessThanOrEqual(1);
});

test('Fit full screen on a 4K monitor at 150%: the working copy is longer than 2560 px, so still never enlarged', async ({ page }) => {
  test.setTimeout(240_000);
  // 2560 × 1440 CSS at 1.5 = 3840 × 2160 device pixels: a 3:2 photo full screen at Fit is about 3000 device px wide.
  await page.setViewportSize({ width: 2560, height: 1440 });
  await openEdit(page, { width: 6000, height: 4000 });
  await fullScreenFit(page);
  const full = await drawn(page);
  expect(full.source).toBe('exactBitmap');
  expect(Math.max(full.px[0], full.px[1]), 'longer than the old 2560 px working copy').toBeGreaterThan(2560);
  expect(full.devicePerSource, `full screen 4K: ${JSON.stringify(full)}`).toBeLessThanOrEqual(1.001);
  expect(full.upscale).toBeLessThanOrEqual(1);
});

test('Between Fit and 100% at 150%: detail tiles at a step that fills every device pixel, and they cover the view', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openEdit(page, { width: 6000, height: 4000 });
  const level = page.getByTestId('v3-zoom-level');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  // Step in until the review picture would be enlarged (its 2560 px are 0.43 of 6000), but well short of 100%.
  for (let i = 0; i < 6; i += 1) {
    const percent = Number((await level.textContent())!.replace(/\D/g, ''));
    if (percent * 1.5 / 100 > (2560 / 6000) * 1.1) break;
    await page.keyboard.press('+');
    await page.waitForTimeout(150);
  }
  const percent = Number((await level.textContent())!.replace(/\D/g, ''));
  expect(percent).toBeLessThan(67);
  const tiles = page.getByTestId('v3-detail-tiles');
  await expect(tiles).toHaveCount(1);
  const step = Number(await tiles.getAttribute('data-step'));
  // At least one tile pixel per device pixel, and the coarsest such step.
  expect((percent / 100) * 1.5 * step).toBeLessThanOrEqual(1.02);
  expect((percent / 100) * 1.5 * step * 2).toBeGreaterThan(0.98);
  await expect(page.getByTestId('v3-screen-word')).toHaveAttribute('data-covered', 'yes', { timeout: 120_000 });
  await expect(page.locator('[data-testid="v3-edit-canvas"] [data-source]')).toHaveAttribute('data-source', 'tiles');
  // Another step without panning (in one stop, then back): every tile of the new grid is asked for, even those whose
  // origin matches a tile of the old one, so the view is covered again with nothing moved.
  for (const key of ['+', '-']) {
    const before = await tiles.getAttribute('data-step');
    await page.keyboard.press(key);
    await expect(tiles).not.toHaveAttribute('data-step', before!, { timeout: 10_000 });
    await expect(page.getByTestId('v3-screen-word')).toHaveAttribute('data-covered', 'yes', { timeout: 120_000 });
  }
});

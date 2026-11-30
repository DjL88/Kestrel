import { expect, test, type Locator, type Page } from '@playwright/test';
import { mosaic, withPreview } from './rawFixture';

// The screen-size preview (W03): Choose's large view, the side panel and Edit before the analyse show the camera's mid
// preview (a RAW) or the picture at 2,048 px (a JPEG), not the 512 px grid thumbnail. Synthetic pictures only, drawn in
// the page; the RAW is the synthetic DNG mosaic carrying a drawn 1,620 x 1,080 camera-style preview.
// `upscale` = the picture's long edge on screen in device pixels / the long edge of the picture shown (> 1 = enlarged).

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

async function drawnJpeg(page: Page, width: number, height: number, quality = 0.9): Promise<Buffer> {
  const data = await page.evaluate(({ w, h, q }) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d')!;
    const gradient = g.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, '#2b4a6f'); gradient.addColorStop(1, '#d9b37a');
    g.fillStyle = gradient; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 200; k += 1) { // fine lines, so a soft enlargement and a sharp picture differ
      g.strokeStyle = k % 2 ? '#111' : '#eee'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(w * 0.3 + k * 3, h * 0.3); g.lineTo(w * 0.3 + k * 3, h * 0.7); g.stroke();
    }
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(w / 2, h / 2, Math.min(w, h) / 10, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', q).split(',')[1];
  }, { w: width, h: height, q: quality });
  return Buffer.from(data, 'base64');
}

/**
 * The img's own size, the picture's size on screen in CSS px (the img is `object-fit: contain` in its box), and the
 * upscale at the page's device pixel ratio.
 */
async function shown(img: Locator) {
  return img.evaluate((element: HTMLImageElement) => {
    const rect = element.getBoundingClientRect();
    const { naturalWidth: w, naturalHeight: h } = element;
    const fit = w > 0 && h > 0 ? Math.min(rect.width / w, rect.height / h) : 0;
    return {
      naturalWidth: w, naturalHeight: h,
      cssWidth: Math.round(w * fit), cssHeight: Math.round(h * fit),
      upscale: fit > 0 ? Math.round(fit * devicePixelRatio * 100) / 100 : null,
    };
  });
}

async function naturalOf(img: Locator) {
  return img.evaluate((element: HTMLImageElement) => (element.complete ? Math.max(element.naturalWidth, element.naturalHeight) : 0));
}

test('a large JPEG: the side panel, the large view and Edit before the analyse show it at 2,048 px', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Measured at 1440 x 900 on the desktop project.');
  const errors = await open(page);
  const jpeg = await drawnJpeg(page, 3600, 2400);
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'big-3600.jpg', mimeType: 'image/jpeg', buffer: jpeg }]);
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });

  const tileImg = page.getByTestId('v3-tile').first().locator('img');
  await expect.poll(() => naturalOf(tileImg), { timeout: 30_000 }).toBeGreaterThan(0);
  const thumbLong = await naturalOf(tileImg);
  expect(thumbLong).toBeLessThanOrEqual(512);

  await page.getByTestId('v3-tile').first().click();
  const loupe = page.getByTestId('v3-loupe-image');
  await expect.poll(() => naturalOf(loupe), { timeout: 30_000 }).toBe(2048);

  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('v3-large')).toBeVisible();
  const large = page.getByTestId('v3-large-image');
  await expect.poll(() => large.evaluate((element: HTMLImageElement) => element.naturalWidth), { timeout: 30_000 }).toBe(2048);
  const largeNow = await shown(large);
  // The same box with the 512 px thumbnail in it (what main showed): its long edge on screen over the thumbnail's.
  const largeBefore = Math.round((Math.max(largeNow.cssWidth, largeNow.cssHeight) * 2 / thumbLong) * 100) / 100;
  console.log(`W03 large view: ${JSON.stringify(largeNow)}; upscale before (512 thumb) ${largeBefore}, after ${largeNow.upscale}`);
  expect(largeNow.upscale).not.toBeNull();
  expect(largeNow.upscale!).toBeLessThan(largeBefore);
  await page.keyboard.press('Escape');

  // Edit: sample the picture every frame from the moment Edit opens until the analysed "after" is on screen.
  await page.evaluate(() => {
    const samples: { natural: number; content: number; after: boolean }[] = [];
    (window as unknown as { __w03: typeof samples }).__w03 = samples;
    const tick = () => {
      const img = document.querySelector<HTMLImageElement>('[data-testid="v3-edit-image"]');
      const content = document.querySelector<HTMLElement>('.v3-canvas-content');
      const after = Boolean(document.querySelector('[data-testid="v3-view-label"]'));
      if (img && content && img.complete && img.naturalWidth > 0) {
        samples.push({ natural: img.naturalWidth, content: Math.round(content.getBoundingClientRect().width), after });
      }
      if (!after || samples.length < 2) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByRole('button', { name: /^Edit my best 1\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 90_000 });
  const samples = await page.evaluate(() => (window as unknown as { __w03: { natural: number; content: number; after: boolean }[] }).__w03);
  const waiting = samples.filter((sample) => !sample.after);
  console.log(`W03 Edit before the analyse: ${JSON.stringify(waiting.slice(0, 3))} (${waiting.length} frames)`);
  expect(waiting.length, 'Edit showed a picture before the analyse').toBeGreaterThan(0);
  const best = waiting.reduce((a, b) => (b.content > a.content ? b : a));
  expect(best.natural).toBe(2048);
  expect(best.content).toBeGreaterThan(512);
  console.log(`W03 Edit upscale before the analyse: before (512 thumb, fit at 512 CSS px) ${Math.round((512 * 2 / 512) * 100) / 100}, after ${Math.round((best.content * 2 / best.natural) * 100) / 100}`);
  // The source words never overstate: a JPEG's are the file's size once analysed, nothing about RAW.
  await expect(page.getByTestId('v3-source')).not.toContainText(/RAW/);
  expect(errors).toEqual([]);
});

test('a RAW with a mid preview inside: the side panel and the large view show it (long edge 1,620 px)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Measured at 1440 x 900 on the desktop project.');
  const errors = await open(page);
  const mid = await drawnJpeg(page, 1620, 1080, 0.85);
  await page.getByTestId('v3-add-input').setInputFiles([
    { name: 'DSC_0001.dng', mimeType: 'application/octet-stream', buffer: withPreview(mosaic, mid) },
  ]);
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  await page.getByTestId('v3-tile').first().click();
  const loupe = page.getByTestId('v3-loupe-image');
  // The synthetic DNG records a quarter turn (Orientation 6), so the 1,620 x 1,080 preview shows upright as 1,080 x 1,620.
  await expect.poll(() => naturalOf(loupe), { timeout: 30_000 }).toBe(1620);
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Space');
  const large = page.getByTestId('v3-large-image');
  await expect.poll(() => naturalOf(large), { timeout: 30_000 }).toBeGreaterThanOrEqual(1500);
  console.log(`W03 RAW large view: ${JSON.stringify(await shown(large))}`);
  // Still said plainly: this is the camera's preview, not the RAW.
  await expect(page.getByTestId('v3-this-photo')).toContainText(/preview/i);
  expect(errors).toEqual([]);
});

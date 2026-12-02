import { expect, test, type Page } from '@playwright/test';
import jpeg from 'jpeg-js';

// Owner, 1 Dec 2026, on a 150% Windows screen: "Detail at 100%: it says full detail but it still doesn't look it". 100%
// was one original pixel per CSS pixel, so every pixel was drawn x1.5. Now 100% is one original pixel per device pixel,
// as in other editors on a high-density screen. Pixel probe: a drawn photo of 1-pixel black and white stripes (PNG,
// lossless; no one's photo), zoomed to 100% at deviceScaleFactor 1.5, and the screenshot's device pixels read back. At
// one original pixel per device pixel the stripes alternate pixel by pixel; at x1.5 they would not.

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });

async function addStripes(page: Page, width: number, height: number) {
  const data = await page.evaluate(({ width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const image = g.createImageData(width, height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const v = x % 2 ? 230 : 25;
      image.data[i] = v; image.data[i + 1] = v; image.data[i + 2] = v; image.data[i + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  }, { width, height });
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'stripes.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
}

/** Mean absolute difference between horizontally neighbouring device pixels in the middle of the canvas (0..255). */
async function stripeContrast(page: Page): Promise<number> {
  const box = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
  // Whole device pixels at 1.5x: CSS coordinates on multiples of 2.
  const even = (v: number) => Math.round(v / 2) * 2;
  const clip = { x: even(box.x + box.width / 2 - 60), y: even(box.y + box.height / 2 - 20), width: 120, height: 40 };
  const shot = jpeg.decode(await page.screenshot({ clip, type: 'jpeg', quality: 100, scale: 'device' }), { useTArray: true });
  let sum = 0, n = 0;
  for (let y = 4; y < shot.height - 4; y += 1) for (let x = 4; x < shot.width - 5; x += 1) {
    const i = (y * shot.width + x) * 4;
    sum += Math.abs(shot.data[i + 1] - shot.data[i + 5]); n += 1;
  }
  return sum / n;
}

test('Edit at 100% on a 150% screen: one original pixel per device pixel, and the words say sensor/full detail without enlarging', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the density is checked on the computer');
  test.setTimeout(240_000);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1.5);
  await addStripes(page, 3200, 2134);
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('z');
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  // Full detail lands (the 2560 px review picture holds less than 3200 device pixels across), and nothing is enlarged.
  const screen = page.getByTestId('v3-screen-word');
  await expect(screen).toHaveAttribute('data-covered', 'yes', { timeout: 120_000 });
  await expect(screen).toHaveText('On screen: full detail');
  await page.waitForTimeout(500);
  const contrast = await stripeContrast(page);
  console.log(`stripe contrast at 100% on a 1.5x screen: ${contrast.toFixed(1)} of 234`);
  // Pixel by pixel alternation keeps the 234-level step (16 and 250); drawn in the scaled layer they read 30, blended at fractional device positions.
  expect(contrast).toBeGreaterThan(200);
});

test('a wide high-density view gets exact tiles all the way to its edges at 100%', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the large viewport is checked on the computer');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 3500, height: 1850 });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addStripes(page, 5760, 3600);
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('z');
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  const tiles = page.getByTestId('v3-detail-tiles');
  await expect.poll(async () => Number(await tiles.getAttribute('data-count')), { timeout: 120_000 }).toBeGreaterThan(48);
  const screen = page.getByTestId('v3-screen-word');
  await expect(screen).toHaveAttribute('data-covered', 'yes');

  const navigator = page.getByTestId('v3-navigator');
  const position = await navigator.locator('button').getAttribute('style');
  await navigator.click({ position: { x: 6, y: 6 } });
  await expect(navigator.locator('button')).not.toHaveAttribute('style', position!);
  await expect(screen).toHaveAttribute('data-covered', 'yes', { timeout: 60_000 });
  await expect.poll(async () => Number(await tiles.getAttribute('data-count'))).toBeGreaterThan(48);
});

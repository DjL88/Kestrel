import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// InFlight V3 smoke: the page opens, offers "Add photos", and a small JPEG becomes a photo tile. V3 uses no model, so
// nothing here needs the stand-in models the V2 specs use. Test ids (data-testid) agreed with the V3 UI:
// 'v3-heading', 'v3-add-input' (the hidden <input type=file>) and 'v3-tile' (each photo tile).

test('V3 opens, offers Add photos, and shows a tile for an added JPEG', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');

  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveTitle(/InFlight V3/);
  const add = page.getByRole('button', { name: /add photos/i }).or(page.getByLabel(/add photos/i)).first();
  await expect(add).toBeVisible();

  // A real camera JPEG with EXIF (tests/fixtures/exif-photo.jpg, also used by the V2 specs), plus one drawn here so the
  // spec does not depend on a single fixture's decoder path.
  const shot = readFileSync('tests/fixtures/exif-photo.jpg');
  const drawn = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320; canvas.height = 213;
    const g = canvas.getContext('2d')!;
    const gradient = g.createLinearGradient(0, 0, 320, 213);
    gradient.addColorStop(0, '#2b4a6f'); gradient.addColorStop(1, '#d9b37a');
    g.fillStyle = gradient; g.fillRect(0, 0, 320, 213);
    g.fillStyle = '#1a1a1a'; g.beginPath(); g.arc(160, 106, 40, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles([
    { name: 'DSC_0001.jpg', mimeType: 'image/jpeg', buffer: shot },
    { name: 'drawn.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(drawn, 'base64') },
  ]);

  const tiles = page.getByTestId('v3-tile');
  await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
  await expect(tiles).toHaveCount(2, { timeout: 60_000 });
  expect(errors, 'no uncaught page errors').toEqual([]);
});

test('V3 never asks for a model file', async ({ page }) => {
  const modelRequests: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (/\/models\/|\.onnx(\?|$)/.test(url)) modelRequests.push(url);
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles([
    { name: 'DSC_0001.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/fixtures/exif-photo.jpg') },
  ]);
  await expect(page.getByTestId('v3-tile').first()).toBeVisible({ timeout: 60_000 });
  expect(modelRequests).toEqual([]);
});

test('V3 measures a RAW with no preview inside from its sensor data, rather than calling it unreadable', async ({ page }) => {
  // tests/fixtures/synthetic-z8.dng is a lawful synthetic mosaic with no embedded JPEG.
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const canDevelop = await page.evaluate(() => typeof WebAssembly !== 'undefined' && typeof Worker !== 'undefined');
  test.skip(!canDevelop, 'this browser cannot run the RAW decoder');
  await page.getByTestId('v3-add-input').setInputFiles([
    { name: 'synthetic-z8.dng', mimeType: 'image/x-adobe-dng', buffer: readFileSync('tests/fixtures/synthetic-z8.dng') },
  ]);
  const tile = page.getByTestId('v3-tile').first();
  await expect(tile).toBeVisible({ timeout: 60_000 });
  await expect(tile.locator('img')).toBeVisible({ timeout: 120_000 });
  await expect(tile).not.toHaveAttribute('aria-label', /could not read/i);
});

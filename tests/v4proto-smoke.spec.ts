import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// InFlight V4 prototype smoke: the page opens on its own engine, a JPEG becomes a tile, the brand logo shows and the Add
// place is in the navigation, and no model file is ever requested (classical maths only).

test('V4 prototype opens, takes a photo, and never asks for a model file', async ({ page }) => {
  const errors: string[] = [];
  const modelRequests: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (/\/models\/|\.onnx(\?|$)/.test(request.url())) modelRequests.push(request.url()); });
  await page.goto('/v4proto.html');
  await expect(page.getByTestId('nav-add')).toBeVisible({ timeout: 30_000 });
  // The brand shows on every size: in the rail on a computer, at the top of Add on a phone.
  await expect(page.locator('img[alt="InFlight"]:visible').first()).toBeVisible();
  await page.getByTestId('v4-add-input').setInputFiles([
    { name: 'DSC_0001.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/fixtures/exif-photo.jpg') },
  ]);
  await expect(page.getByTestId('v4-tile').first()).toBeVisible({ timeout: 60_000 });
  expect(modelRequests).toEqual([]);
  expect(errors).toEqual([]);
});

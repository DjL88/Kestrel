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
  // InFlight is V3 only, so the page is simply InFlight.
  await expect(page).toHaveTitle(/^InFlight — /);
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

// Screens, zoom and gestures (phone and tablet design). Synthetic pictures drawn in the page, nothing from a camera.
async function addDrawnPhotos(page: import('@playwright/test').Page, count: number) {
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = 400;
    const g = canvas.getContext('2d')!;
    const gradient = g.createLinearGradient(0, 0, 600, 400);
    gradient.addColorStop(0, ['#2b4a6f', '#1f3b2a', '#5a3a2a', '#3a2a40'][i % 4]); gradient.addColorStop(1, '#d9b37a');
    g.fillStyle = gradient; g.fillRect(0, 0, 600, 400);
    g.fillStyle = '#111'; g.fillRect(60 + i * 110, 60 + (i % 2) * 140, 180, 140);
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(200 + i * 70, 200, 40, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({ name: `drawn-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
}

/** A one-finger flick or a two-finger pinch on an element, through the browser's own touch input (Chromium). */
async function touch(page: import('@playwright/test').Page, selector: string, kind: 'swipe-up' | 'pinch-out') {
  const box = (await page.locator(selector).first().boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  if (kind === 'swipe-up') {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y + 80 }] });
    for (let k = 1; k <= 6; k += 1) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + 80 - k * 30 }] });
  } else {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 20, y, id: 1 }, { x: x + 20, y, id: 2 }] });
    for (let k = 1; k <= 6; k += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 20 - k * 5, y, id: 1 }, { x: x + 20 + k * 5, y, id: 2 }] });
    }
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('V3 Add is plain (no "How it works", no privacy card); the places are a rail on a computer and one tab bar at the bottom of a phone', async ({ page }, testInfo) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  // Owner, 1 Dec: "it should just be intuitive". One line under the logo and the Add your photos card.
  await expect(page.getByRole('heading', { name: 'How it works' })).toHaveCount(0);
  await expect(page.getByTestId('v3-add-strapline')).toHaveText('Add photos to start your first shoot.');
  await expect(page.getByTestId('v3-add-ways')).toContainText('Add your photos');
  await expect(page.getByTestId('v3-add-opens')).not.toHaveAttribute('open', '');
  const placesNav = page.getByRole('navigation', { name: 'Places' });
  await expect(placesNav).toHaveCount(1);
  await expect(placesNav.getByRole('button', { name: /^Add/ })).toHaveAttribute('aria-current', 'page');
  const box = (await placesNav.boundingBox())!;
  const viewport = page.viewportSize()!;
  if (testInfo.project.name === 'phone') expect(box.y + box.height).toBeGreaterThan(viewport.height - 4);
  else expect(box.x).toBeLessThan(80);
});

test('V3 Choose: the large view opens, zooms with + and -, and shows the decisions under the photo', async ({ page }, testInfo) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addDrawnPhotos(page, 3);
  const first = page.getByTestId('v3-tile').first();
  if (testInfo.project.name === 'phone') {
    await first.tap(); // a phone opens the photo large straight away
  } else {
    await first.click();
    await page.keyboard.press('Space');
  }
  const large = page.getByTestId('v3-large');
  await expect(large).toBeVisible();
  await expect(large.getByText('Zoom 100%')).toBeVisible();
  await page.keyboard.press('+');
  await expect(large.getByText('Zoom 150%')).toBeVisible();
  await large.getByRole('button', { name: 'Fit' }).click();
  await expect(large.getByText('Zoom 100%')).toBeVisible();
  const keep = large.getByRole('button', { name: /^Keep/ });
  await keep.click();
  await expect(keep).toHaveAttribute('aria-pressed', 'true');
  // A second tap never quietly clears the decision; Undecided (also in the large view) is the one way to clear it.
  await keep.click();
  await expect(keep).toHaveAttribute('aria-pressed', 'true');
  const unflag = large.getByRole('button', { name: /^Undecided/ });
  await unflag.click();
  await expect(keep).toHaveAttribute('aria-pressed', 'false');
  await keep.click();
  await expect(keep).toHaveAttribute('aria-pressed', 'true');
  // The words for the decision reach the grid too (never colour alone).
  await large.getByRole('button', { name: testInfo.project.name === 'phone' ? /^Back/ : /^Back to the grid/ }).click();
  await expect(large).toBeHidden();
  await expect(page.getByTestId('v3-tile').filter({ hasText: 'Kept' })).toHaveCount(1);
});

test('V3 phone: a flick up moves to the next photo and a pinch zooms the large view', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addDrawnPhotos(page, 3);
  // Show every frame, so three drawn pictures are three photos even if they look like one burst.
  await page.getByLabel('Stack bursts').uncheck();
  await page.getByTestId('v3-tile').first().tap();
  const large = page.getByTestId('v3-large');
  await expect(large.getByText(/^1 of 3/)).toBeVisible();
  await touch(page, '.v3-large-picture', 'swipe-up');
  await expect(large.getByText(/^2 of 3/)).toBeVisible();
  await touch(page, '.v3-large-picture', 'pinch-out');
  await expect(large.getByText(/Zoom (1[5-9]\d|[2-4]\d\d)%/)).toBeVisible();
});

test('V3 Edit best: press and hold the photo for before, and zoom with the keys', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the mouse hold is checked on desktop; the phone uses the same handler');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addDrawnPhotos(page, 2);
  await page.getByRole('button', { name: /^Edit \d+ picks?\b/ }).click();
  const label = page.getByTestId('v3-view-label');
  await expect(label).toHaveText('After', { timeout: 90_000 });
  const frame = page.locator('.v3-picture-frame');
  const box = (await frame.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(label).toHaveText('Before');
  await page.mouse.up();
  await expect(label).toHaveText('After');
  await page.keyboard.press('+');
  await expect(page.getByText('Zoom 150%')).toBeVisible();
  await page.keyboard.press('0');
  await expect(page.getByText('Zoom 100%')).toBeVisible();
});

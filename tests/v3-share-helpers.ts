import { expect, type Page } from '@playwright/test';

// Shared by the Share › Video and custom Collage specs. Synthetic pictures are drawn in the page; nothing comes from a
// camera or a person.

/**
 * Open V3, add `count` drawn photos (a textured dark subject on the right third), edit the picks and open Share.
 * `takenAt` gives each drawn JPEG no date (the drawn files carry no EXIF), so season templates see them as undated.
 */
export async function toShare(page: Page, count: number, size = { width: 1500, height: 1000 }) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const pictures = await page.evaluate(({ n, w, h }) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, ['#6f8fb3', '#7a6fb3', '#b38f6f'][i % 3]); sky.addColorStop(1, '#c9d6e3');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    g.fillStyle = '#3d5a2a'; g.fillRect(0, h * 0.82, w, h * 0.18);
    for (let y = Math.round(h * 0.38); y < h * 0.62; y += 6) for (let x = Math.round(w * 0.6) + i * 20; x < w * 0.72 + i * 20; x += 6) {
      g.fillStyle = (x + y) % 12 === 0 ? '#101010' : '#f0e6d0';
      g.fillRect(x, y, 6, 6);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), { n: count, w: size.width, h: size.height });
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({ name: `SYNTH_${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
  // A tile shows before its photo is measured, and the Edit button offers only measured photos (it says how many):
  // wait until it offers all of them, or a slow run picks fewer.
  await page.getByRole('button', { name: new RegExp(`^Edit ${count} picks?\\b`) }).click({ timeout: 120_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  await expectExportReady(page, count, 180_000);
  await expect(page.locator('.v3-share-canvas-img').first()).toBeVisible({ timeout: 60_000 });
  return errors;
}

/** The phone's primary button sits in the bottom third (thumb reach) and nothing scrolls sideways. */
export async function expectThumbReach(page: Page) {
  const save = page.getByTestId('v3-share-save');
  await expect(save).toBeVisible();
  const box = (await save.boundingBox())!;
  expect(box.y).toBeGreaterThan(page.viewportSize()!.height * 0.66);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
}

export async function openSaveSettings(page: Page) {
  await page.getByTestId('v3-share-save-settings').click();
  const sheet = page.getByTestId('v3-share-save-settings-sheet');
  await expect(sheet).toBeVisible();
  return sheet;
}

export async function closeSaveSettings(page: Page) {
  const sheet = page.getByTestId('v3-share-save-settings-sheet');
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toBeHidden();
}

export async function expectExportReady(page: Page, count: number | RegExp, timeout: number) {
  await expect(page.getByTestId('v3-share-save-settings')).toHaveAttribute('data-ready-count', typeof count === 'number' ? String(count) : count, { timeout });
}

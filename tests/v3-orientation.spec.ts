import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Every portrait upright (owner, 1 Dec 2026). The fixture is synthetic (crates/kestrel-raw/examples/make_flagless_portrait.rs,
// no camera data): an upright-portrait scene whose Orientation flag says "normal", with landscape sensor data (480 × 320)
// and a camera JPEG already turned upright (320 × 480), as some cameras store a portrait shot. The grid shows that JPEG;
// the develop must turn the sensor data to match it (kestrel-raw `upright_orientation`), so Choose, Edit and the saved
// file agree. Then Edit › Frame › Turn left still turns the photo, and the turn is kept in its recipe after a reload.

// Added from its path, so its name, size and date are the same each time and its kept recipe is found again.
const FLAGLESS = fileURLToPath(new URL('./fixtures/synthetic-portrait-flagless.dng', import.meta.url));

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

/** An image's own width and height once it has loaded (0 × 0 before). */
const natural = (img: Locator) => img.evaluate((element: HTMLImageElement) =>
  element.complete ? { width: element.naturalWidth, height: element.naturalHeight } : { width: 0, height: 0 });
const portrait = async (img: Locator) => { const { width, height } = await natural(img); return width > 0 && height > width; };

/** Width and height from a JPEG's frame header. */
function jpegSize(bytes: Buffer): { width: number; height: number } {
  let at = 2;
  while (at < bytes.length) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error('no JPEG frame header');
}

const place = (page: Page) => page.locator('.v3-shell').getAttribute('data-place');

async function addFlagless(page: Page) {
  await page.getByTestId('v3-add-input').setInputFiles(FLAGLESS);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
}

/** Share › This photo › JPEG, saved: the saved file's width and height. */
async function savedJpegSize(page: Page) {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => place(page)).toBe('share');
  await expectExportReady(page, 1, 180_000);
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click({ timeout: 60_000 });
  await page.getByRole('radio', { name: 'JPEG' }).click({ timeout: 60_000 });
  await closeSaveSettings(page);
  const button = page.getByTestId('v3-share-save');
  await expect(button).toBeEnabled({ timeout: 120_000 });
  const download = page.waitForEvent('download', { timeout: 180_000 });
  await button.click();
  const size = jpegSize(readFileSync(await (await download).path()));
  console.log(`[orientation] saved JPEG ${size.width} × ${size.height}`);
  return size;
}

async function toEdit(page: Page) {
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 120_000 });
  await expect.poll(() => place(page)).toBe('edit');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 180_000 });
}

test('a RAW whose flag says "normal" but whose camera JPEG is upright shows portrait in Choose, Edit and the saved file', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one layout is enough: the develop is the same on every layout');
  test.setTimeout(300_000);
  const errors = await open(page);
  await addFlagless(page);

  // Choose: the grid and the loupe show the camera's JPEG, upright.
  const tile = page.getByTestId('v3-tile').first().locator('img');
  await expect.poll(() => portrait(tile), { timeout: 60_000 }).toBe(true);
  await page.getByTestId('v3-tile').first().click();
  await expect.poll(() => portrait(page.getByTestId('v3-loupe-image')), { timeout: 60_000 }).toBe(true);

  // Edit: the developed RAW, turned to match the camera's JPEG.
  await toEdit(page);
  const edit = page.getByTestId('v3-edit-image');
  await expect.poll(() => portrait(edit), { timeout: 60_000 }).toBe(true);
  console.log(`[orientation] Edit picture ${JSON.stringify(await natural(edit))}`);

  // Share: the saved JPEG is the full develop, portrait (320 × 480).
  expect(await savedJpegSize(page)).toEqual({ width: 320, height: 480 });
  expect(errors).toEqual([]);
});

test('Edit › Frame › Turn left turns the photo, and the turn is kept in its recipe after a reload', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the Frame tool is the same on every layout');
  test.setTimeout(300_000);
  const errors = await open(page);
  await addFlagless(page);
  await toEdit(page);
  const edit = page.getByTestId('v3-edit-image');
  await expect.poll(() => portrait(edit), { timeout: 60_000 }).toBe(true);

  await page.getByRole('tab', { name: /^Frame/ }).click();
  await page.getByTestId('v3-frame-left').click();
  await expect(page.getByTestId('v3-frame-pending')).toBeVisible();
  await page.getByTestId('v3-frame-done').click();
  await expect(page.getByTestId('v3-frame-pending')).toHaveCount(0);
  // The Frame tool says the result's size: the portrait 320 × 480 turned a quarter is 480 × 320.
  await expect(page.getByTestId('v3-frame-result')).toContainText(/480\D+320/);
  await expect(page.getByRole('tab', { name: /^Frame/ })).toContainText('Changed');

  // The recipe is kept for this file (never the file itself): add it again after a reload and it opens turned.
  await page.waitForTimeout(1_000); // the recipe store writes after a short pause (persistence.ts)
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addFlagless(page);
  await toEdit(page);
  await page.getByRole('tab', { name: /^Frame/ }).click();
  await expect(page.getByRole('tab', { name: /^Frame/ })).toContainText('Changed');
  await expect(page.getByTestId('v3-frame-result')).toContainText(/480\D+320/);
  // And the saved file is turned too.
  expect(await savedJpegSize(page)).toEqual({ width: 480, height: 320 });
  expect(errors).toEqual([]);
});

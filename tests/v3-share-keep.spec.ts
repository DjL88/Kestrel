import { expect, test, type Download, type Page } from '@playwright/test';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { readFileSync } from 'node:fs';

// InFlight V3 Share, V2's saving refinements back, simpler (owner, 1 Dec 2026: "no backward steps"):
//  1. the finish stays with the photo after a reload (formats and watermark come back when the same photo is added again);
//  2. Save as ZIP, and Save again (V2's Export again);
//  3. each platform's pixel size always stated, applied only when asked, never enlarged.
// Synthetic pictures are drawn in the page; nothing comes from a camera or a person.

function jpegSize(bytes: Buffer): { width: number; height: number } {
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) { at += 1; continue; }
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + length;
  }
  throw new Error('no JPEG frame');
}

/** The files inside a stored (uncompressed) ZIP, read from its central directory. */
function zipEntries(zip: Buffer): { name: string; data: Buffer }[] {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a ZIP');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('bad central directory');
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28), extra = zip.readUInt16LE(at + 30), comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    out.push({ name, data: zip.subarray(start, start + size) });
    at += 46 + nameLength + extra + comment;
  }
  return out;
}

/** One synthetic 3000 × 2000 JPEG, drawn once so the same file can be added again after a reload. */
async function drawPhoto(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000; canvas.height = 2000;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, 2000);
    sky.addColorStop(0, '#6f8fb3'); sky.addColorStop(1, '#c9d6e3');
    g.fillStyle = sky; g.fillRect(0, 0, 3000, 2000);
    g.fillStyle = '#3d5a2a'; g.fillRect(0, 1640, 3000, 360);
    for (let y = 760; y < 1240; y += 8) for (let x = 1800; x < 2160; x += 8) {
      g.fillStyle = (x + y) % 16 === 0 ? '#101010' : '#f0e6d0';
      g.fillRect(x, y, 8, 8);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  });
  return Buffer.from(data, 'base64');
}

async function openV3(page: Page) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
}

async function addAndShare(page: Page, photo: Buffer) {
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'SYNTH_KEEP.jpg', mimeType: 'image/jpeg', buffer: photo }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 120_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  await expectExportReady(page, 1, 180_000);
  await expect(page.locator('.v3-share-canvas-img').first()).toBeVisible({ timeout: 60_000 });
}

const shape = (page: Page, id: string) => page.locator(`[data-testid="v3-share-shape"][data-shape="${id}"]`);

/** Instagram 4:5's card: on a phone one format shows at a time, so its chip is tapped first. */
async function instagram(page: Page) {
  const chip = page.getByRole('tab', { name: /Instagram Portrait 4:5/ });
  if (await chip.isVisible()) await chip.click();
  return shape(page, 'ig45');
}

/** The phone keeps the finishing panel (and the save choices) in a sheet; open it when it is not already showing. */
async function openPanel(page: Page) {
  const tabs = page.getByRole('tab', { name: 'Overlay' });
  if (await tabs.isVisible()) return;
  await page.getByRole('button', { name: /^Finishing/ }).first().click();
  await expect(tabs).toBeVisible();
}

async function addInstagram(page: Page) {
  await page.getByTestId('v3-share-add').click();
  const sheet = page.getByTestId('v3-share-add-sheet');
  // Every social format states its platform's pixel size before it is added.
  await expect(sheet.getByTestId('v3-share-preset-ig45')).toContainText('1,080 × 1,350');
  await sheet.getByRole('button', { name: 'Pinterest', exact: true }).click();
  await expect(sheet.getByTestId('v3-share-preset-pin23')).toContainText('1,000 × 1,500');
  await expect(sheet).toContainText('Platforms change them now and then.');
  await sheet.getByRole('button', { name: 'Instagram', exact: true }).click();
  await sheet.getByTestId('v3-share-preset-ig45').click();
  await expect(sheet).toBeHidden();
}

/** Everything kept in Share's own store, as text (to see that a change has been written). */
const keptText = (page: Page) => page.evaluate(() => new Promise<string>((resolve) => {
  const req = indexedDB.open('inflight-v3-share', 1);
  req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('photos')) req.result.createObjectStore('photos'); };
  req.onerror = () => resolve('');
  req.onsuccess = () => {
    const db = req.result;
    const all = db.transaction('photos', 'readonly').objectStore('photos').getAll();
    all.onsuccess = () => { db.close(); resolve(JSON.stringify(all.result)); };
    all.onerror = () => { db.close(); resolve(''); };
  };
}));

test('the finish stays with the photo: after a reload, adding the same photo brings its formats and watermark back', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openV3(page);
  const photo = await drawPhoto(page);
  await addAndShare(page, photo);
  await addInstagram(page);
  await expect(await instagram(page)).toContainText('Instagram shows about 1,080 × 1,350');
  await openPanel(page);
  await page.getByRole('tab', { name: 'Watermark' }).click();
  const library = page.getByTestId('v3-share-mark-library');
  await library.getByRole('radio', { name: /InFlight kite/ }).click();
  await expect(library.getByRole('radio', { name: /InFlight kite/ })).toHaveAttribute('aria-checked', 'true');
  // Kept shortly after each change: the photo's record, with Instagram 4:5 and the kite (built in, so no logo data).
  await expect.poll(() => keptText(page), { timeout: 10_000 }).toMatch(/"ig45".*"kite"|"kite".*"ig45"/);

  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addAndShare(page, photo);
  await expect(page.getByTestId('v3-share-shape').first()).toBeVisible({ timeout: 30_000 });
  await expect(await instagram(page)).toBeVisible({ timeout: 30_000 });
  await openPanel(page);
  await page.getByRole('tab', { name: 'Watermark' }).click();
  await expect(page.getByTestId('v3-share-mark-library').getByRole('radio', { name: /InFlight kite/ })).toHaveAttribute('aria-checked', 'true');
  expect(errors).toEqual([]);
});

test("Save as ZIP holds every file; At each platform's size makes Instagram 1,080 × 1,350; Save again repeats the save", async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  await openV3(page);
  await addAndShare(page, await drawPhoto(page));
  await addInstagram(page);
  // Full size by default (the photo's own 1,600 × 2,000 once its edit is ready), with the platform's size stated beside it.
  const card = await instagram(page);
  await expect(card).toContainText('1,600 × 2,000 · full size', { timeout: 180_000 });
  await expect(card).toContainText('Instagram shows about 1,080 × 1,350');

  await openSaveSettings(page);
  await page.getByTestId('v3-share-platform-size').check();
  await expect(card).toContainText('saved at 1,080 × 1,350 for Instagram');
  await page.getByTestId('v3-share-into-zip').click();
  await expect(page.getByTestId('v3-share-into-zip')).toHaveAttribute('aria-checked', 'true');
  await closeSaveSettings(page);
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 180_000 }).toBe(1);
  expect(downloads[0].suggestedFilename()).toMatch(/^inflight-share-\d{4}-\d{2}-\d{2}\.zip$/);
  const zipPath = testInfo.outputPath(downloads[0].suggestedFilename());
  await downloads[0].saveAs(zipPath);
  const entries = zipEntries(readFileSync(zipPath));
  expect(entries.map((e) => e.name).sort()).toEqual(['SYNTH_KEEP-inflight-4x5.jpg', 'SYNTH_KEEP-inflight.jpg']);
  const sizes = Object.fromEntries(entries.map((e) => [e.name, jpegSize(e.data)]));
  expect(sizes['SYNTH_KEEP-inflight.jpg']).toEqual({ width: 3000, height: 2000 });
  expect(sizes['SYNTH_KEEP-inflight-4x5.jpg']).toEqual({ width: 1080, height: 1350 });
  await expect(page.getByTestId('v3-share-progress').first()).toContainText('Saved 2 files');

  // Save again: the same photo, now as separate files.
  await openSaveSettings(page);
  await page.getByTestId('v3-share-into-files').click();
  await closeSaveSettings(page);
  await openPanel(page);
  const again = page.getByTestId('v3-share-save-again');
  await expect(again).toBeVisible();
  await expect(again).toHaveAttribute('title', /same photo again/);
  await again.click();
  await expect.poll(() => downloads.length, { timeout: 180_000 }).toBe(3);
  const names = downloads.slice(1).map((d) => d.suggestedFilename()).sort();
  expect(names).toEqual(['SYNTH_KEEP-inflight-4x5.jpg', 'SYNTH_KEEP-inflight.jpg']);
  expect(errors).toEqual([]);
});

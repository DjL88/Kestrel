import { expect, test, type Download, type Page } from '@playwright/test';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// InFlight V3 "Places", Share (package P7): the Formats canvas, finishing (Overlay | Watermark | Border, Apply to, one
// Undo), saving full size and never enlarged, Carousel and Collage. Synthetic pictures are drawn in the page; nothing
// comes from a camera or a person. Downloads land in Playwright's own output folder. Screenshots go to V3_SHOTS when set.

const SHOTS = process.env.V3_SHOTS;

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

/** Open V3, add `count` drawn 1500 × 1000 photos (a textured dark subject on the right third), edit the picks, open Share. */
async function toShare(page: Page, count: number) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Screenshots are taken at 1440 × 900 on a computer (the phone project is already 390 × 844).
  if (SHOTS && page.viewportSize()!.width >= 1000) await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1500; canvas.height = 1000;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, 1000);
    sky.addColorStop(0, ['#6f8fb3', '#7a6fb3', '#b38f6f'][i % 3]); sky.addColorStop(1, '#c9d6e3');
    g.fillStyle = sky; g.fillRect(0, 0, 1500, 1000);
    g.fillStyle = '#3d5a2a'; g.fillRect(0, 820, 1500, 180);
    for (let y = 380; y < 620; y += 6) for (let x = 900 + i * 20; x < 1080 + i * 20; x += 6) {
      g.fillStyle = (x + y) % 12 === 0 ? '#101010' : '#f0e6d0';
      g.fillRect(x, y, 6, 6);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({ name: `SYNTH_${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
  // A tile shows as soon as its photo arrives, before it is measured, and "Edit my best" offers only measured photos (it
  // says how many). Pressed early on a slow run it picks 2 of 3, so wait until it offers all of them (as v3-tools does).
  await page.getByRole('button', { name: new RegExp(`^Edit ${count} picks?\\b`) }).click({ timeout: 120_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  // Every pick finished editing (the save panel counts the ready ones).
  await expectExportReady(page, count, 180_000);
  await expect(page.locator('.v3-share-canvas-img').first()).toBeVisible({ timeout: 60_000 });
  return errors;
}

const shape = (page: Page, id: string) => page.locator(`[data-testid="v3-share-shape"][data-shape="${id}"]`);

async function shot(page: Page, name: string, project: string) {
  if (!SHOTS) return;
  await page.screenshot({ path: join(SHOTS, `${project}-${name}.png`) });
}

test('Share › Formats: shapes framed for you, add a shape, finish all photos in one Undo, reframe, save full size', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const phone = testInfo.project.name === 'phone';
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 3);

  // Share starts with Your frame only (owner, 30 Nov): ticked, full size, framing said in words.
  await expect(page.getByTestId('v3-share-photo-of')).toHaveText('Photo 1 of 3');
  if (!phone) {
    await expect(page.getByTestId('v3-share-shape')).toHaveCount(1);
    await expect(shape(page, 'frame')).toContainText('1,500 × 1,000 · full size');
    await expect(shape(page, 'frame')).toContainText('Whole frame');
  }
  await expect(page.getByRole('tab', { name: /Instagram Portrait 4:5/ })).toHaveCount(0);

  // + Add a format: Instagram 4:5, then Square 1:1, for this photo.
  const sheet = page.getByTestId('v3-share-add-sheet');
  await page.getByTestId('v3-share-add').click();
  await expect(sheet).toBeVisible();
  await shot(page, 'share-add-shape', testInfo.project.name);
  await sheet.getByTestId('v3-share-preset-ig45').click();
  await expect(sheet).toBeHidden();
  if (!phone) await expect(shape(page, 'ig45')).toContainText('800 × 1,000 · full size');
  await page.getByTestId('v3-share-add').click();
  await expect(sheet).toBeVisible();
  await sheet.getByTestId('v3-share-preset-ig11').click();
  await expect(sheet).toBeHidden();
  if (!phone) await expect(page.getByTestId('v3-share-shape')).toHaveCount(3);
  else await expect(page.getByRole('tab', { name: /Instagram Square 1:1/ })).toBeVisible();
  await shot(page, 'share-formats', testInfo.project.name);

  // Border on all photos: the photo shrinks inside the shape; one Undo takes it off every photo.
  await page.getByRole('tab', { name: 'Border' }).click();
  await page.getByTestId('v3-share-apply').getByRole('radio', { name: 'All 3 photos' }).click();
  await page.getByTestId('v3-share-border-kind').getByRole('radio', { name: 'Warm white' }).click();
  await expect(page.getByText(/photo [\d,]+ × [\d,]+ inside/).first()).toBeVisible();
  await shot(page, 'share-border', testInfo.project.name);
  await page.getByRole('button', { name: 'Next photo' }).click();
  await expect(page.getByTestId('v3-share-photo-of')).toHaveText('Photo 2 of 3');
  await expect(page.getByText(/photo [\d,]+ × [\d,]+ inside/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect(page.getByText(/photo [\d,]+ × [\d,]+ inside/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Previous photo' }).click();
  await expect(page.getByText(/photo [\d,]+ × [\d,]+ inside/)).toHaveCount(0);

  // Watermark and Overlay tabs.
  await page.getByRole('tab', { name: 'Watermark' }).click();
  await page.getByRole('radio', { name: 'InFlight kite' }).click();
  await page.getByRole('radio', { name: 'With overlay' }).first().click();
  await expect(page.getByRole('radio', { name: 'With overlay' }).first()).toHaveAttribute('aria-checked', 'true');
  await shot(page, 'share-watermark', testInfo.project.name);
  await page.getByRole('tab', { name: 'Overlay' }).click();
  // Nothing is written on a photo until the text is turned on (owner, 30 Nov 2026).
  await expect(page.getByRole('textbox', { name: 'Row 1' })).toHaveCount(0);
  await page.getByTestId('v3-share-text-on').check();
  await expect(page.getByRole('textbox', { name: 'Row 1' })).toHaveValue('{Title}');
  await expect(page.getByText('Not recorded: left out').first()).toBeVisible();
  await shot(page, 'share-overlay', testInfo.project.name);

  // Drag inside 4:5 to reframe it; double-click puts it back.
  if (!phone) {
    const photo = shape(page, 'ig45').getByTestId('v3-share-photo');
    const box = (await photo.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(shape(page, 'ig45').getByTestId('v3-share-fit')).toContainText('Placed by you');
    await photo.dblclick();
    await expect(shape(page, 'ig45').getByTestId('v3-share-fit')).not.toContainText('Placed by you');
  }

  // Save this photo only, as ONE Jobs item: Your frame clean through the engine's export, 4:5 and 1:1 drawn at full
  // size, and each format's With overlay copy (the kite went on every format of every photo).
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click();
  await closeSaveSettings(page);
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(6);
  const names = downloads.map((d) => d.suggestedFilename()).sort();
  // The picks are in score order, so photo 1 is whichever drawn photo scored best.
  const stem = /^(SYNTH_\d)-/.exec(names[0])![1];
  expect(names).toEqual(['-inflight-1x1-overlay.jpg', '-inflight-1x1.jpg', '-inflight-4x5-overlay.jpg', '-inflight-4x5.jpg', '-inflight-overlay.jpg', '-inflight.jpg'].map((tail) => stem + tail));
  const sizes: Record<string, { width: number; height: number }> = {};
  for (const download of downloads) {
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    sizes[download.suggestedFilename()] = jpegSize(readFileSync(path));
  }
  expect(sizes[`${stem}-inflight.jpg`]).toEqual({ width: 1500, height: 1000 });
  expect(sizes[`${stem}-inflight-overlay.jpg`]).toEqual({ width: 1500, height: 1000 });
  expect(sizes[`${stem}-inflight-4x5.jpg`]).toEqual({ width: 800, height: 1000 });
  expect(sizes[`${stem}-inflight-1x1.jpg`]).toEqual({ width: 1000, height: 1000 });
  // One job counts every file of every format: 6 files from 1 photo (never "1 photo exported"), each format listed.
  await expect(page.getByTestId('v3-share-progress').first()).toContainText('Saved 6 files from 1 photo');
  if (!phone) {
    // The progress line is read-only; its "Open jobs" button is the way to the list.
    await page.getByTestId('v3-share-open-jobs').first().click();
    const list = page.getByTestId('v3-jobs-list');
    // Finished jobs sit folded under "Done" in the Jobs list: open it if it is closed.
    const done = list.getByTestId('v3-jobs-done');
    if (await done.count() && !(await done.evaluate((el: HTMLDetailsElement) => el.open))) await done.locator(':scope > summary').click();
    const receipt = list.getByTestId('v3-receipt').first();
    await expect(receipt).toContainText('Export · 6 files from 1 photo');
    await expect(receipt).toContainText('6 of 6 files saved');
    await expect(receipt).toContainText('Instagram Portrait 4:5: 1 file');
    await expect(receipt).toContainText('Instagram Square 1:1, with overlay: 1 file');
    await page.getByTestId('v3-jobs-toggle').click();
  }
  await shot(page, 'share-saved', testInfo.project.name);
  expect(errors).toEqual([]);
});

test('Share › Carousel splits one wide photo into touching panels at their own pixels; Collage fills and saves a page', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 3);

  await page.getByTestId('v3-share-mode-carousel').click();
  const carousel = page.getByTestId('v3-share-carousel');
  await expect(carousel).toBeVisible();
  await expect(page.getByTestId('v3-share-panel-count')).toHaveText('3 panels');
  await expect(page.getByTestId('v3-share-joins')).toBeVisible();
  await expect(page.getByTestId('v3-share-will-save')).toHaveText('Saves 3 JPEGs, each 500 × 625 px, full size');
  await shot(page, 'share-carousel', testInfo.project.name);
  await page.getByRole('button', { name: 'More panels' }).click();
  await expect(page.getByTestId('v3-share-panel-count')).toHaveText('4 panels');
  await page.getByRole('button', { name: 'Fewer panels' }).click();
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(3);
  for (const download of downloads) {
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    expect(jpegSize(readFileSync(path))).toEqual({ width: 500, height: 625 });
  }

  await page.getByTestId('v3-share-mode-collage').click();
  await expect(page.getByTestId('v3-share-collage')).toBeVisible();
  await expect(page.getByTestId('v3-share-cell')).toHaveCount(3);
  await page.getByTestId('v3-share-fill').click();
  await expect(page.getByTestId('v3-share-sufficiency')).toContainText('2,160 × 2,700');
  await shot(page, 'share-collage', testInfo.project.name);
  // These 1,500 × 1,000 drawn photos are too small for a 2,160 × 2,700 page: the panel says so, and the save refuses
  // rather than enlarging them (never upsized).
  await expect(page.getByTestId('v3-share-sufficiency')).toContainText('enlarged');
  await page.getByTestId('v3-share-save').click();
  await expect(page.getByTestId('v3-message').filter({ hasText: 'a photo would be enlarged' })).toBeVisible({ timeout: 120_000 });
  expect(downloads.length).toBe(3);
  expect(errors).toEqual([]);
});

test('phone: Share keeps its primary button in thumb reach and never scrolls sideways', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout');
  test.setTimeout(300_000);
  await toShare(page, 2);
  const save = page.getByTestId('v3-share-save');
  await expect(save).toBeVisible();
  const box = (await save.boundingBox())!;
  const height = page.viewportSize()!.height;
  expect(box.y).toBeGreaterThan(height * 0.66);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
  // Share starts with Your frame only; a format added from + Add a format is the next one along.
  await page.getByTestId('v3-share-add').click();
  await page.getByTestId('v3-share-add-sheet').getByTestId('v3-share-preset-ig45').click();
  await expect(page.getByTestId('v3-share-add-sheet')).toBeHidden();
  // Sideways swipe on the stage (outside the photo) or ‹ › moves between formats.
  await page.getByRole('button', { name: 'Next format' }).click({ timeout: 15_000 });
  await expect(page.getByRole('tab', { name: /Instagram Portrait 4:5/ })).toHaveAttribute('aria-selected', 'true');
});

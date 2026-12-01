import { expect, test, type Download, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expectThumbReach, toShare } from './v3-share-helpers';

// InFlight V3 Share (owner, 1 Dec 2026: "overlays, watermarks, video, collage & split as good or better"): a grid split
// of one photo (rows × columns, posting order), the Formats watermark on carousels, collages and videos, a 16:9 video,
// and every save saying what it will make before it is saved. Synthetic pictures are drawn in the page; nothing comes
// from a camera or a person. Where this browser has no H.264 encoder, the MP4 part is reported NOT RUN, never faked.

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

/** The video track's size (tkhd, 16.16 fixed point) and its frame count (stsz sample count) of a saved MP4. */
function mp4Facts(bytes: Buffer): { width: number; height: number; frames: number } {
  const tkhd = bytes.indexOf('tkhd', 0, 'latin1');
  const size = bytes.readUInt32BE(tkhd - 4);
  const end = tkhd - 4 + size;
  const stsz = bytes.indexOf('stsz', 0, 'latin1');
  return { width: bytes.readUInt32BE(end - 8) >>> 16, height: bytes.readUInt32BE(end - 4) >>> 16, frames: bytes.readUInt32BE(stsz + 12) };
}

async function chooseKite(page: Page) {
  await page.getByTestId('v3-share-mode-formats').click();
  if (!(await page.getByRole('tab', { name: 'Watermark' }).isVisible())) await page.getByRole('button', { name: /^Finishing/ }).first().click();
  await page.getByRole('tab', { name: 'Watermark' }).click();
  await page.getByRole('radio', { name: /InFlight kite/ }).first().click();
  // Dark ink, so the mark's colour does not depend on the picture behind it.
  await page.getByRole('radio', { name: 'Dark' }).click();
  // On a phone the finishing controls are a sheet: close it before choosing another mode.
  if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape');
}

async function saveAll(page: Page, downloads: Download[], count: number, testInfo: { outputPath: (name: string) => string }, tag: string) {
  const from = downloads.length;
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 180_000 }).toBe(from + count);
  const files: Record<string, Buffer> = {};
  for (const download of downloads.slice(from)) {
    const path = testInfo.outputPath(`${tag}-${download.suggestedFilename()}`);
    await download.saveAs(path);
    files[download.suggestedFilename()] = readFileSync(path);
  }
  return files;
}

test('Carousel › Grid of one photo: rows × columns, tiles in posting order at full size; my watermark drawn once across the whole', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 2);

  await page.getByTestId('v3-share-mode-carousel').click();
  await expect(page.getByTestId('v3-share-carousel')).toBeVisible();
  // No watermark chosen yet: the switch is off and says where to choose one (never a dead control without words).
  await expect(page.getByTestId('v3-share-carousel-mark')).toBeDisabled();
  await expect(page.getByText('Choose a watermark in Formats › Watermark first').first()).toBeVisible();

  await page.getByTestId('v3-share-how-grid').click();
  await expect(page.getByTestId('v3-share-how-grid')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('v3-share-how-grid')).toHaveAttribute('title', /\S/);
  // 3 × 3 by default; the common grids are one press, and rows and columns step by keyboard-reachable buttons.
  await expect(page.getByTestId('v3-share-strip-panel')).toHaveCount(9);
  await page.getByTestId('v3-share-grid-2x3').click();
  await expect(page.getByTestId('v3-share-strip-panel')).toHaveCount(6);
  await page.getByRole('button', { name: 'More rows' }).click();
  await expect(page.getByTestId('v3-share-grid-rows')).toHaveText('3');
  await page.getByRole('button', { name: 'Fewer columns' }).click();
  await expect(page.getByTestId('v3-share-strip-panel')).toHaveCount(6);
  await page.getByTestId('v3-share-grid-1x3').click();
  await expect(page.getByTestId('v3-share-strip-panel')).toHaveCount(3);
  await expect(page.getByTestId('v3-share-grid-order')).toContainText('post 1 first');
  // Posting order on the tiles in words for a screen reader: the last tile is posted first.
  await expect(page.getByRole('img', { name: 'Tile 3 of 3, post 1' }).first()).toBeVisible();
  // The tiles sit in their grid, cut lines shown as a thin 2 px gap (nothing drawn over the picture).
  const boxes = await page.getByTestId('v3-share-strip-panel').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({ x: r.x, w: r.width, y: r.y })));
  expect(Math.abs(boxes[1].x - (boxes[0].x + boxes[0].w) - 2)).toBeLessThan(1.5);
  expect(boxes[1].y).toBe(boxes[0].y);

  // Said before saving: how many files and their full-size pixels. 1500 × 1000 photos make 4:5 tiles of 500 × 625.
  await expect(page.getByTestId('v3-share-will-save')).toHaveText('Saves 3 JPEGs, each 500 × 625 px, full size');
  if (testInfo.project.name === 'phone') await expectThumbReach(page);
  const plain = await saveAll(page, downloads, 3, testInfo, 'plain');
  expect(Object.keys(plain).sort()).toEqual(['SYNTH_1-inflight-grid-post-1.jpg', 'SYNTH_1-inflight-grid-post-2.jpg', 'SYNTH_1-inflight-grid-post-3.jpg']);
  for (const bytes of Object.values(plain)) expect(jpegSize(bytes)).toEqual({ width: 500, height: 625 });

  // My watermark: chosen once in Formats, then offered here. Bottom right of the WHOLE grid is the last tile only.
  await chooseKite(page);
  await page.getByTestId('v3-share-mode-carousel').click();
  await expect(page.getByTestId('v3-share-carousel-mark')).toBeEnabled();
  await expect(page.getByTestId('v3-share-carousel-mark').locator('xpath=..')).toHaveAttribute('title', 'Your Formats watermark, drawn once across the whole picture');
  await page.getByTestId('v3-share-carousel-mark').check();
  const marked = await saveAll(page, downloads, 3, testInfo, 'marked');
  for (const bytes of Object.values(marked)) expect(jpegSize(bytes)).toEqual({ width: 500, height: 625 });
  // The tile the mark falls on changed; a tile it does not reach is the very same picture (not re-drawn or shifted).
  expect(marked['SYNTH_1-inflight-grid-post-1.jpg'].equals(plain['SYNTH_1-inflight-grid-post-1.jpg'])).toBe(false);
  expect(marked['SYNTH_1-inflight-grid-post-3.jpg'].equals(plain['SYNTH_1-inflight-grid-post-3.jpg'])).toBe(true);

  // The same watermark is offered on the collage page, drawn on the preview as the file draws it.
  await page.getByTestId('v3-share-mode-collage').click();
  await expect(page.getByTestId('v3-collage-mark-on')).toBeEnabled();
  await page.getByTestId('v3-collage-mark-on').check();
  await expect(page.getByTestId('v3-collage-mark')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Video in 16:9 for YouTube, with my watermark on every frame; it says what the MP4 will be, and the file matches', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const phone = testInfo.project.name === 'phone';
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 1);
  await chooseKite(page);
  await page.getByTestId('v3-share-mode-video').click();
  const preview = page.getByTestId('v3-video-preview');
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('v3-video-shape').getByRole('radio', { name: '16:9' }).click();
  await expect.poll(async () => { const b = (await preview.boundingBox())!; return Math.round((b.width / b.height) * 100); }).toBe(178);
  await expect(page.getByText('16:9 is landscape, for YouTube or a website')).toBeVisible();
  if (phone) await expectThumbReach(page);
  await page.getByTestId('v3-video-mark').check();
  // The drawn photos are 1500 px wide, less than 1920: the video is made smaller, never enlarged, and says so first.
  const willSave = page.getByTestId('v3-video-will-save');
  // Said only once the photo's full pixel size is known (the save uses the full-size develop), never a preview's size.
  await expect(willSave).toHaveText(/^Saves an MP4: 1,?500 × 84\d px, 8 s, 240 frames, silent$/, { timeout: 60_000 });
  const [, w, h] = /([\d,]+) × ([\d,]+)/.exec((await willSave.textContent()) ?? '')!;

  await expect(page.getByText('Checking video support')).toHaveCount(0, { timeout: 30_000 });
  if (await page.getByTestId('v3-video-unsupported').count()) {
    await expect(page.getByTestId('v3-share-save')).toBeDisabled();
    testInfo.annotations.push({ type: 'NOT RUN', description: 'MP4 encode: this browser has no H.264 encoder in WebCodecs' });
  } else {
    await page.getByTestId('v3-share-save').click();
    await expect.poll(() => downloads.length, { timeout: 300_000 }).toBe(1);
    expect(downloads[0].suggestedFilename()).toBe('SYNTH_1-inflight-video-zoomIn-16x9.mp4');
    const path = testInfo.outputPath(downloads[0].suggestedFilename());
    await downloads[0].saveAs(path);
    const bytes = readFileSync(path);
    expect(bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
    expect(mp4Facts(bytes)).toEqual({ width: Number(w.replace(',', '')), height: Number(h.replace(',', '')), frames: 240 });
  }
  expect(errors).toEqual([]);
});

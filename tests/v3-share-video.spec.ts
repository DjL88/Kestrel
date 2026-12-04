import { expect, test, type Download, type Locator } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectThumbReach, toShare } from './v3-share-helpers';

// InFlight V3 Share › Video (owner-approved wireframes "Desktop · Share › Video" and "Phone · Video", 30 Nov 2026): the
// styles, start and end boxes, shape, length, movement, end rows, the ▶ card on the Formats canvas, and saving a silent
// MP4 as an engine job in the Jobs bar. Where this browser has no H.264 encoder in WebCodecs, the tab must say so
// plainly and offer no Save; the test then reports the encode as NOT RUN rather than faking it.

const SHOTS = process.env.V3_SHOTS;

test('Share › Formats shows the Video card only after explicitly opting in', async ({ page }) => {
  await toShare(page, 2);
  const card = page.getByTestId('v3-share-video-card');
  await expect(card).toHaveCount(0);

  await page.getByTestId('v3-share-mode-video').click();
  const toggle = page.getByTestId('v3-video-on-formats');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByTestId('v3-share-mode-formats').click();
  await expect(card).toBeVisible();

  await card.click();
  await expect(page.getByTestId('v3-share-video')).toBeVisible();
  await page.getByTestId('v3-video-on-formats').uncheck();
  await page.getByTestId('v3-share-mode-formats').click();
  await expect(card).toHaveCount(0);
});

test('Share › Video: styles, boxes, shape, length and movement; ▶ card on Formats; silent MP4 saved as a Job', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const phone = testInfo.project.name === 'phone';
  if (SHOTS && !phone) await page.setViewportSize({ width: 1440, height: 900 });
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 2);

  await page.getByTestId('v3-share-mode-video').click();
  const view = page.getByTestId('v3-share-video');
  await expect(view).toBeVisible();
  await expect(page.getByTestId('v3-video-preview')).toBeVisible({ timeout: 60_000 });

  // Every style is offered, Zoom to the subject first and chosen; each has a one-line tooltip.
  for (const style of ['zoomIn', 'zoomOut', 'beforeAfter', 'rawVsEdit', 'picksSlideshow']) {
    await expect(page.getByTestId(`v3-video-style-${style}`)).toHaveAttribute('title', /\S/);
  }
  await expect(page.getByTestId('v3-video-style-zoomIn')).toHaveAttribute('aria-checked', 'true');

  if (!phone) {
    // Start and end boxes on the photo: the keyboard moves the start box, and the boxes can be reset.
    const start = page.getByTestId('v3-video-box-start');
    await expect(start).toBeVisible();
    await expect(page.getByTestId('v3-video-box-end')).toBeVisible();
    const before = await start.boundingBox();
    await start.focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(async () => (await start.boundingBox())!.x).toBeLessThan(before!.x);
    await expect(page.getByRole('button', { name: 'Reset boxes' })).toBeVisible();
    await page.getByRole('button', { name: 'Reset boxes' }).click();
    await expect(page.getByRole('button', { name: 'Reset boxes' })).toHaveCount(0);
  } else {
    // Phone: the same boxes on a full-width start frame; the styles are chips in the one sheet, and Save is in thumb reach.
    await expect(page.getByTestId('v3-video-box-start')).toBeVisible();
    await expectThumbReach(page);
  }

  // Shape: 1:1 gives a square preview; back to 9:16, which is taller than wide.
  const preview = page.getByTestId('v3-video-preview');
  await page.getByTestId('v3-video-shape').getByRole('radio', { name: '1:1' }).click();
  await expect.poll(async () => { const b = (await preview.boundingBox())!; return Math.round((b.width / b.height) * 100); }).toBe(100);
  await page.getByTestId('v3-video-shape').getByRole('radio', { name: '9:16' }).click();
  await expect.poll(async () => { const b = (await preview.boundingBox())!; return b.height > b.width * 1.6; }).toBe(true);

  // Length 6–15 s by keyboard; Calm or Lively.
  const length = page.getByTestId('v3-video-length');
  await length.focus();
  await page.keyboard.press('Home');
  await expect(page.locator('.v3-video-length output')).toHaveText('6 s');
  await page.keyboard.press('End');
  await expect(page.locator('.v3-video-length output')).toHaveText('15 s');
  for (let i = 0; i < 9; i += 1) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.v3-video-length output')).toHaveText('6 s');
  await page.getByRole('radio', { name: 'Lively' }).click();
  await expect(page.getByRole('radio', { name: 'Lively' })).toHaveAttribute('aria-checked', 'true');

  // The preview plays the plan and the timeline moves (a user-started play, so reduced motion is respected).
  const scrub = page.getByTestId('v3-video-scrub');
  await expect(scrub).toHaveValue('0');
  await page.getByRole('button', { name: 'Play preview' }).first().click();
  await expect.poll(async () => Number(await scrub.inputValue()), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.getByRole('button', { name: /Pause preview|Play preview/ }).first().click();

  // Before and after offers a transition; RAW vs Edit on a JPEG says plainly it is not a RAW decode.
  await page.getByTestId('v3-video-style-beforeAfter').click();
  await expect(page.getByRole('radiogroup', { name: 'Transition' })).toBeVisible();
  await page.getByTestId('v3-video-style-rawVsEdit').click();
  await expect(page.getByText('Not a RAW: the original is shown')).toBeVisible();
  // Picks slideshow is the picks, not one photo: the photo stepper goes.
  await page.getByTestId('v3-video-style-picksSlideshow').click();
  await expect(page.getByTestId('v3-share-photo-of')).toHaveCount(0);
  await expect(page.getByTestId('v3-video-preview')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('v3-video-style-zoomIn').click();
  await expect(page.getByTestId('v3-video-style-zoomIn')).toHaveAttribute('aria-checked', 'true');
  // These 1500 × 1000 drawn photos are shorter than a 1080 × 1920 video: it is made smaller, never enlarged, and says so.
  await expect(page.getByTestId('v3-video-notices')).toContainText('Smaller video: the photo has fewer pixels');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${testInfo.project.name}-share-video.png`) });

  // "Also show on the Formats canvas": a ▶ card beside the shapes that opens the Video tab.
  await page.getByTestId('v3-video-on-formats').check();
  await page.getByTestId('v3-share-mode-formats').click();
  await expect(page.getByTestId('v3-share-video-card')).toBeVisible();
  await expect(page.getByTestId('v3-share-video-card')).toContainText('Video · 9:16 · 6 s');
  await page.getByTestId('v3-share-video-card').click();
  await expect(page.getByTestId('v3-share-video')).toBeVisible();
  await page.getByTestId('v3-video-on-formats').uncheck();
  await page.getByTestId('v3-share-mode-formats').click();
  await expect(page.getByTestId('v3-share-video-card')).toHaveCount(0);
  await page.getByTestId('v3-share-mode-video').click();
  await expect(page.getByTestId('v3-video-preview')).toBeVisible({ timeout: 60_000 });

  // Saving: either the plain "cannot make MP4 here" with no Save, or a silent MP4 made as a job in the Jobs bar.
  const save = page.getByTestId('v3-share-save');
  await expect(page.getByText('Checking video support')).toHaveCount(0, { timeout: 30_000 });
  if (await page.getByTestId('v3-video-unsupported').count()) {
    await expect(page.getByTestId('v3-video-unsupported')).toContainText('This browser cannot make MP4 videos here.');
    await expect(save).toBeDisabled();
    testInfo.annotations.push({ type: 'NOT RUN', description: 'MP4 encode: this browser has no H.264 encoder in WebCodecs' });
  } else {
    if (!phone) await expect(save).toContainText(/Save video · \d[\d,]* × \d[\d,]*/);
    await save.click();
    await expect(page.getByTestId('v3-message').filter({ hasText: 'Video started' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => downloads.length, { timeout: 240_000 }).toBe(1);
    const download = downloads[0];
    expect(download.suggestedFilename()).toBe('SYNTH_1-inflight-video-zoomIn-9x16.mp4');
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    const bytes = readFileSync(path);
    expect(bytes.subarray(4, 8).toString('latin1')).toBe('ftyp');
    expect(bytes.includes(Buffer.from('soun'))).toBe(false);
    // The job's receipt is in the Jobs bar (desktop) or the Jobs sheet (phone).
    // Finished jobs sit folded under "Done" in the Jobs list (Choose and Home round 2): open it if it is closed.
    const openDone = async (scope: Locator) => {
      const done = scope.getByTestId('v3-jobs-done');
      if (await done.count() && !(await done.evaluate((el: HTMLDetailsElement) => el.open))) await done.locator(':scope > summary').click();
    };
    if (phone) {
      await page.getByTestId('v3-jobs-line').click();
      const sheet = page.getByTestId('v3-jobs-sheet');
      await openDone(sheet);
      await expect(sheet.getByTestId('v3-receipt').first()).toContainText('Video · SYNTH_1.jpg');
      await expect(sheet.getByTestId('v3-receipt').first()).toContainText('Video saved. Originals untouched.');
      await page.keyboard.press('Escape');
    } else {
      await page.getByTestId('v3-jobs-toggle').click();
      const receipts = page.getByTestId('v3-jobs-list');
      await openDone(receipts);
      await expect(receipts.getByTestId('v3-receipt').first()).toContainText('Video · SYNTH_1.jpg');
      await expect(receipts.getByTestId('v3-receipt').first()).toContainText('Video saved. Originals untouched.');
    }
  }
  expect(errors).toEqual([]);
});

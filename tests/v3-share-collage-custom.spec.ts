import { expect, test, type Download } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expectThumbReach, toShare } from './v3-share-helpers';

// InFlight V3 Share › Collage additions (owner-approved wireframes "Desktop · Share › Collage" and "Phone · Collage",
// 30 Nov 2026): ✎ Custom layout (move and resize frames with snapping, add, remove, save your own layout), Templates,
// Background (colour, from photos, a blurred photo) and Save as Social JPEG or PDF photobook (300 ppi, 3 mm bleed) with
// the pixel check. Synthetic 2000 × 1600 pictures, drawn in the page.

const SHOTS = process.env.V3_SHOTS;

test('Share › Collage: custom layout, templates, backgrounds and a 300 ppi PDF photobook that never enlarges', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const phone = testInfo.project.name === 'phone';
  if (SHOTS && !phone) await page.setViewportSize({ width: 1440, height: 900 });
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 3, { width: 2000, height: 1600 });

  await page.getByTestId('v3-share-mode-collage').click();
  await expect(page.getByTestId('v3-share-collage')).toBeVisible();
  await expect(page.getByTestId('v3-share-cell')).toHaveCount(3);
  if (phone) await expectThumbReach(page);
  // Collage JPEG and PDF use fixed encoder settings; neither should offer the shared Formats/Carousel slider.
  await expect(page.locator('.v3-share-save input[type=range]')).toHaveCount(0);

  // ✎ Custom layout: the cells become frames that move and resize, with tooltips on every control.
  await page.getByTestId('v3-collage-custom').click();
  const frames = page.getByTestId('v3-collage-frame');
  await expect(frames).toHaveCount(3);
  await expect(page.getByTestId('v3-collage-tools')).toBeVisible();
  const first = frames.first();
  const at = (await first.boundingBox())!;
  // Keyboard: Shift+Arrow nudges 5% of the page.
  await first.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expect.poll(async () => (await first.boundingBox())!.y).toBeGreaterThan(at.y + 2);
  // Pointer: drag the frame, then its corner.
  const moved = (await first.boundingBox())!;
  await page.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2);
  await page.mouse.down();
  await page.mouse.move(moved.x + moved.width / 2 + 30, moved.y + moved.height / 2 + 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await first.boundingBox())!.x)).not.toBe(Math.round(moved.x));
  // Resize the top-most frame (a later frame is drawn over an earlier one's corner where they overlap).
  const last = frames.last();
  const before = (await last.boundingBox())!;
  const corner = last.locator('.v3-collage-corner');
  const c = (await corner.boundingBox())!;
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width / 2 - 40, c.y + c.height / 2 - 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await last.boundingBox())!.width).toBeLessThan(before.width - 10);

  // Add a frame, choose it, remove it.
  await page.getByTestId('v3-collage-add-frame').click();
  await expect(frames).toHaveCount(4);
  await frames.nth(3).focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('v3-collage-remove-frame').click();
  await expect(frames).toHaveCount(3);

  // Save as my layout; it is listed to use again.
  await page.getByTestId('v3-collage-save-layout').click();
  await expect(page.getByText('Give the layout a name.')).toBeVisible();
  await page.getByTestId('v3-collage-layout-name').fill('Trio');
  await page.getByTestId('v3-collage-save-layout').click();
  await expect(page.getByText('Saved Trio.')).toBeVisible();
  await expect(page.getByTestId('v3-collage-my-layouts')).toContainText('Use Trio');
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${testInfo.project.name}-share-collage-custom.png`) });
  await page.getByTestId('v3-collage-custom').click();
  await expect(page.getByTestId('v3-collage-tools')).toHaveCount(0);
  await expect(page.getByTestId('v3-share-cell')).toHaveCount(3);

  // Templates.
  await page.getByTestId('v3-collage-template-staggered-four').click();
  await expect(page.getByTestId('v3-share-cell')).toHaveCount(4);
  await page.getByTestId('v3-collage-template-before-after').click();
  await expect(page.getByTestId('v3-share-cell')).toHaveCount(2);
  await page.getByTestId('v3-collage-template-four-seasons').click();
  await expect(page.getByTestId('v3-share-cell')).toHaveCount(4);

  // Background: from the photos, a blurred photo, back to white.
  await page.getByTestId('v3-collage-template-staggered-four').click();
  await page.getByTestId('v3-collage-bg-from-photos').click();
  await expect(page.getByTestId('v3-collage-bg-from-photos')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('v3-collage-bg-photo-button').click();
  await expect(page.getByTestId('v3-collage-bg-which')).toBeVisible();
  await expect(page.getByTestId('v3-collage-bg-photo')).toBeVisible();
  await page.getByRole('radio', { name: 'White' }).click();
  await expect(page.getByTestId('v3-collage-bg-photo')).toHaveCount(0);

  // PDF photobook: Before and after needs taller frames than these photos have at 300 ppi on A4: warned, not saved.
  await page.getByTestId('v3-collage-save-as').getByRole('radio', { name: 'PDF photobook' }).click();
  await expect(page.locator('.v3-share-save input[type=range]')).toHaveCount(0);
  await page.getByTestId('v3-collage-template-before-after').click();
  await expect(page.getByTestId('v3-collage-pdf-check')).toContainText('⚠ 2 frames below 300 ppi');
  await expect(page.getByTestId('v3-share-save')).toBeDisabled();
  // Staggered four fits: every frame has its 300 ppi, and the PDF is saved with its bleed.
  await page.getByTestId('v3-collage-template-staggered-four').click();
  await expect(page.getByTestId('v3-collage-pdf-check')).toHaveText('Every frame has 300 ppi or more');
  await expect(page.getByTestId('v3-share-save')).toContainText('Save PDF · A4');
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 180_000 }).toBe(1);
  expect(downloads[0].suggestedFilename()).toBe('inflight-photobook-a4.pdf');
  const path = testInfo.outputPath(downloads[0].suggestedFilename());
  await downloads[0].saveAs(path);
  const pdf = readFileSync(path).toString('latin1');
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  expect(pdf).toContain('/BleedBox');
  expect(pdf).toContain('/TrimBox');
  // Three photos embedded as JPEGs (DCTDecode), never resampled to a fixed size.
  expect(pdf.match(/\/Filter \/DCTDecode/g)?.length).toBe(3);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${testInfo.project.name}-share-collage-pdf.png`) });
  expect(errors).toEqual([]);
});

import { expect, test, type Download, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { closeSaveSettings, openSaveSettings, toShare } from './v3-share-helpers';

// InFlight V3 Share (owner, 1 Dec 2026): "Copy and paste overlays on the canvas. Custom over-type on the actual image.
// Drag and snap to position align left etc." Snap guides while dragging (drawn only during the drag, said in words),
// Line up left / centre / right and top / middle / bottom, T or W and the arrow keys, typing straight over the text on
// the photo (the typed words win over the details), Ctrl+C / Ctrl+V and the panel's Copy / Paste between photos, and the
// watermark's repeat and second line in a full-size save. Synthetic pictures are drawn in the page.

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

/** Every overlay row's text in the panel. */
const rowValues = (page: Page) => page.getByRole('textbox', { name: /^Row \d+$/ }).evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value));

async function openPanel(page: Page) {
  const tabs = page.getByRole('tab', { name: 'Overlay' });
  if (await tabs.isVisible()) return;
  await page.getByRole('button', { name: /^Finishing/ }).first().click();
  await expect(tabs).toBeVisible();
}

test('Overlay on the photo: snap guides while dragging, Line up, keys, type over the text, copy and paste between photos', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const phone = testInfo.project.name === 'phone';
  const errors = await toShare(page, 2);
  const card = page.getByTestId('v3-share-shape').first();
  const photo = card.getByTestId('v3-share-photo');

  // Text on, the With overlay version, and the panel's new tools: Copy / Paste, Type on photo, Line up, Snap.
  await openPanel(page);
  await page.getByRole('tab', { name: 'Overlay' }).click();
  await page.getByTestId('v3-share-text-on').check();
  await expect(page.getByTestId('v3-share-copy')).toBeVisible();
  await expect(page.getByTestId('v3-share-paste')).toBeDisabled();
  await expect(page.getByTestId('v3-share-snap')).toBeChecked();
  await expect(page.getByTestId('v3-share-lineup-text').getByRole('button')).toHaveCount(6);
  // Line up moves one axis: from Bottom left, "Line up: Right" keeps the bottom row.
  await page.getByTestId('v3-share-lineup-text').getByRole('button', { name: 'Line up: Right' }).click();
  await expect(page.getByRole('radio', { name: 'Bottom right' }).first()).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('v3-share-lineup-text').getByRole('button', { name: 'Line up: Top' }).click();
  await expect(page.getByRole('radio', { name: 'Top right' }).first()).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('v3-share-lineup-text').getByRole('button', { name: 'Line up: Left' }).click();
  await page.getByTestId('v3-share-lineup-text').getByRole('button', { name: 'Line up: Bottom' }).click();
  await expect(page.getByRole('radio', { name: 'Bottom left' }).first()).toHaveAttribute('aria-checked', 'true');

  // Type on photo: a box over the text, holding the words shown; the typed words win; Enter keeps them (one Undo step).
  await page.getByTestId('v3-share-type-on-photo').click();
  const typing = card.getByTestId('v3-share-overtype');
  await expect(typing).toBeVisible();
  await expect(typing).toBeFocused();
  await expect(card.getByTestId('v3-share-said')).toContainText('Typed words replace');
  await typing.fill('Over the valley');
  await typing.press('Enter');
  await expect(typing).toHaveCount(0);
  await expect(card.getByRole('radio', { name: 'With overlay' })).toHaveAttribute('aria-checked', 'true');
  await openPanel(page);
  await page.getByRole('tab', { name: 'Overlay' }).click();
  await expect.poll(() => rowValues(page)).toContain('Over the valley');

  // Keys: T picks the text (said in words, a dashed outline round it), an arrow moves it, Esc lets go.
  await photo.focus();
  await page.keyboard.press('t');
  await expect(card.getByTestId('v3-share-said')).toHaveText('Text picked: arrows move it, Esc lets go');
  await expect(card.getByTestId('v3-share-picked')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await openPanel(page);
  await expect(page.getByText(/Placed by hand/).first()).toBeVisible();
  await photo.focus();
  await page.keyboard.press('Escape');
  await expect(card.getByTestId('v3-share-picked')).toHaveCount(0);
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', 'share');

  if (!phone) {
    // Drag the text near the middle: guide lines show only while dragging (a pattern per kind) and the snap is said.
    await page.keyboard.press('t');
    const outline = (await card.getByTestId('v3-share-picked').boundingBox())!;
    const box = (await photo.boundingBox())!;
    await page.keyboard.press('Escape');
    await page.mouse.move(outline.x + outline.width / 2, outline.y + outline.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.49, box.y + box.height * 0.48, { steps: 10 });
    const guides = card.getByTestId('v3-share-guides');
    await expect(guides).toBeVisible();
    await expect(guides).toHaveAttribute('data-kinds', /centre/);
    await page.mouse.up();
    await expect(guides).toHaveCount(0);
    await expect(card.getByTestId('v3-share-said')).toContainText(/Snapped: .*Centre/);
  }

  // Copy on this photo (Ctrl+C on the shape), go to the next photo, paste (Ctrl+V): the same words and place, one Undo.
  await photo.focus();
  await page.keyboard.press('Control+c');
  await expect(page.getByText('Text and watermark copied').first()).toBeVisible();
  await page.getByRole('button', { name: 'Next photo' }).click();
  await expect(page.getByTestId('v3-share-photo-of')).toHaveText('Photo 2 of 2');
  await openPanel(page);
  await page.getByRole('tab', { name: 'Overlay' }).click();
  await expect(page.getByTestId('v3-share-text-on')).not.toBeChecked();
  await expect(page.getByTestId('v3-share-paste')).toBeEnabled();
  await page.getByTestId('v3-share-shape').first().getByTestId('v3-share-photo').focus();
  await page.keyboard.press('Control+v');
  await openPanel(page);
  await page.getByRole('tab', { name: 'Overlay' }).click();
  await expect(page.getByTestId('v3-share-text-on')).toBeChecked();
  await expect.poll(() => rowValues(page)).toContain('Over the valley');
  expect(errors).toEqual([]);
});

test('Watermark: repeat across the photo and a two-line mark, saved at full size; a plain logo ground can be cleared', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 2);
  await openPanel(page);
  await page.getByRole('tab', { name: 'Watermark' }).click();
  await page.getByTestId('v3-share-apply').getByRole('radio', { name: /All 2 photos/ }).click();

  // A JPEG logo on a plain white ground: taken as a PNG, and its ground cleared on request (in this browser only).
  const jpeg = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 120; c.height = 60;
    const g = c.getContext('2d')!; g.fillStyle = '#ffffff'; g.fillRect(0, 0, 120, 60); g.fillStyle = '#1a1a1a'; g.fillRect(30, 15, 60, 30);
    return c.toDataURL('image/jpeg', 0.95).split(',')[1];
  });
  await page.getByTestId('v3-share-mark-file').setInputFiles({ name: 'studio-logo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') });
  const library = page.getByTestId('v3-share-mark-library');
  await expect(library.getByRole('radio', { name: /studio-logo/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('v3-share-mark-clear-ground').click();
  await expect(page.getByTestId('v3-share-mark-ground-note')).toHaveText('Background removed');

  // A signature with a second line, repeated across the photo (no place to drag, so no nine points shown).
  await page.getByTestId('v3-share-mark-add-signature').click();
  await page.getByTestId('v3-share-signature-text').fill('A. Photographer');
  await page.getByTestId('v3-share-signature-save').click();
  const second = page.getByRole('textbox', { name: 'Second line' });
  await second.fill('example.org');
  await second.press('Enter');
  await page.getByTestId('v3-share-mark-tile').check();
  await expect(page.getByText('Staggered rows over the whole photo; not dragged').first()).toBeVisible();
  await expect(page.getByTestId('v3-share-lineup-mark')).toHaveCount(0);

  // Save both: clean and with the mark for each, every file at the photo's full size (never downsampled).
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'All 2 ready' }).click();
  await closeSaveSettings(page);
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(4);
  for (const download of downloads) {
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    expect(jpegSize(readFileSync(path))).toEqual({ width: 1500, height: 1000 });
  }
  expect(errors).toEqual([]);
});

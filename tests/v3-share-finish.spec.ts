import { expect, test, type Download, type Page } from '@playwright/test';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// InFlight V3 Share round 2 (owner feedback, 30 Nov 2026): V2's overlay rows (off until turned on; font, colour, a box
// behind the text, dragged freely), the watermark library, any-colour borders, zoom inside a shape, platform shapes most
// used first with prints A0–A7 and inches, the editable carousel, and a save that is ONE Jobs item. Synthetic pictures
// are drawn in the page; nothing comes from a camera or a person. Screenshots go to V3_SHOTS when set.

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

async function toShare(page: Page, count: number) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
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
  await page.getByRole('button', { name: new RegExp(`^Edit ${count} picks?\\b`) }).click({ timeout: 120_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  await expectExportReady(page, count, 180_000);
  await expect(page.locator('.v3-share-canvas-img').first()).toBeVisible({ timeout: 60_000 });
  return errors;
}

const shape = (page: Page, id: string) => page.locator(`[data-testid="v3-share-shape"][data-shape="${id}"]`);
async function shot(page: Page, name: string, project: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${project}-${name}.png`) });
}

/** The phone keeps the finishing panel in a sheet; open it when it is not already showing. */
async function openPanel(page: Page) {
  const tabs = page.getByRole('tab', { name: 'Overlay' });
  if (await tabs.isVisible()) return;
  await page.getByRole('button', { name: /^Finishing/ }).first().click();
  await expect(tabs).toBeVisible();
}

test('Add a format: choose one platform from named icons; print choices still show quality', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  if (testInfo.project.name === 'phone') await page.setViewportSize({ width: 320, height: 667 });
  const errors = await toShare(page, 1);
  await page.getByTestId('v3-share-add').click();
  const sheet = page.getByTestId('v3-share-add-sheet');
  await expect(sheet).toBeVisible();
  const platforms = await sheet.locator('[data-platform]').evaluateAll((items) => items.map((item) => item.getAttribute('data-platform')));
  expect(platforms).toEqual(['instagram', 'facebook', 'tiktok', 'youtube', 'x', 'linkedin', 'pinterest', 'threads', 'bluesky', 'whatsapp', 'snapchat']);
  const picker = sheet.getByTestId('v3-share-platforms');
  // The marks are decorative; the full platform names are real controls at the narrow phone size too.
  for (const platform of platforms) {
    const button = picker.locator(`[data-platform="${platform}"]`);
    await expect(button).toHaveAccessibleName(/\S/);
    await expect(button.locator('svg').first()).toBeVisible();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const instagram = picker.getByRole('button', { name: 'Instagram', exact: true });
  await expect(instagram).toHaveAttribute('aria-pressed', 'true');
  for (const id of ['ig45', 'ig11', 'ig191', 'story', 'reel']) await expect(sheet.getByTestId(`v3-share-preset-${id}`)).toBeVisible();
  await expect(sheet.getByTestId('v3-share-preset-yt169')).toHaveCount(0);
  for (const [platform, id] of [['YouTube', 'yt169'], ['Pinterest', 'pin23'], ['WhatsApp', 'wastatus'], ['Snapchat', 'snap']]) {
    const choice = picker.getByRole('button', { name: platform, exact: true });
    if (testInfo.project.name === 'phone') await choice.tap();
    else await choice.press('Enter');
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByTestId(`v3-share-preset-${id}`)).toBeVisible();
    await expect(sheet.getByTestId('v3-share-preset-ig45')).toHaveCount(0);
  }
  await expect(instagram).toHaveAttribute('aria-pressed', 'false');
  const prints = sheet.getByTestId('v3-share-prints');
  for (const name of ['A0 · 841 × 1189 mm', 'A2 · 420 × 594 mm', 'A5 · 148 × 210 mm', 'A7 · 74 × 105 mm', '4 × 6 in', '8 × 10 in', '12 × 18 in', '24 × 36 in']) {
    await expect(prints.getByRole('button', { name: new RegExp(name.replace(/[·×]/g, '.')) })).toBeVisible();
  }
  // 1,500 × 1,000 pixels: soft at A0, sharp at A7. Prints use the photo's own pixels, never enlarged.
  await expect(sheet.getByTestId('v3-share-preset-a0')).toContainText('soft');
  await expect(sheet.getByTestId('v3-share-preset-a7')).toContainText('sharp');
  await expect(sheet).toContainText('never enlarged');
  await shot(page, 'share2-add-shape', testInfo.project.name);
  await sheet.getByTestId('v3-share-preset-in8x10').click();
  await expect(sheet).toBeHidden();
  if (testInfo.project.name !== 'phone') {
    await expect(shape(page, 'in8x10')).toContainText('Print 8 × 10 in');
    await expect(shape(page, 'in8x10')).toContainText(/ppi/);
  } else {
    await expect(page.getByRole('tab', { name: /Print 8 × 10 in/ })).toBeVisible();
  }
  await page.getByTestId('v3-share-add').click();
  await picker.getByRole('button', { name: 'YouTube', exact: true }).click();
  await sheet.getByTestId('v3-share-preset-yt169').click();
  await expect(sheet).toBeHidden();
  if (testInfo.project.name === 'phone') await expect(page.getByRole('tab', { name: /YouTube.*16:9/ })).toBeVisible();
  else await expect(shape(page, 'yt169')).toContainText(/YouTube.*16:9/);
  expect(errors).toEqual([]);
});

test('Text is off until turned on, then V2\'s rows: font, colour, a box behind, lining up, dragged freely; any-colour border; zoom inside a shape', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const phone = testInfo.project.name === 'phone';
  const errors = await toShare(page, 2);
  await page.getByTestId('v3-share-add').click();
  await page.getByTestId('v3-share-preset-ig45').click();
  await expect(page.getByTestId('v3-share-add-sheet')).toBeHidden();
  const card = phone ? page.getByTestId('v3-share-shape') : shape(page, 'ig45');
  if (phone) await page.getByRole('tab', { name: /Instagram Portrait 4:5/ }).click();

  // Zoom inside the shape: + makes it tighter (fewer of the photo's own pixels, never enlarged); double-click resets.
  await expect(card.getByTestId('v3-share-shape-zoom')).toHaveText('100%');
  await card.getByTestId('v3-share-shape-zoom-in').click();
  await expect(card.getByTestId('v3-share-shape-zoom')).toHaveText('125%');
  await expect(card).toContainText('640 × 800');
  if (!phone) {
    // Ctrl+scroll zooms inside the shape too (a plain scroll zooms the canvas).
    const box = (await card.getByTestId('v3-share-photo').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -200);
    await page.keyboard.up('Control');
    await expect.poll(async () => Number((await card.getByTestId('v3-share-shape-zoom').textContent())!.replace('%', ''))).toBeGreaterThan(125);
  }
  await card.getByTestId('v3-share-photo').dblclick();
  await expect(card.getByTestId('v3-share-shape-zoom')).toHaveText('100%');
  await expect(card).toContainText('800 × 1,000');

  // Text: off by default, so the With overlay version has nothing to draw and no overlay copy is counted.
  await openPanel(page);
  await page.getByRole('tab', { name: 'Overlay' }).click();
  await expect(page.getByTestId('v3-share-text-on')).not.toBeChecked();
  await page.getByTestId('v3-share-apply').getByRole('radio', { name: /All 2 photos/ }).click();
  await page.getByTestId('v3-share-text-on').check();
  const row1 = page.getByRole('textbox', { name: 'Row 1' });
  await row1.fill('Kingfisher · {Filename}');
  await row1.press('Enter');
  // The row's controls carry words, not only glyphs.
  for (const word of ['Up', 'Down', 'Remove']) await expect(page.getByRole('button', { name: new RegExp(`^Move row 1|^Remove row 1`) }).filter({ hasText: word })).toHaveCount(1);
  await page.getByTestId('v3-share-row-look').first().click();
  await page.getByTestId('v3-share-row-font').selectOption('playfair');
  await page.getByTestId('v3-share-row-colour').fill('#ffd400');
  await page.getByTestId('v3-share-row-colour').blur();
  await page.getByTestId('v3-share-align').getByRole('radio', { name: 'Centre' }).click();
  await page.getByTestId('v3-share-box').check();
  await expect(page.getByTestId('v3-share-box-colour')).toBeVisible();
  await expect(page.getByTestId('v3-share-row-font')).toHaveValue('playfair');
  await shot(page, 'share2-text', testInfo.project.name);

  // Border in any colour: it shrinks the photo, never covers it.
  await page.getByRole('tab', { name: 'Border' }).click();
  await page.getByTestId('v3-share-border-kind').getByRole('radio', { name: 'Colour' }).click();
  await page.getByTestId('v3-share-border-colour').fill('#2266aa');
  await page.getByTestId('v3-share-border-colour').blur();
  await expect(page.getByText(/photo [\d,]+ × [\d,]+ inside/).first()).toBeVisible();
  await expect(page.getByText('#2266AA')).toBeVisible();

  if (!phone) {
    // Drag the text on the With overlay version: it is placed by hand, and a nine point puts it back.
    await page.getByRole('tab', { name: 'Overlay' }).click();
    await card.getByRole('radio', { name: 'With overlay' }).click();
    const photo = card.getByTestId('v3-share-photo');
    const box = (await photo.boundingBox())!;
    // The rows sit at the bottom left by default: grab them there and drop them near the middle top.
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.9);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.35, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText(/Placed by hand/).first()).toBeVisible();
    await page.getByRole('radio', { name: 'Bottom right' }).first().click();
    await expect(page.getByText(/Placed by hand/)).toHaveCount(0);
    await shot(page, 'share2-border-text', testInfo.project.name);
  }
  expect(errors).toEqual([]);
});

test('Watermark library: the kite, a signature in a chosen font and your own PNG, kept in this browser; save is one Jobs item', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 2);
  await openPanel(page);
  await page.getByRole('tab', { name: 'Watermark' }).click();
  await page.getByTestId('v3-share-apply').getByRole('radio', { name: /All 2 photos/ }).click();
  const library = page.getByTestId('v3-share-mark-library');
  await expect(library.getByRole('radio')).toHaveCount(2); // None and the kite
  await page.getByTestId('v3-share-mark-add-signature').click();
  await page.getByTestId('v3-share-signature-text').fill('© A. Photographer');
  await page.getByTestId('v3-share-signature-save').click();
  await expect(library.getByRole('radio', { name: /A\. Photographer/ })).toHaveAttribute('aria-checked', 'true');
  // Your own PNG: a small drawn logo, read in this browser only.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 80; c.height = 40;
    const g = c.getContext('2d')!; g.fillStyle = '#ffffff'; g.fillRect(4, 4, 72, 32); g.fillStyle = '#000'; g.fillRect(20, 12, 40, 16);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.getByTestId('v3-share-mark-file').setInputFiles({ name: 'my-logo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(library.getByRole('radio', { name: /my-logo/ })).toHaveAttribute('aria-checked', 'true');
  await expect(library.getByRole('radio')).toHaveCount(4);
  await library.getByRole('radio', { name: /InFlight kite/ }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await shot(page, 'share2-library', testInfo.project.name);
  // Kept in this browser only (its own storage), never uploaded.
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('inflight.v3.share') ?? '{}').marks?.length ?? 0);
  expect(stored).toBe(2);

  // Save both photos: ONE Jobs item with one progress bar, every file at full size (clean + with the kite).
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'All 2 ready' }).click();
  await closeSaveSettings(page);
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(4);
  const progress = page.getByTestId('v3-share-progress').first();
  await expect(progress).toContainText('Saved 4 files');
  await expect(progress.locator('progress')).toHaveCount(1);
  for (const download of downloads) {
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    expect(jpegSize(readFileSync(path))).toEqual({ width: 1500, height: 1000 });
  }
  expect(errors).toEqual([]);
});

test('Carousel is editable: choose a panel, give it text, move it later, drag a panel to reframe, joins shown; one Jobs save', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 3);
  await page.getByTestId('v3-share-mode-carousel').click();
  await expect(page.getByTestId('v3-share-carousel')).toBeVisible();
  if (!(await page.getByTestId('v3-share-panel-edit').isVisible())) await page.getByRole('button', { name: /^Carousel/ }).first().click();
  const editor = page.getByTestId('v3-share-panel-edit');
  await expect(editor).toContainText('Panel 1');
  await page.getByTestId('v3-share-panel-text').fill('Day one');
  await page.getByTestId('v3-share-panel-text').press('Enter');
  await page.getByTestId('v3-share-panel-later').click();
  await expect(editor).toContainText('Panel 2');
  await expect(page.getByTestId('v3-share-panel-text')).toHaveValue('Day one');
  // Several photos: each panel is its own photo, and dragging a panel reframes it (its own zoom too).
  await page.getByRole('radio', { name: 'Several photos in order' }).click();
  const panels = page.getByTestId('v3-share-strip-panel');
  await expect(panels).toHaveCount(3);
  await panels.nth(0).click();
  await expect(page.getByTestId('v3-share-panel-edit')).toContainText('Panel 1');
  await page.getByRole('button', { name: 'Zoom in' }).last().click();
  await expect(page.getByTestId('v3-share-panel-zoom')).toHaveText('125%');
  await shot(page, 'share2-carousel', testInfo.project.name);
  // Back to one wide photo: the joins are drawn and checked.
  await page.getByRole('radio', { name: 'One wide photo, split seamlessly' }).click();
  await expect(page.getByTestId('v3-share-joins')).toBeVisible();
  await expect(page.locator('.v3-share-seam')).toHaveCount(2);
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(3);
  for (const download of downloads) {
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    expect(jpegSize(readFileSync(path))).toEqual({ width: 500, height: 625 });
  }
  expect(errors).toEqual([]);
});

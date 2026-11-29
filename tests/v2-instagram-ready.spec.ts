import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Ready to post (a preview, off by default; its files keep their first name, Instagram-ready): one press edits the photo
// with the checked Auto, frames its ticked formats and saves a JPEG of each through the ordinary export. With no format
// ticked it picks one Instagram shape. These pictures are drawn stripes, not photographs, so the test does not judge the
// edit or the framing round a subject (no detector finds one, and then nothing is guessed): it checks that the button is
// absent without the switch, and that one press ends in JPEGs of the promised sizes with nothing else to press.

test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The top bar button is checked on desktop.'); });

async function stripes(page: Page, width: number, height: number): Promise<string> {
  return page.evaluate(([w, h]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const context = canvas.getContext('2d')!;
    const step = Math.max(8, Math.round(Math.max(w, h) / 40));
    for (let i = 0; i * step < w + h; i += 1) {
      context.fillStyle = i % 2 ? 'rgb(96,118,104)' : 'rgb(150,140,120)';
      context.fillRect(0, i * step, w, step);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }, [width, height] as const);
}

async function openProject(page: Page, preview: boolean, size: { width: number; height: number }) {
  if (preview) await page.addInitScript(() => localStorage.setItem('kestrel.preview.instagram-ready.v1', '1'));
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel(/name/i).first().fill('Instagram ready');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const encoded = await stripes(page, size.width, size.height);
  await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
  await root.evaluate((target, data) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], 'stripes.jpg', { type: 'image/jpeg' }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, encoded);
  await expect(root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option')).toHaveCount(1, { timeout: 30_000 });
  return root;
}

/** Width and height from a JPEG's frame header (the first start-of-frame marker). */
function jpegSize(bytes: Buffer): [number, number] {
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + length;
  }
  throw new Error('No JPEG frame header found');
}

async function pressAndCollect(page: Page, root: ReturnType<Page['locator']>): Promise<{ name: string; size: [number, number]; said: string }> {
  const button = root.getByTestId('instagram-ready-button');
  await expect(button).toBeVisible();
  await expect(button).toHaveText('Ready to post');
  const downloaded = page.waitForEvent('download', { timeout: 150_000 });
  await button.click();
  const download = await downloaded;
  const bytes = await readFile((await download.path())!);
  // A JPEG (FF D8), from one press: no dialog was opened and nothing else was chosen.
  expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  await expect(page.getByRole('dialog', { name: /export/i })).toHaveCount(0);
  // The last word on the screen is what was done, once the file is saved (not the export's short "Exported 1 file.").
  const notice = page.getByTestId('action-notice');
  await expect(notice).toContainText('1 photo saved for Instagram.', { timeout: 30_000 });
  const said = (await notice.innerText()).replace(/\s+/g, ' ').trim();
  await expect(button).toBeEnabled({ timeout: 30_000 });
  return { name: download.suggestedFilename(), size: jpegSize(bytes), said };
}

test('without the preview switch there is no Ready to post button', async ({ page }) => {
  const root = await openProject(page, false, { width: 600, height: 400 });
  await expect(root.getByTestId('instagram-ready-button')).toHaveCount(0);
});

test('one press saves a landscape picture whole at 1080 pixels across', async ({ page }) => {
  test.setTimeout(240_000);
  const root = await openProject(page, true, { width: 1620, height: 1080 });
  const saved = await pressAndCollect(page, root);
  expect(saved.name).toMatch(/\.jpe?g$/i);
  expect(saved.size).toEqual([1080, 720]);
  // Drawn stripes hold no subject, and nothing is guessed.
  expect(saved.said).toContain('No clear subject was found, so the whole picture is kept.');
});

test('one press frames a picture taller than Instagram shows to 4:5 at 1080 by 1350', async ({ page }) => {
  test.setTimeout(240_000);
  const root = await openProject(page, true, { width: 1200, height: 2400 });
  const saved = await pressAndCollect(page, root);
  expect(saved.name).toMatch(/\.jpe?g$/i);
  expect(saved.size).toEqual([1080, 1350]);
  expect(saved.said).toContain('The picture is taller than Instagram shows, so the middle is framed 4:5.');
});

/** Tick a format on the open photo, the way a person does: Formats, then its Include switch (as v2-formats-preview does). */
async function includeFormat(root: Locator, label: string) {
  await root.getByRole('button', { name: 'Formats', exact: true }).first().click();
  const toggle = root.getByRole('button', { name: `Include ${label}`, exact: true });
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const close = root.getByRole('button', { name: 'Close Formats panel' });
  if (await close.isVisible()) await close.click();
}

test('with formats ticked, one press saves each ticked format at its own size and not the Original', async ({ page }) => {
  test.setTimeout(300_000);
  // Large enough that neither format has to be made smaller than it asks: 3840 x 2560.
  const root = await openProject(page, true, { width: 3840, height: 2560 });
  await includeFormat(root, 'Instagram Portrait');
  await includeFormat(root, 'YouTube / Widescreen');
  const files: Download[] = [];
  page.on('download', (download) => { files.push(download); });
  const button = root.getByTestId('instagram-ready-button');
  await expect(button).toBeVisible();
  await button.click();
  // Its own count of files is the last word, with what was done to the formats.
  const notice = page.getByTestId('action-notice');
  await expect(notice).toContainText('Exported 2 files.', { timeout: 200_000 });
  await expect(notice).toContainText('No clear subject was found, so each ticked format shows the middle of the picture.');
  await expect(page.getByRole('dialog', { name: /export/i })).toHaveCount(0);
  expect(files).toHaveLength(2);
  const sizes: string[] = [];
  for (const download of files) {
    const bytes = await readFile((await download.path())!);
    expect([bytes[0], bytes[1]], 'a JPEG').toEqual([0xff, 0xd8]);
    sizes.push(jpegSize(bytes).join('x'));
  }
  // 4:5 and 16:9, each exactly the size its format asks for; the picture's own shape (3:2) was not saved as well.
  expect(sizes.sort()).toEqual(['1080x1350', '1920x1080']);
});

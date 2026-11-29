import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Instagram-ready (a preview, off by default): one press edits the photo with the checked Auto, frames it for Instagram
// and saves a JPEG through the ordinary export. These pictures are drawn stripes, not photographs, so the test does not
// judge the edit or the framing round a subject (no detector finds one, and then nothing is guessed): it checks that the
// button is absent without the switch, and that one press ends in a JPEG of the promised size with nothing else to press.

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
  await expect(button).toHaveText('Instagram-ready');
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

test('without the preview switch there is no Instagram-ready button', async ({ page }) => {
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

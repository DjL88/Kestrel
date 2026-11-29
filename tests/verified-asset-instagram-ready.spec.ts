import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { mosaic } from './rawFixture';
import { licensedRaw, LICENSED_RAWS, sha256 } from './exportExactness';

/**
 * Ready to post on sensor RAWs (owner, 28 Nov 2026: "import a RAW and get a photo out that is ready for Instagram,
 * without pushing loads of buttons"; its files keep their first name, Instagram-ready). Through the real V2 app: import
 * one RAW, wait for its sensor develop, press the one button, and read the file that comes out. Nothing else is pressed
 * and no dialog is opened. No format is ticked here, so one Instagram shape is picked for the picture.
 *
 * What this proves: the press ends in a JPEG, drawn from the RAW's own develop, in a shape Instagram shows whole or in
 * one of its two framed shapes, no wider than 1,080 pixels and never enlarged, and the app says in words that it was
 * saved. What it does not prove: that the picture looks good. No test can; the edit is Auto's, and its checks are its own.
 *
 * Runs on the Vite dev server with the other verified-asset specs: npm run test:e2e:dev -- --grep "Ready to post".
 * The synthetic RAW always runs. The CC0 camera RAWs from raw.pixls.us run when ./raw-samples holds them
 * (node scripts/fetch-raw-samples.mjs --exactness; CI does this) and are skipped, saying so, otherwise.
 */

test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The top bar button is checked on desktop.'); });

async function newProjectWith(page: Page, name: string, bytes: Buffer) {
  await page.addInitScript(() => localStorage.setItem('kestrel.preview.instagram-ready.v1', '1'));
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill('Instagram-ready RAW');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const picker = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: 'Import', exact: true }).click();
  await (await picker).setFiles([{ name, mimeType: 'application/octet-stream', buffer: bytes }]);
  await expect(root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option')).toHaveCount(1, { timeout: 60_000 });
  return root;
}

/** Width and height from a JPEG's frame header (the first start-of-frame marker). */
function jpegSize(bytes: Buffer): { width: number; height: number } {
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    at += 2 + length;
  }
  throw new Error('No JPEG frame header found');
}

interface Made { width: number; height: number; bytes: number; pictureAspect: number; pressToFileMs: number; said: string }

/** Import the RAW, wait for its sensor develop, press Ready to post once and read what was saved. */
async function makeReady(page: Page, filename: string, raw: Buffer, timeout: number): Promise<Made> {
  const root = await newProjectWith(page, filename, raw);
  // The sensor develop, never the camera's embedded preview: the same badge the export proof waits for.
  await expect(root.getByTestId('picture-source').first()).toHaveAttribute('data-picture-source', /^raw-(screen|full)$/, { timeout });
  // The picture as the editor shows it (a turned RAW shows upright), which is the shape the plan is made from.
  const shown = root.getByTestId('canvas-frame').locator('img').first();
  await expect.poll(() => shown.evaluate((el: HTMLImageElement) => el.naturalWidth > 0 && el.naturalHeight > 0), { timeout }).toBe(true);
  const pictureAspect = await shown.evaluate((el: HTMLImageElement) => el.naturalWidth / el.naturalHeight);

  const button = root.getByTestId('instagram-ready-button');
  await expect(button).toBeVisible();
  await expect(button).toHaveText('Ready to post');
  const downloaded = page.waitForEvent('download', { timeout });
  const pressedAt = Date.now();
  await button.click();
  const download = await downloaded;
  const pressToFileMs = Date.now() - pressedAt;
  const bytes = await readFile((await download.path())!);
  expect(download.suggestedFilename()).toMatch(/\.jpe?g$/i);
  expect([bytes[0], bytes[1]], 'a JPEG').toEqual([0xff, 0xd8]);
  // One press: no export dialog was opened and nothing else was chosen.
  await expect(page.getByRole('dialog', { name: /export/i })).toHaveCount(0);
  // The last word on the screen is what was done, once the file is saved.
  const notice = page.getByTestId('action-notice');
  await expect(notice).toContainText('1 photo saved for Instagram.', { timeout: 60_000 });
  const said = (await notice.innerText()).replace(/\s+/g, ' ').trim();
  await expect(button).toBeEnabled({ timeout: 30_000 });
  return { ...jpegSize(bytes), bytes: bytes.length, pictureAspect, pressToFileMs, said };
}

/**
 * The saved file is one of the shapes the plan can choose for this picture, at most 1,080 wide and never enlarged.
 * `ownWidth` is the upright picture's own width in pixels when the test knows it (the synthetic RAW), else at least 1,080.
 */
function expectInstagramShape(made: Made, label: string, ownWidth = 1080) {
  const { width, height, pictureAspect } = made;
  expect(width, `${label}: no wider than Instagram's 1,080 pixels`).toBeLessThanOrEqual(1080);
  expect(width, `${label}: never wider than the picture's own pixels`).toBeLessThanOrEqual(ownWidth);
  const shape = width / height;
  // Whole picture (its own shape), 4:5 or square. A small picture rounds coarsely, so allow a pixel and a half of height.
  const tolerance = Math.max(0.01, 1.5 / height);
  const near = (target: number) => Math.abs(shape - target) <= tolerance * target;
  const which = near(0.8) ? '4:5' : near(1) ? 'square' : near(pictureAspect) ? 'whole' : null;
  expect(which, `${label}: ${width} × ${height} is the whole picture (${pictureAspect.toFixed(3)}), 4:5 or square`).not.toBeNull();
  // A camera RAW has the pixels: a framed copy is exactly Instagram's size, and a whole landscape is 1,080 across.
  if (ownWidth >= 1080 && which === '4:5' && !near(pictureAspect)) expect([width, height], label).toEqual([1080, 1350]);
  if (ownWidth >= 1080 && which === 'square' && !near(pictureAspect)) expect([width, height], label).toEqual([1080, 1080]);
  if (ownWidth >= 1080 && which === 'whole' && pictureAspect >= 1) expect(width, label).toBe(1080);
  return which!;
}

function report(label: string, made: Made, shape: string) {
  const line = `${label}: one press gave ${made.width} × ${made.height} (${shape}), ${Math.round(made.bytes / 1024)} KB, ${(made.pressToFileMs / 1000).toFixed(1)} s from press to file. Said: "${made.said}"`;
  // Printed for the CI log, and as a notice on the run, so the result can be read without opening a report.
  console.log(`[ready-to-post] ${line}`);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Ready to post on a RAW::${line.replace(/\r?\n/g, ' ')}`);
}

test('Ready to post: one press on a synthetic RAW saves a JPEG from its sensor develop, never enlarged', async ({ page }) => {
  test.setTimeout(240_000);
  const made = await makeReady(page, 'synthetic-z8.dng', Buffer.from(mosaic), 90_000);
  // A 96 × 64 mosaic with no subject in it. Shown upright it is 64 × 96, taller than Instagram shows, so the middle
  // 4:5 is used; shown on its side it is a landscape and is kept whole. Either way it is never made larger than it is.
  const upright = made.pictureAspect < 0.75;
  const shape = expectInstagramShape(made, 'synthetic RAW', upright ? 64 : 96);
  expect(shape).toBe(upright ? '4:5' : 'whole');
  expect(made.said).toContain(upright
    ? 'The picture is taller than Instagram shows, so the middle is framed 4:5.'
    : 'No clear subject was found, so the whole picture is kept.');
  report('synthetic-z8.dng', made, shape);
});

for (const sample of LICENSED_RAWS) {
  test(`Ready to post: one press on the CC0 camera RAW ${sample.what}`, async ({ page }) => {
    const bytes = licensedRaw(sample);
    test.skip(!bytes, `${sample.file} is not in ./raw-samples (run node scripts/fetch-raw-samples.mjs --exactness).`);
    expect(sha256(bytes!), `${sample.file} is the pinned CC0 sample`).toBe(sample.sha256);
    test.setTimeout(600_000);
    const made = await makeReady(page, sample.file, bytes!, 300_000);
    const shape = expectInstagramShape(made, sample.file);
    expect(made.bytes, 'a real picture, not an empty file').toBeGreaterThan(20_000);
    report(sample.file, made, shape);
  });
}

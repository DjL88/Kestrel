import { expect, test, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The import and its check behave the same on every layout.');
});

/**
 * Quick add (preview `quickImport`, off by default): photos appear and can be culled before their whole original has
 * been fingerprinted; the check runs in the background, says "Checking original" on each tile (words and an icon), and
 * export waits for it. Synthetic JPEGs padded to 5 MB, so the whole-file check reads several slices; every read of a
 * slice is slowed while the test runs, so the check is still going when the person culls.
 */
const COUNT = 12;
const PADDED_BYTES = 5 * 1024 * 1024;

async function slowReads(page: Page, quick: boolean) {
  await page.addInitScript((on) => {
    if (on) localStorage.setItem('kestrel.preview.quick-import.v1', '1');
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function (this: Blob) {
      if ((window as unknown as { __slowReads?: boolean }).__slowReads) await new Promise((r) => setTimeout(r, 120));
      return read.call(this);
    };
  }, quick);
}

async function newProject(page: Page, name: string) {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill(name);
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
  return root;
}

/** Drop COUNT distinct synthetic JPEGs (bytes after the image's end marker pad each to PADDED_BYTES), ten minutes apart. */
async function dropPhotos(page: Page, count: number) {
  await page.locator('.inflight-v2').evaluate(async (target, { count, padded }) => {
    (window as unknown as { __slowReads?: boolean }).__slowReads = true;
    const transfer = new DataTransfer();
    for (let n = 0; n < count; n += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 480; canvas.height = 320;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = `hsl(${(n * 47) % 360} 55% 50%)`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#fff';
      ctx.font = '96px sans-serif';
      ctx.fillText(String(n + 1), 40, 200);
      const jpeg = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
      const padding = new Uint8Array(Math.max(0, padded - jpeg.size)).fill(n + 1);
      const name = `DSC_${String(n + 1).padStart(4, '0')}.jpg`;
      transfer.items.add(new File([jpeg, padding], name, { type: 'image/jpeg', lastModified: Date.UTC(2025, 5, 14, 6) + n * 600_000 }));
    }
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, { count, padded: PADDED_BYTES });
}

test('?v2 Quick add: tiles show and can be culled while originals are checked; export waits for the check', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await slowReads(page, true);
  const root = await newProject(page, 'Quick add check');
  const strip = root.getByRole('listbox', { name: 'Project photographs' });
  const options = strip.getByRole('option');
  const checking = strip.locator('[data-testid="original-check"][data-state="checking"]');
  await dropPhotos(page, COUNT);

  // Photos arrive and say, in words, that their original is still being checked.
  await expect(options.first()).toBeVisible({ timeout: 60_000 });
  await expect(checking.first()).toBeVisible({ timeout: 30_000 });
  await expect(checking.first()).toHaveText(/^Checking original\. /);
  await expect(checking.first().locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await expect(options).toHaveCount(COUNT, { timeout: 120_000 });

  // Culling works at once: flag one and set one aside while checks are still running.
  expect(await checking.count(), 'some originals are still being checked').toBeGreaterThan(0);
  await options.first().click();
  await page.locator('body').evaluate((body) => (document.activeElement as HTMLElement | null)?.blur?.() ?? body.focus());
  await page.keyboard.press('f');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('x');
  await expect(root.getByTestId('decision-filter-flagged')).toHaveText(/Flagged \(1\)/);
  await expect(root.getByTestId('decision-filter-set-aside')).toHaveText(/\(1\)/);
  expect(await checking.count(), 'culling did not wait for the check').toBeGreaterThan(0);

  // Export every photo straight away: it waits for the remaining checks, then delivers every file.
  await options.first().click();
  await page.locator('body').evaluate((body) => (document.activeElement as HTMLElement | null)?.blur?.() ?? body.focus());
  await page.keyboard.press('Control+a');
  await expect(strip.getByRole('option', { selected: true })).toHaveCount(COUNT);
  await root.getByRole('button', { name: /^Export/ }).first().click();
  const dialog = page.getByRole('dialog', { name: /export/i });
  await expect(dialog).toContainText(`${COUNT} photos`);
  const downloaded = page.waitForEvent('download', { timeout: 180_000 });
  await dialog.getByRole('button', { name: /export bundle/i }).click();
  await expect(root.getByText(/originals? first\. The export starts when (it is|they are) done\./).first(),
    'the export says it is waiting for the check').toBeVisible({ timeout: 10_000 });
  const download = await downloaded;
  const files = unzipSync(await readFile((await download.path())!));
  const names = Object.keys(files);
  for (let n = 1; n <= COUNT; n += 1) {
    const stem = `DSC_${String(n).padStart(4, '0')}`;
    expect(names.some((name) => name.includes(stem)), `${stem} is exported`).toBe(true);
  }
  // By then every original has been checked: no tile still says so.
  await expect(checking).toHaveCount(0, { timeout: 60_000 });
  await expect(strip.locator('[data-testid="original-check"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('?v2 with Quick add off, nothing says "Checking original" and import is as before', async ({ page }) => {
  test.setTimeout(180_000);
  await slowReads(page, false);
  const root = await newProject(page, 'Quick add off');
  const strip = root.getByRole('listbox', { name: 'Project photographs' });
  const options = strip.getByRole('option');
  let seen = 0;
  await dropPhotos(page, 6);
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && await options.count() < 6) {
    seen = Math.max(seen, await strip.locator('[data-testid="original-check"]').count());
    await page.waitForTimeout(100);
  }
  await expect(options).toHaveCount(6);
  expect(seen, 'no tile ever shows the check').toBe(0);
  await expect(strip.locator('[data-testid="original-check"]')).toHaveCount(0);
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/\(6\)/);
});

test('?v2 Quick add: leaving mid-check and reopening the project checks the rest, from the stored copies', async ({ page }) => {
  test.setTimeout(240_000);
  await slowReads(page, true);
  const root = await newProject(page, 'Quick add reopen');
  const strip = root.getByRole('listbox', { name: 'Project photographs' });
  const options = strip.getByRole('option');
  const checking = strip.locator('[data-testid="original-check"][data-state="checking"]');
  await dropPhotos(page, 8);
  await expect(options).toHaveCount(8, { timeout: 120_000 });
  expect(await checking.count(), 'still checking when the project is left').toBeGreaterThan(0);
  await root.getByRole('button', { name: 'Back to projects' }).click();
  await root.getByText('Quick add reopen', { exact: true }).first().click();
  await expect(options).toHaveCount(8, { timeout: 60_000 });
  await expect(checking, 'the check starts again and finishes').toHaveCount(0, { timeout: 120_000 });
  await expect(strip.locator('[data-testid="original-check"][data-state="changed"]')).toHaveCount(0);
});

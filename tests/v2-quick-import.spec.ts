import { expect, test, type Locator, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';

/**
 * Quick add (preview `quickImport`, off by default): photos appear and can be culled before their whole original has
 * been fingerprinted; the check runs in the background, says "Checking original" on each tile (words and an icon), and
 * export waits for it. Synthetic JPEGs padded to 5 MB, so the whole-file check reads past the first MiB, which the import
 * itself never does. The test holds every such read (`__holdChecks`) until it lets them go (`__releaseChecks`), so what
 * is still being checked at each step is decided by the test, never by how fast the runner is.
 */
const COUNT = 12;
const PADDED_BYTES = 5 * 1024 * 1024;
const HEAD_BYTES = 1024 * 1024;

type Holds = { __holdChecks?: Promise<void>; __releaseChecks?: () => void };

async function heldChecks(page: Page, quick: boolean, extra: string[] = []) {
  await page.addInitScript(({ on, previews, head }) => {
    if (on) localStorage.setItem('kestrel.preview.quick-import.v1', '1');
    for (const key of previews) localStorage.setItem(key, '1');
    // Where each slice starts in its file, so a read past the first MiB (only the whole-file check makes one) can be held.
    const slice = Blob.prototype.slice;
    Blob.prototype.slice = function (this: Blob & { __from?: number }, start?: number, end?: number, type?: string) {
      const out = slice.call(this, start, end, type) as Blob & { __from?: number };
      const from = (this.__from ?? 0) + Math.max(0, start ?? 0);
      try { Object.defineProperty(out, '__from', { value: from }); } catch { /* left unmarked */ }
      return out;
    };
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function (this: Blob & { __from?: number }) {
      const hold = (window as unknown as Holds).__holdChecks;
      if (hold && (this.__from ?? 0) >= head) await hold;
      return read.call(this);
    };
  }, { on: quick, previews: extra, head: HEAD_BYTES });
}

/** Hold every whole-file read from now until released (a fresh hold each time). */
async function hold(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Holds;
    w.__holdChecks = new Promise<void>((resolve) => { w.__releaseChecks = resolve; });
  });
}

async function release(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Holds;
    const go = w.__releaseChecks;
    w.__holdChecks = undefined;
    w.__releaseChecks = undefined;
    go?.();
  });
}

async function newProject(page: Page, name: string) {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill(name);
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  return root;
}

/** Drop distinct synthetic JPEGs (bytes after the image's end marker pad each to PADDED_BYTES), ten minutes apart. */
async function dropPhotos(page: Page, count: number) {
  await page.locator('.inflight-v2').evaluate(async (target, { count, padded }) => {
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

async function blurToBody(page: Page) {
  await page.locator('body').evaluate((body) => (document.activeElement as HTMLElement | null)?.blur?.() ?? body.focus());
}

/** Stop every "Checking originals" task in Tasks, as many times as one starts again, while the reads are held. */
async function stopChecks(root: Locator, page: Page) {
  const rows = root.locator('[data-testid="task-row"]');
  if (!await rows.first().isVisible()) await root.getByTestId('tasks-wheel').click();
  await expect(rows.first()).toBeVisible();
  const stop = rows.getByRole('button', { name: 'Cancel Checking originals' });
  for (let round = 0; round < 6; round += 1) {
    const found = await stop.first().waitFor({ timeout: 3_000 }).then(() => true, () => false);
    if (!found) break;
    await stop.first().click();
    await page.waitForTimeout(400);
  }
  expect(await stop.count(), 'no check is left running').toBe(0);
  await root.getByTestId('tasks-wheel').click();
}

test.describe('desktop', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'The import and its check behave the same on every layout; the phone tile has its own test.');
  });

  test('?v2 Quick add: tiles show and can be culled while originals are checked; export waits for the check', async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await heldChecks(page, true);
    const root = await newProject(page, 'Quick add check');
    await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
    const strip = root.getByRole('listbox', { name: 'Project photographs' });
    const options = strip.getByRole('option');
    const checking = strip.locator('[data-testid="original-check"][data-state="checking"]');
    await hold(page);
    await dropPhotos(page, COUNT);

    // Photos arrive and say, in words, that their original is still being checked.
    await expect(options.first()).toBeVisible({ timeout: 60_000 });
    await expect(checking.first()).toBeVisible({ timeout: 30_000 });
    await expect(checking.first()).toHaveText(/^Checking original\. /);
    await expect(checking.first().locator('svg')).toHaveAttribute('aria-hidden', 'true');
    await expect(options).toHaveCount(COUNT, { timeout: 120_000 });
    // Every whole-file read is held, so every photo is still being checked.
    await expect(checking).toHaveCount(COUNT);

    // Culling works at once: flag one and set one aside while every check is still waiting.
    await options.first().click();
    await blurToBody(page);
    await page.keyboard.press('f');
    // Each key acts on the photo chosen at that moment: let the flag land before moving on, as a person would.
    await expect(root.getByTestId('decision-filter-flagged')).toHaveText(/Flagged \(1\)/);
    await options.nth(2).click();
    await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
    await blurToBody(page);
    await page.keyboard.press('x');
    await expect(root.getByTestId('decision-filter-set-aside')).toHaveText(/\(1\)/);
    await expect(root.getByTestId('decision-filter-flagged')).toHaveText(/Flagged \(1\)/);
    await expect(checking, 'culling did not wait for the check').toHaveCount(COUNT);

    // Export every photo straight away: it says it waits for the checks, then delivers every file once they finish.
    await options.first().click();
    await blurToBody(page);
    await page.keyboard.press('Control+a');
    await expect(strip.getByRole('option', { selected: true })).toHaveCount(COUNT);
    await root.getByRole('button', { name: /^Export/ }).first().click();
    const dialog = page.getByRole('dialog', { name: /export/i });
    await expect(dialog).toContainText(`${COUNT} photos`);
    const downloaded = page.waitForEvent('download', { timeout: 180_000 });
    await dialog.getByRole('button', { name: /export bundle/i }).click();
    await expect(root.getByText(`Checking ${COUNT} originals first. The export starts when they are done.`).first(),
      'the export says it is waiting for the check').toBeVisible({ timeout: 10_000 });
    await release(page);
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
    await heldChecks(page, false);
    const root = await newProject(page, 'Quick add off');
    await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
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
    await heldChecks(page, true);
    const root = await newProject(page, 'Quick add reopen');
    await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
    const strip = root.getByRole('listbox', { name: 'Project photographs' });
    const options = strip.getByRole('option');
    const checking = strip.locator('[data-testid="original-check"][data-state="checking"]');
    await hold(page);
    await dropPhotos(page, 8);
    await expect(options).toHaveCount(8, { timeout: 120_000 });
    await expect(checking, 'still checking when the project is left').toHaveCount(8);
    await root.getByRole('button', { name: 'Back to projects' }).click();
    // The reads held while the project was open end now, for a project that is no longer open: nothing is written.
    await release(page);
    await page.waitForTimeout(1_000);
    await root.getByText('Quick add reopen', { exact: true }).first().click();
    await expect(options).toHaveCount(8, { timeout: 60_000 });
    await expect(checking, 'the check starts again and finishes').toHaveCount(0, { timeout: 120_000 });
    await expect(strip.locator('[data-testid="original-check"]')).toHaveCount(0);
  });

  test('?v2 Quick add: a stopped check says "Not checked yet", never "Checking original", and a reopen checks them', async ({ page }) => {
    test.setTimeout(240_000);
    await heldChecks(page, true);
    const root = await newProject(page, 'Quick add stop');
    await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
    const strip = root.getByRole('listbox', { name: 'Project photographs' });
    const options = strip.getByRole('option');
    const badges = strip.locator('[data-testid="original-check"]');
    const unchecked = strip.locator('[data-testid="original-check"][data-state="unchecked"]');
    await hold(page);
    await dropPhotos(page, COUNT);
    await expect(options).toHaveCount(COUNT, { timeout: 120_000 });
    await expect(badges).toHaveCount(COUNT);
    // Stop the check in Tasks. The reads already going finish when released; the rest are not checked in this visit.
    await stopChecks(root, page);
    await release(page);
    await expect(unchecked.first()).toBeVisible({ timeout: 30_000 });
    await expect(unchecked.first()).toHaveText(/^Not checked yet\. The whole file has not been checked\./);
    await expect(unchecked.first().locator('svg')).toHaveAttribute('aria-hidden', 'true');
    // Nothing is checking them now, so no tile says it is.
    await page.waitForTimeout(1_500);
    const left = await unchecked.count();
    expect(left, 'some photos were left unchecked by the stop').toBeGreaterThan(0);
    await expect(badges).toHaveCount(left);
    await expect(strip.locator('[data-testid="original-check"][data-state="checking"]')).toHaveCount(0);

    // Leaving and reopening tries every one of them again.
    await root.getByRole('button', { name: 'Back to projects' }).click();
    await root.getByText('Quick add stop', { exact: true }).first().click();
    await expect(options).toHaveCount(COUNT, { timeout: 60_000 });
    await expect(badges, 'the reopened project checks the stopped photos').toHaveCount(0, { timeout: 120_000 });
  });
});

test('phone: the photo grid tile says, in its own name, that the original is still being checked', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone layout only.');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await heldChecks(page, true, ['kestrel.preview.phone-two-pages.v1']);
  const root = await newProject(page, 'Quick add phone');
  const grid = root.getByTestId('phone-grid-page');
  await expect(grid).toBeVisible({ timeout: 60_000 });
  await hold(page);
  await dropPhotos(page, 3);
  const tiles = grid.getByTestId('phone-grid-tile');
  await expect(tiles).toHaveCount(3, { timeout: 120_000 });
  const photo = tiles.first().getByRole('button').first();
  // The tile's label is what a screen reader says for it, so the check is in the label, and the badge is not read twice.
  await expect(photo).toHaveAccessibleName(/, Checking original$/);
  await expect(tiles.first().getByTestId('original-check')).toHaveAttribute('aria-hidden', 'true');
  await expect(tiles.first().getByTestId('original-check')).toHaveText(/^Checking original/);
  await release(page);
  await expect(grid.getByTestId('original-check')).toHaveCount(0, { timeout: 60_000 });
  await expect(photo).not.toHaveAccessibleName(/Checking original/);
});

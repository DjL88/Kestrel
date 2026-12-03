import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { startDesktopBatchExport } from '../scripts/bench-desktop-export.mjs';
import { openEdit } from './v3-edit-helpers';

// The native CLI uses WebDriver execute/sync. Run the same DOM steps against the production web app here;
// this checks its controls and downloads, not the installed app, sensor develop or native folder dialog.
const inPage = (page: Page) => (script: string, args: unknown[] = []) => page.evaluate(({ script, args }) => new Function(script)(...args), { script, args });

test('desktop benchmark routes Edit to Export and saves two separate photos', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'installed app benchmark layout');
  await openEdit(page, 2);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const ready = await startDesktopBatchExport(inPage(page), 2, { readyTimeoutMs: 30_000 });
  expect(ready).not.toBeNull();
  await expect(page.getByTestId('v3-share-save-settings-sheet')).toBeHidden();
  await expect(page.getByTestId('v3-share-progress')).toContainText('Saved 2 files from 2 photos', { timeout: 30_000 });
  await expect.poll(() => downloads.length).toBe(2);
  const jpegs = await Promise.all(downloads.map(async (download) => readFile(await download.path())));
  for (const jpeg of jpegs) expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
});

test('desktop benchmark does not save fewer than the requested photos', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'installed app benchmark layout');
  await openEdit(page, 2);
  const ready = await startDesktopBatchExport(inPage(page), 3, { readyTimeoutMs: 400, pollMs: 50 });
  expect(ready).toBeNull();
  await expect(page.getByTestId('v3-share-save-settings')).toHaveAttribute('data-ready-count', '2');
  await expect(page.getByTestId('v3-share-progress')).toHaveCount(0);
});

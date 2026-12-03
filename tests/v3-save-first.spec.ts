import { expect, test, type Download } from '@playwright/test';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { addEditPhotos } from './v3-edit-helpers';

// A save the person asks for goes ahead of the background "Editing your best" batch (release-candidate walkthrough,
// 1 Dec 2026: a phone JPEG save took 12.9 s while the batch ran, 2.1 s on desktop). The same one-photo save is timed
// while the batch is editing and again once it has finished; the first may wait for at most the one edit already
// running, never for the batch, and never sits in a worker's queue behind a pick's edit once its slot is granted.
// Measured on the phone project before the fix: 4.9 to 5.9 s during the batch (1.9 s after); after it, 2.9 s.
// Synthetic drawn photos only.

const COUNT = 10;

/** Start a one-photo save on Share and wait for its download: the time from the press to the file. */
async function timeSave(page: import('@playwright/test').Page, downloads: Download[]): Promise<number> {
  const before = downloads.length;
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click();
  await closeSaveSettings(page);
  const started = Date.now();
  const t0 = await page.evaluate(() => performance.now());
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBeGreaterThan(before);
  const ms = Date.now() - started;
  if (process.env.SAVE_FIRST_TRACE) {
    const trace = await page.evaluate((from) => performance.getEntries()
      .filter((e) => (e.entryType === 'mark' || e.entryType === 'measure') && e.startTime + e.duration >= from)
      .map((e) => `${Math.round(e.startTime - from)}+${Math.round(e.duration)} ${e.name} ${JSON.stringify((e as PerformanceMark).detail ?? '')}`), t0);
    console.log(`SAVE-TRACE ${ms}ms\n${trace.join('\n')}`);
  }
  return ms;
}

test('a save goes ahead of the background batch edit', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, COUNT, { width: 3000, height: 2000 });
  await page.getByRole('button', { name: new RegExp(`^Edit ${COUNT} picks?\\b`) }).click({ timeout: 180_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 120_000 });
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  await expect(page.locator('.v3-share-canvas-img').first()).toBeVisible({ timeout: 60_000 });

  // The batch is still editing the rest of the picks when the save is asked for.
  const batchRunning = await page.getByText(/Editing your best/).first().isVisible().catch(() => false);
  const duringMs = await timeSave(page, downloads);

  // Then again once every pick is edited: nothing in the background.
  await expectExportReady(page, COUNT, 300_000);
  const afterMs = await timeSave(page, downloads);

  const lockWaits = await page.evaluate(() => performance.getEntriesByName('v3:lock-wait')
    .map((e) => (e as PerformanceMeasure).detail as { forExport?: boolean; lockWaitMs?: number })
    .filter((d) => d?.forExport).map((d) => d.lockWaitMs ?? 0));
  // How long each export file waited in its edit worker's queue once it had its full-size slot (behind an edit the
  // worker was still running, before 1 Dec 2026: about 2 s on the phone project, so the save took 4.9 to 5.9 s).
  const exportQueueWaits = await page.evaluate(() => performance.getEntriesByName('v3:queue-wait')
    .map((e) => (e as PerformanceMark).detail as { cls?: string; waitedMs?: number })
    .filter((d) => d?.cls === 'export').map((d) => d.waitedMs ?? 0));
  // How long each edit waited for its subject outline while it held the full-size lock (0 once it waits outside it).
  const outlineWaits = await page.evaluate(() => performance.getEntriesByName('v3:outline-wait').map((e) => Math.round(e.duration)));
  const row = { project: testInfo.project.name, batchRunning, duringMs, afterMs, exportLockWaitsMs: lockWaits, exportQueueWaitsMs: exportQueueWaits, outlineWaitsInLockMs: outlineWaits };
  console.log(`SAVE-FIRST ${JSON.stringify(row)}`);
  await testInfo.attach('save-first.json', { body: JSON.stringify(row, null, 2), contentType: 'application/json' });

  expect(batchRunning).toBe(true);
  // Once it has its slot, the file starts at once: it never waits in a worker's queue behind the pick queue's edits.
  expect(exportQueueWaits.length).toBeGreaterThanOrEqual(2);
  for (const waited of exportQueueWaits) expect(waited).toBeLessThan(500);
  // At most the one edit already running, plus the save itself: never the batch.
  expect(duringMs).toBeLessThan(afterMs * 2 + 4_000);
});

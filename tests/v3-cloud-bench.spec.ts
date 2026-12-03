import { expect, test, type Download, type Page } from '@playwright/test';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import jpeg from 'jpeg-js';

// Opt-in timing of V3 Share saves on this device against the processing service, from the real UI. Skipped unless
//   INFLIGHT_CLOUD_BENCH=<service address, e.g. http://127.0.0.1:8787>   (started with INFLIGHT_PROCESSING_ORIGINS set
//                                                                          to this app's origin)
//   INFLIGHT_BENCH_RAW=<a RAW file>     (the CC0 Z 8 NEF from scripts/fetch-raw-samples.mjs, or
//                                        scripts/processing/make-test-dng.mjs for a synthetic 24 MP DNG)
// Optional: INFLIGHT_BENCH_COUNTS=1,8   INFLIGHT_BENCH_FORMAT=jpeg|tiff16
// For each count it imports that many copies, edits them (Edit N picks), opens Share and times one save on this
// device, then one through the service (Send to Save done), and compares the files. Writes bench.json next to the
// test's output. Nothing here runs in CI.

const SERVICE = process.env.INFLIGHT_CLOUD_BENCH ?? '';
const RAW = process.env.INFLIGHT_BENCH_RAW ?? '';
const COUNTS = (process.env.INFLIGHT_BENCH_COUNTS ?? '1,8').split(',').map(Number).filter((n) => n > 0);
const FORMAT = process.env.INFLIGHT_BENCH_FORMAT === 'tiff16' ? 'tiff16' : 'jpeg';
/** Wait this long in Share before saving, so Share's own preview work has finished (default 0: save at once). */
const SETTLE_MS = Number(process.env.INFLIGHT_BENCH_SETTLE_MS ?? 0) || 0;

async function prepare(page: Page, n: number, cloud: boolean, folder: string) {
  await page.addInitScript(({ address, on }) => {
    if (!sessionStorage.getItem('bench-set')) {
      localStorage.setItem('inflight.processing.v1', JSON.stringify({ cloudEnabled: on, endpoint: address }));
      sessionStorage.setItem('bench-set', '1');
    }
  }, { address: SERVICE, on: cloud });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  // Copies by name (hard links: the original is only read), passed as paths: large RAWs cannot go as buffers.
  const ext = RAW.replace(/^.*\./, '');
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const paths = Array.from({ length: n }, (_, i) => { const path = join(folder, `BENCH_${String(i + 1).padStart(3, '0')}.${ext}`); linkSync(RAW, path); return path; });
  await page.getByTestId('v3-add-input').setInputFiles(paths);
  await expect(page.getByTestId('v3-tile')).toHaveCount(n, { timeout: 300_000 });
  await page.getByRole('button', { name: new RegExp(`^Edit ${n} picks?\\b`) }).click({ timeout: 900_000 });
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expectExportReady(page, n, 1_800_000);
  await openSaveSettings(page);
  await page.getByRole('radio', { name: FORMAT === 'tiff16' ? /TIFF/ : /JPEG/ }).first().click();
  await closeSaveSettings(page);
  if (SETTLE_MS) await page.waitForTimeout(SETTLE_MS);
}

async function timeSave(page: Page, n: number, cloud: boolean): Promise<{ ms: number; downloads: Download[] }> {
  const downloads: Download[] = [];
  page.on('download', (d) => downloads.push(d));
  await page.getByTestId('v3-share-save').click();
  let started = Date.now();
  if (cloud) {
    await expect(page.getByTestId('v3-cloud-confirm')).toBeVisible({ timeout: 60_000 });
    started = Date.now();
    await page.getByTestId('v3-cloud-send').click();
  }
  await expect.poll(() => downloads.length, { timeout: 3_600_000, intervals: [250] }).toBe(n);
  // The last file is complete when its download has finished.
  await Promise.all(downloads.map((d) => d.path()));
  return { ms: Date.now() - started, downloads };
}

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

test('V3 Share save: this device against the processing service, 1 and 8 files', async ({ browser }, testInfo) => {
  test.skip(!SERVICE || !RAW, 'set INFLIGHT_CLOUD_BENCH and INFLIGHT_BENCH_RAW to run the benchmark');
  test.skip(testInfo.project.name === 'phone', 'desktop only');
  test.setTimeout(4 * 3_600_000);
  const rows: Record<string, unknown>[] = [];
  for (const n of COUNTS) {
    const result: Record<string, unknown> = { files: n, format: FORMAT, settleMs: SETTLE_MS };
    const hashes: Record<string, Record<string, string>> = {};
    const paths: Record<string, Record<string, string>> = { device: {}, cloud: {} };
    for (const cloud of [false, true]) {
      const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await prepare(page, n, cloud, testInfo.outputPath(`in-${n}-${cloud ? 'cloud' : 'device'}`));
      const { ms, downloads } = await timeSave(page, n, cloud);
      const place = cloud ? 'cloud' : 'device';
      result[`${place}Ms`] = ms;
      hashes[place] = {};
      for (const d of downloads) {
        const path = testInfo.outputPath(`${n}-${place}-${d.suggestedFilename()}`);
        await d.saveAs(path);
        hashes[place][d.suggestedFilename()] = sha(path);
        paths[place][d.suggestedFilename()] = path;
      }
      if (cloud) {
        await expect(page.getByTestId('v3-jobs-bar')).toContainText('in the cloud', { timeout: 60_000 }).catch(() => undefined);
        result.receipt = (await page.getByTestId('v3-jobs-bar').innerText().catch(() => '')).replace(/\s+/g, ' ');
      }
      await context.close();
    }
    result.speedup = Number(((result.deviceMs as number) / (result.cloudMs as number)).toFixed(2));
    result.identicalFiles = Object.keys(hashes.device).filter((name) => hashes.device[name] === hashes.cloud[name]).length;
    // JPEGs come from two encoders (the browser's canvas here, jpeg-js on the service): compare their pixels.
    if (FORMAT === 'jpeg') {
      let worst = 0, sum = 0, count = 0;
      for (const name of Object.keys(paths.device)) {
        if (!paths.cloud[name]) continue;
        const a = jpeg.decode(readFileSync(paths.device[name]), { useTArray: true, maxMemoryUsageInMB: 4096, maxResolutionInMP: 200 });
        const b = jpeg.decode(readFileSync(paths.cloud[name]), { useTArray: true, maxMemoryUsageInMB: 4096, maxResolutionInMP: 200 });
        if (a.width !== b.width || a.height !== b.height) { worst = 255; continue; }
        for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c += 1) { const d = Math.abs(a.data[i + c] - b.data[i + c]); sum += d; if (d > worst) worst = d; count += 1; }
      }
      result.pixelMeanAbsDiff = Number((sum / Math.max(1, count)).toFixed(3));
      result.pixelMaxDiff = worst;
    }
    rows.push(result);
    console.log(JSON.stringify(result));
  }
  writeFileSync(testInfo.outputPath('bench.json'), JSON.stringify(rows, null, 2));
});

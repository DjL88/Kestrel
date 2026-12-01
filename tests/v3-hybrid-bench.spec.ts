import { expect, test, type BrowserContext, type Download, type Page } from '@playwright/test';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

// Opt-in proof and timing of the hybrid pipeline with a real RAW, from the real V3 UI. Skipped unless
//   INFLIGHT_HYBRID_RAW=<a RAW file>   (the CC0 Nikon Z 8 NEF: node scripts/fetch-raw-samples.mjs --raw-gate; never committed)
// Optional: INFLIGHT_HYBRID_COUNT=24, INFLIGHT_HYBRID_PORT=8799, INFLIGHT_HYBRID_WORKERS=2.
// It starts the processing service itself (services/processing, on 127.0.0.1 only), then, each in a fresh window:
//   device   cloud processing off: import N copies -> all measured -> Edit N picks -> all ready -> save N JPEGs
//   hybrid   cloud on with Edit previews on; the service is KILLED (SIGKILL) once a third of the saves are back
//   offline  cloud on, no network as the app sees it (platform offline, service unreachable): nothing may reach it
// and writes hybrid-bench.json with the phase timings and each run's receipt. Nothing here runs in CI.

const RAW = process.env.INFLIGHT_HYBRID_RAW ?? '';
const N = Math.max(1, Number(process.env.INFLIGHT_HYBRID_COUNT ?? 24));
const PORT = Number(process.env.INFLIGHT_HYBRID_PORT ?? 8799);
const ENDPOINT = `http://127.0.0.1:${PORT}`;
const APP = 'http://127.0.0.1:4173';

function startService(): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'services/processing/src/main.ts'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', INFLIGHT_PROCESSING_ORIGINS: APP, INFLIGHT_PROCESSING_WORKERS: process.env.INFLIGHT_HYBRID_WORKERS ?? '2', INFLIGHT_PROCESSING_MAX_MB: '200' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    child.stdout!.on('data', (chunk: Buffer) => { if (chunk.toString().includes('listening')) resolve(child); });
    child.on('exit', (code) => reject(new Error(`service exited ${code}`)));
  });
}

async function run(context: BrowserContext, mode: 'device' | 'hybrid' | 'offline', service: ChildProcess | null, copies: string[]) {
  const page: Page = await context.newPage();
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().startsWith(ENDPOINT)) sent.push(`${r.method()} ${new URL(r.url()).pathname.replace(/\/v1\/blobs\/.*/, '/v1/blobs/…')}`); });
  const downloads: Download[] = [];
  page.on('download', (d) => downloads.push(d));
  await page.addInitScript(({ address, cloud }) => {
    if (sessionStorage.getItem('bench-set')) return;
    localStorage.setItem('inflight.processing.v1', JSON.stringify({ cloudEnabled: cloud, endpoint: address }));
    localStorage.setItem('inflight.processing.stages.v1', JSON.stringify({ version: 1, on: cloud ? { 'develop-half': Date.now() } : {} }));
    sessionStorage.setItem('bench-set', '1');
  }, { address: ENDPOINT, cloud: mode !== 'device' });
  if (mode === 'offline') {
    // No network as the app sees it: the platform says offline and the service cannot be reached. (Playwright's own
    // offline switch would also cut the page off from its workers on 127.0.0.1, which an installed app never is.)
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }));
    await page.route(`${ENDPOINT}/**`, (route) => route.abort('internetdisconnected'));
  }
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 60_000 });
  const t0 = Date.now();
  await page.getByTestId('v3-add-input').setInputFiles(copies);
  if (mode === 'hybrid') {
    // Edit previews ask for the batch first; the benchmark confirms it as a person would.
    const send = page.getByTestId('v3-stage-consent-send');
    await send.waitFor({ timeout: 300_000 }).then(() => send.click()).catch(() => undefined);
  }
  await expect(page.getByTestId('v3-tile')).toHaveCount(N, { timeout: 600_000 });
  // Every photo read and measured first, so the number of picks is final.
  await expect(page.getByTestId('v3-jobs-bar')).toContainText('Import done', { timeout: 1_200_000 });
  // Choose offers its picks ("Edit N picks" / "Edit my best N"); identical copies may be grouped, so take what it offers.
  const edit = page.getByRole('button', { name: /^Edit (\d+ picks?|my best \d+)\b/ }).first();
  const deadline = Date.now() + 1_200_000;
  while (!(await edit.isVisible().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`No Edit button. Buttons: ${(await page.getByRole('button').allInnerTexts()).join(' | ').slice(0, 800)}`);
    console.log(`[${mode}] waiting: ${(await page.getByRole('button').allInnerTexts()).filter((t) => /Edit|pick|best|Choose/i.test(t)).join(' | ').slice(0, 300)}`);
    await page.waitForTimeout(30_000);
  }
  const picks = Number(/(\d+)/.exec(await edit.innerText())?.[1] ?? N);
  const tMeasured = Date.now();
  await edit.click();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Share/ }).click();
  const ready = page.getByRole('radio', { name: `All ${picks} ready` });
  while (!(await ready.isVisible().catch(() => false))) {
    console.log(`[${mode}] editing: ${(await page.getByTestId('v3-jobs-bar').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)}`);
    await page.waitForTimeout(60_000);
  }
  const tEdited = Date.now();
  await page.getByRole('radio', { name: /JPEG/ }).first().click();
  await page.getByTestId('v3-share-save').click();
  if (mode === 'hybrid') {
    await expect(page.getByTestId('v3-cloud-confirm')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('v3-cloud-send').click();
  }
  const tSave = Date.now();
  let killedAt: number | null = null;
  if (mode === 'hybrid' && service) {
    const third = Math.max(1, Math.floor(picks / 3));
    void expect.poll(() => downloads.length, { timeout: 3_600_000, intervals: [200] }).toBeGreaterThanOrEqual(third).then(() => { killedAt = downloads.length; service.kill('SIGKILL'); });
  }
  await expect.poll(() => downloads.length, { timeout: 3_600_000, intervals: [250] }).toBe(picks);
  await Promise.all(downloads.map((d) => d.path()));
  const tDone = Date.now();
  await page.getByTestId('v3-jobs-toggle').click();
  const places = await page.getByTestId('v3-hybrid-places').innerText().catch(() => '');
  const bar = await page.getByTestId('v3-jobs-bar').innerText().catch(() => '');
  await page.close();
  return {
    mode, files: N, picks, importMeasureMs: tMeasured - t0, editMs: tEdited - tMeasured, saveMs: tDone - tSave, totalMs: tDone - t0,
    killedAfterDownloads: killedAt, requestsToService: sent.length,
    developHalfRequests: sent.filter((s) => s === 'POST /v1/stages/develop-half').length, places, bar,
  };
}

test('hybrid pipeline with a real RAW: device, hybrid with the service killed mid-save, and offline', async ({ browser }, testInfo) => {
  test.skip(!RAW, 'set INFLIGHT_HYBRID_RAW to run');
  test.skip(testInfo.project.name === 'phone', 'desktop only');
  test.setTimeout(6 * 3_600_000);
  // Copies on disk (the browser reads them as files; nothing is committed), one name each.
  const dir = testInfo.outputPath('raws');
  mkdirSync(dir, { recursive: true });
  const ext = RAW.replace(/^.*\./, '');
  const copies = Array.from({ length: N }, (_, i) => join(dir, `HYB_${String(i + 1).padStart(3, '0')}.${ext}`));
  for (const copy of copies) if (!existsSync(copy)) copyFileSync(RAW, copy);
  const rows = [];
  for (const mode of ['device', 'hybrid', 'offline'] as const) {
    const service = mode === 'device' ? null : await startService();
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } });
    try {
      const row = await run(context, mode, service, copies);
      rows.push(row);
      console.log(JSON.stringify(row));
      expect(row.files).toBe(N);
      if (mode === 'offline') expect(row.requestsToService).toBe(0);
      if (mode === 'hybrid') expect(row.places).toMatch(/Saves: \d+ in the cloud, \d+ on this device/);
    } finally {
      await context.close();
      service?.kill('SIGKILL');
    }
  }
  writeFileSync(testInfo.outputPath('hybrid-bench.json'), JSON.stringify(rows, null, 2));
});

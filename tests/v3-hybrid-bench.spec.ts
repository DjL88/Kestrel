import { expect, test, type BrowserContext, type Download, type Page } from '@playwright/test';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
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

type Mode = 'device' | 'hybrid' | 'killed' | 'offline';

const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const words = async (page: Page, id: string) => (await page.getByTestId(id).innerText({ timeout: 5_000 }).catch(() => `(no ${id} at ${page.url()})`)).replace(/\s+/g, ' ').trim();

async function run(context: BrowserContext, mode: Mode, service: ChildProcess | null, copies: string[], outDir: string) {
  const page: Page = await context.newPage();
  const cloud = mode !== 'device';
  const sent: string[] = [];
  page.on('request', (r) => { if (r.url().startsWith(ENDPOINT)) sent.push(`${r.method()} ${new URL(r.url()).pathname.replace(/\/v1\/blobs\/.*/, '/v1/blobs/…')}`); });
  const downloads: Download[] = [];
  page.on('download', (d) => downloads.push(d));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) console.log(`[${mode}] navigated to ${f.url().slice(0, 120)}`); });
  page.on('crash', () => console.log(`[${mode}] PAGE CRASHED`));
  page.on('dialog', (d) => console.log(`[${mode}] dialog ${d.type()}: ${d.message().slice(0, 200)}`));
  const consoleLines: string[] = [];
  page.on('console', (m) => { consoleLines.push(`${m.type()}: ${m.text().slice(0, 300)}`); if (consoleLines.length > 200) consoleLines.shift(); });
  await page.addInitScript(({ address, on }) => {
    if (sessionStorage.getItem('bench-set')) return;
    localStorage.setItem('inflight.processing.v1', JSON.stringify({ cloudEnabled: on, endpoint: address }));
    localStorage.setItem('inflight.processing.stages.v1', JSON.stringify({ version: 1, on: on ? { 'develop-half': Date.now() } : {} }));
    sessionStorage.setItem('bench-set', '1');
  }, { address: ENDPOINT, on: cloud });
  if (mode === 'offline') {
    // No network as the app sees it: the platform says offline and the service cannot be reached. (Playwright's own
    // offline switch would also cut the page off from its workers on 127.0.0.1, which an installed app never is.)
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }));
    await page.route(`${ENDPOINT}/**`, (route) => route.abort('internetdisconnected'));
  }
  // ?v3speed=1 exposes the engine (for the stall dump below); ?debug=pixels shows the pixel/queue readout.
  await page.goto('/v3.html?v3speed=1&debug=pixels');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 60_000 });
  const t0 = Date.now();
  await page.getByTestId('v3-add-input').setInputFiles(copies);
  await expect(page.getByTestId('v3-tile')).toHaveCount(N, { timeout: 600_000 });
  // Every photo read and measured first, so the number of picks is final.
  await expect(page.getByTestId('v3-jobs-bar')).toContainText('Import done', { timeout: 1_200_000 });
  const edit = page.getByRole('button', { name: /^Edit (\d+ picks?|my best \d+)\b/ }).first();
  await edit.waitFor({ timeout: 600_000 });
  const picks = Number(/(\d+)/.exec(await edit.innerText())?.[1] ?? N);
  const tMeasured = Date.now();
  await edit.click();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  const ready = page.getByTestId('v3-share-save-settings');
  const consent = page.getByTestId('v3-stage-consent-send');
  let consented = false;
  while ((await ready.getAttribute('data-ready-count').catch(() => null)) !== String(picks)) {
    // Edit previews ask for the batch once Edit starts; the benchmark confirms it as a person would.
    if (await consent.isVisible().catch(() => false)) { await consent.click(); consented = true; console.log(`[${mode}] edit previews batch confirmed`); }
    console.log(`[${mode}] editing ${Math.round((Date.now() - tMeasured) / 1000)} s: ${(await words(page, 'v3-jobs-bar')).slice(0, 160)}`);
    await page.waitForTimeout(15_000);
  }
  const tEdited = Date.now();
  await openSaveSettings(page);
  await page.getByRole('radio', { name: /JPEG/ }).first().click();
  await closeSaveSettings(page);
  await page.getByTestId('v3-share-save').click();
  let saveConfirmed = false;
  if (cloud && mode !== 'offline') {
    const sheet = page.getByTestId('v3-cloud-send');
    if (await sheet.waitFor({ timeout: 30_000 }).then(() => true, () => false)) { await sheet.click(); saveConfirmed = true; }
  }
  const tSave = Date.now();
  let killedAt: number | null = null;
  const third = Math.max(1, Math.floor(picks / 3));
  let last = -1;
  let lastPrint = 0;
  let lastChange = Date.now();
  let dumped = false;
  for (;;) {
    if (mode === 'killed' && service && killedAt === null && downloads.length >= third) { killedAt = downloads.length; service.kill('SIGKILL'); console.log(`[${mode}] service SIGKILLed after ${killedAt} files`); }
    if (downloads.length >= picks) break;
    if (Date.now() - tSave > 3_600_000) throw new Error(`[${mode}] save stuck at ${downloads.length}/${picks}: ${await words(page, 'v3-jobs-bar')}`);
    const changed = downloads.length !== last;
    if (changed) { last = downloads.length; lastChange = Date.now(); }
    if (changed || Date.now() - lastPrint >= 60_000) {
      lastPrint = Date.now();
      console.log(`[${mode}] save ${Math.round((Date.now() - tSave) / 1000)} s: ${downloads.length}/${picks} | ${(await words(page, 'v3-jobs-bar')).slice(0, 160)} | requests ${sent.length}`);
    }
    if (!dumped && Date.now() - lastChange > 150_000) {
      dumped = true;
      const state = await Promise.race([page.evaluate(() => {
        const v3 = (globalThis as unknown as { __inflightV3?: { engine: { snapshot(): unknown } } }).__inflightV3;
        const snap = v3?.engine.snapshot() as { jobs?: unknown[]; photos?: { id: string; name: string; stage: string; picked?: boolean; edit: { status: string } }[] } | undefined;
        const pixel = [...document.querySelectorAll('[class*="pixel"], [data-testid*="pixel"]')].map((n) => (n as HTMLElement).innerText).join(' | ').replace(/\s+/g, ' ');
        return {
          jobs: snap?.jobs ?? null,
          photos: (snap?.photos ?? []).map((p) => `${p.name}:${p.stage}/${p.edit.status}${p.picked ? '/pick' : ''}`),
          pixel: pixel.slice(0, 600),
          memory: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null,
          marks: performance.getEntriesByType('mark').slice(-25).map((m) => `${m.name}@${Math.round(m.startTime)}`),
        };
      }), new Promise((resolve) => setTimeout(() => resolve({ error: 'page.evaluate did not answer in 10 s' }), 10_000))]).catch((e) => ({ error: String(e) }));
      console.log(`[${mode}] STALL DUMP url=${page.url()} ${JSON.stringify(state).slice(0, 6000)}`);
      await page.screenshot({ path: join(outDir, `${mode}-stall.png`), timeout: 10_000 }).catch((e) => console.log(`[${mode}] screenshot failed: ${String(e).slice(0, 200)}`));
      console.log(`[${mode}] CONSOLE ${JSON.stringify(consoleLines.slice(-60)).slice(0, 8000)}`);
    }
    await page.waitForTimeout(1_000);
  }
  const hashes: Record<string, string> = {};
  for (const d of downloads) {
    const path = join(outDir, `${mode}-${d.suggestedFilename()}`);
    await d.saveAs(path);
    hashes[d.suggestedFilename()] = sha(path);
  }
  const tDone = Date.now();
  await page.getByTestId('v3-jobs-toggle').click();
  const places = await words(page, 'v3-hybrid-places');
  const list = page.getByTestId('v3-jobs-list');
  await list.getByTestId('v3-jobs-done').locator(':scope > summary').click().catch(() => undefined);
  const receipt = (await list.getByTestId('v3-receipt').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  await page.close();
  return {
    mode, files: N, picks, editMs: tEdited - tMeasured, saveMs: tDone - tSave, totalMs: tDone - t0, consented, saveConfirmed,
    killedAfterDownloads: killedAt, requestsToService: sent.length,
    developHalfRequests: sent.filter((r) => r === 'POST /v1/stages/develop-half').length,
    exportRequests: sent.filter((r) => r === 'POST /v1/process' || r === 'POST /v1/jobs').length,
    places, receipt, errors, hashes,
  };
}

test('hybrid pipeline with a real RAW: device, hybrid, hybrid with the service killed mid-save, offline', async ({ browser }, testInfo) => {
  test.skip(!RAW, 'set INFLIGHT_HYBRID_RAW to run');
  test.skip(testInfo.project.name === 'phone', 'desktop only');
  test.setTimeout(8 * 3_600_000);
  // Copies on disk (the browser reads them as files; nothing is committed), one name each.
  const dir = testInfo.outputPath('raws');
  mkdirSync(dir, { recursive: true });
  const ext = RAW.replace(/^.*\./, '');
  const copies = Array.from({ length: N }, (_, i) => join(dir, `HYB_${String(i + 1).padStart(3, '0')}.${ext}`));
  for (const copy of copies) if (!existsSync(copy)) copyFileSync(RAW, copy);
  const outDir = testInfo.outputPath('out');
  mkdirSync(outDir, { recursive: true });
  const modes = (process.env.INFLIGHT_HYBRID_MODES ?? 'device,hybrid,killed,offline').split(',') as Mode[];
  const rows: Awaited<ReturnType<typeof run>>[] = [];
  for (const mode of modes) {
    const service = mode === 'device' ? null : await startService();
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } });
    try {
      const row = await run(context, mode, service, copies, outDir);
      const device = rows.find((r) => r.mode === 'device');
      const sameAsDevice = device ? Object.keys(row.hashes).filter((name) => device.hashes[name] === row.hashes[name]).length : null;
      const summary = { ...row, hashes: undefined, sameAsDevice };
      rows.push(row);
      console.log(`ROW ${JSON.stringify(summary)}`);
      writeFileSync(testInfo.outputPath('hybrid-bench.json'), JSON.stringify(rows.map((r) => ({ ...r, hashes: undefined })), null, 2));
      expect(row.errors).toEqual([]);
      if (mode === 'offline') expect(row.requestsToService).toBe(0);
    } finally {
      await context.close();
      service?.kill('SIGKILL');
    }
  }
});

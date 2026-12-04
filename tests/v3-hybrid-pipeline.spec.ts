import { expect, test, type Download, type Page } from '@playwright/test';
import { expectExportReady } from './v3-share-helpers';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createProcessingServer, inProcessProcessor, type Processor } from '../services/processing/src/server';
import { WasmDeveloper } from '../services/processing/src/develop';

// The hybrid pipeline end to end against the processing service on THIS computer (127.0.0.1, nothing else): the
// service is killed in the middle of a cloud save and every photo still comes out, made here, with an honest receipt;
// edit previews of picks go to the service when that stage is switched on; and with the network off from the start
// nothing is tried and everything runs here. Synthetic files only (tests/fixtures/synthetic-z8.dng).

const APP = 'http://127.0.0.1:4173';
const DNG = readFileSync('tests/fixtures/synthetic-z8.dng');
const wasm = new WebAssembly.Module(readFileSync('src/assets/wasm/kestrel_raw.wasm'));

interface Service { server: Server; endpoint: string; seen: { jobs: number; halves: number }; kill: () => void }

async function startService(options: { killAtJob?: number } = {}): Promise<Service> {
  const real = inProcessProcessor(new WasmDeveloper(wasm));
  const seen = { jobs: 0, halves: 0 };
  let server: Server;
  const kill = () => { server.closeAllConnections(); server.close(); };
  const processor: Processor = {
    concurrency: 1, developer: 'wasm', msPerMegapixel: 200,
    run: (header, original) => {
      seen.jobs += 1;
      // The service dies while it holds this photo: the connection drops mid-request.
      if (options.killAtJob && seen.jobs === options.killAtJob) { kill(); return new Promise(() => undefined); }
      return real.run(header, original);
    },
    developHalf: (original) => { seen.halves += 1; return real.developHalf!(original); },
  };
  server = createProcessingServer({ processor, maxInputBytes: 5_000_000, allowedOrigins: [APP] });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, kill };
}

const stop = (service: Service | null) => new Promise<void>((resolve) => { if (!service) { resolve(); return; } service.server.closeAllConnections(); service.server.close(() => resolve()); });

async function cloudOn(page: Page, endpoint: string, stages: Record<string, number> = {}) {
  await page.addInitScript(({ address, on }) => {
    if (sessionStorage.getItem('hybrid-set')) return;
    localStorage.setItem('inflight.processing.v1', JSON.stringify({ cloudEnabled: true, endpoint: address }));
    localStorage.setItem('inflight.processing.stages.v1', JSON.stringify({ version: 1, on }));
    sessionStorage.setItem('hybrid-set', '1');
  }, { address: endpoint, on: stages });
}

async function importAndEdit(page: Page, n: number, beforeAdd?: () => Promise<void>) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await beforeAdd?.();
  await page.getByTestId('v3-add-input').setInputFiles(Array.from({ length: n }, (_, i) => ({ name: `HYB_${String(i + 1).padStart(3, '0')}.dng`, mimeType: 'image/x-adobe-dng', buffer: DNG })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(n, { timeout: 120_000 });
  await page.getByRole('button', { name: new RegExp(`^Edit ${n} picks?\\b`) }).click({ timeout: 180_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
}

async function toShare(page: Page, n: number) {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expectExportReady(page, n, 240_000);
}

async function openJobs(page: Page) {
  await page.getByTestId('v3-jobs-toggle').click();
  return page.getByTestId('v3-jobs-list');
}

test.describe('hybrid pipeline', () => {
  test.skip(({ browserName }) => browserName !== 'chromium');
  let service: Service | null = null;
  test.afterEach(async () => { await stop(service); service = null; });

  test('the service dies mid-save: every photo still comes out, made here, and the receipt says so', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'one browser run is enough; the same code runs on a phone');
    test.setTimeout(480_000);
    service = await startService({ killAtJob: 3 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const downloads: Download[] = [];
    page.on('download', (download) => downloads.push(download));
    await cloudOn(page, service.endpoint);
    await importAndEdit(page, 6);
    await toShare(page, 6);
    await page.getByTestId('v3-share-save').click();
    await expect(page.getByTestId('v3-cloud-confirm')).toBeVisible({ timeout: 30_000 });
    const started = Date.now();
    await page.getByTestId('v3-cloud-send').click();
    await expect.poll(() => downloads.length, { timeout: 300_000 }).toBe(6);
    const ms = Date.now() - started;
    expect(new Set(downloads.map((d) => d.suggestedFilename())).size).toBe(6);
    // Two went to the service and came back; the third died there; it and the rest were made here.
    expect(service.seen.jobs).toBe(3);
    // The bar shows where the files were saved first (main); the cloud line is in the save's receipt.
    await expect(page.getByTestId('v3-jobs-bar')).toContainText('6 files from 6 photos', { timeout: 30_000 });
    const jobs = await openJobs(page);
    await expect(jobs.getByTestId('v3-hybrid-places')).toContainText('Saves: 2 in the cloud, 4 on this device — connection lost');
    await jobs.getByTestId('v3-jobs-done').locator(':scope > summary').click();
    await expect(jobs.getByTestId('v3-receipt').first()).toContainText('2 in the cloud, 4 on this device — connection lost');
    await expect(jobs.getByTestId('v3-cloud-offline')).toContainText('Offline: working on this device');
    testInfo.annotations.push({ type: 'timing', description: `6 synthetic DNG saves, service killed at the 3rd: ${ms} ms` });
    expect(errors).toEqual([]);
  });

  test('edit previews: switched on is only eligible; nothing is sent until the batch is confirmed, naming photos and address', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'covered on desktop');
    test.setTimeout(360_000);
    service = await startService();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const halves: number[] = [];
    page.on('response', (response) => { if (response.url().endsWith('/v1/stages/develop-half')) halves.push(response.status()); });
    let sentBeforeConfirm = -1;
    await cloudOn(page, service.endpoint, { 'develop-half': Date.now() });
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('v3-add-input').setInputFiles(Array.from({ length: 12 }, (_, i) => ({ name: `HYB_${String(i + 1).padStart(3, '0')}.dng`, mimeType: 'image/x-adobe-dng', buffer: DNG })));
    await expect(page.getByTestId('v3-tile')).toHaveCount(12, { timeout: 120_000 });
    // Identical copies are one burst with one pick; pick all 12 as a person would (select all, P), so several picks are
    // developed in the background rather than only the photo on screen (which never waits for a confirmation).
    await page.getByTestId('v3-tile').first().click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('p');
    await expect(page.getByRole('button', { name: /^Edit 12 picks\b/ })).toBeVisible({ timeout: 60_000 });
    // Edit previews start with "Edit N picks"; the batch is asked for then, and nothing is sent before Send.
    await page.getByRole('button', { name: /^Edit (\d+ picks?|my best \d+)\b/ }).click({ timeout: 180_000 });
    const card = page.getByTestId('v3-stage-consent-develop-half');
    await expect(card).toBeVisible({ timeout: 120_000 });
    await expect(card.getByTestId('v3-stage-consent-text')).toContainText(/^Send \d+ original RAW files? \(.+\) to the InFlight processing service at 127\.0\.0\.1:\d+ to make their edit previews\?/);
    await expect(card).toContainText('it keeps no copies. InFlight cannot check that for itself.');
    sentBeforeConfirm = halves.length;
    expect(sentBeforeConfirm, 'nothing sent before the person confirms').toBe(0);
    expect(service.seen.halves).toBe(0);
    await card.getByTestId('v3-stage-consent-send').click();
    await expect(card).toBeHidden();
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
    await expectExportReady(page, /^[1-9]\d*$/, 240_000);
    // Photos already developed here before Send stay done; any still waiting went to the service, every answer a 200.
    expect(halves.every((status) => status === 200)).toBe(true);
    const jobs = await openJobs(page);
    await expect(jobs.getByTestId('v3-hybrid-places')).toContainText(/Edit previews: \d+ in the cloud, \d+ on this device/);
    testInfo.annotations.push({ type: 'develop-half', description: `${halves.length} of 12 edit previews made on the service after Send` });
    expect(errors).toEqual([]);
  });

  test('standing "always": the card offers it, Settings lists it with its address, and Revoke asks again', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'covered on desktop');
    test.setTimeout(360_000);
    service = await startService();
    const host = new URL(service.endpoint).host;
    await cloudOn(page, service.endpoint, { 'develop-half': Date.now() });
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('v3-add-input').setInputFiles(Array.from({ length: 6 }, (_, i) => ({ name: `ALW_${i + 1}.dng`, mimeType: 'image/x-adobe-dng', buffer: DNG })));
    await expect(page.getByTestId('v3-tile')).toHaveCount(6, { timeout: 120_000 });
    await page.getByTestId('v3-tile').first().click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('p');
    await page.getByRole('button', { name: /^Edit 6 picks\b/ }).click({ timeout: 180_000 });
    const card = page.getByTestId('v3-stage-consent-develop-half');
    await expect(card).toBeVisible({ timeout: 120_000 });
    await expect(card.getByTestId('v3-stage-consent-send')).toHaveText('Send this batch');
    await expect(card.getByTestId('v3-stage-consent-always')).toHaveText(`Always for Edit previews at ${host}`);
    await card.getByTestId('v3-stage-consent-always').click();
    await expect(card).toBeHidden();
    // Settings shows it in plain words, with a Revoke.
    await openV3Settings(page);
    await openV3SettingsTab(page, 'files');
    const list = page.getByTestId('v3-cloud-always-list');
    await expect(list).toContainText(`Edit previews at ${host}, since`);
    // Kept on this device with its words.
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('inflight.processing.standing.v1') ?? '[]'));
    expect(stored).toHaveLength(1);
    expect(stored[0].stage).toBe('develop-half');
    expect(stored[0].text).toContain('until you revoke it in Settings › Cloud processing');
    await list.getByTestId('v3-cloud-revoke-develop-half').click();
    await expect(list).toContainText('Nothing: each batch asks first.');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('inflight.processing.standing.v1') ?? '[]'))).toEqual([]);
  });

  test('Settings: every extra stage is off by default and needs cloud processing on', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'covered on desktop');
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
    await openV3Settings(page);
    await openV3SettingsTab(page, 'files');
    const stages = page.getByTestId('v3-cloud-stages');
    await expect(page.getByTestId('v3-cloud-stage-develop-half')).toBeDisabled();
    await expect(page.getByTestId('v3-cloud-stage-develop-half')).not.toBeChecked();
    await expect(page.getByTestId('v3-cloud-stage-analyse')).not.toBeChecked();
    await expect(stages).toContainText('Import and culling always run on this device');
  });

  test('network off from the start: nothing is tried, every save is made here, and Jobs says why', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'covered on desktop');
    test.setTimeout(360_000);
    service = await startService();
    const endpoint = service.endpoint;
    const contacted: string[] = [];
    page.on('request', (request) => { if (request.url().startsWith(endpoint)) contacted.push(request.url()); });
    const downloads: Download[] = [];
    page.on('download', (download) => downloads.push(download));
    await cloudOn(page, endpoint, { 'develop-half': Date.now() });
    // No network, as the app sees it: the platform says offline and the service's address cannot be reached. (Playwright's
    // own offline switch would also cut the app off from its own workers on 127.0.0.1, which an installed app never is.)
    await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'onLine', { get: () => false, configurable: true }));
    await page.route(`${endpoint}/**`, (route) => route.abort('internetdisconnected'));
    await importAndEdit(page, 3);
    await toShare(page, 3);
    await page.getByTestId('v3-share-save').click();
    await expect.poll(() => downloads.length, { timeout: 240_000 }).toBe(3);
    await expect(page.getByTestId('v3-cloud-confirm')).toBeHidden();
    expect(contacted, 'not one request to the service').toEqual([]);
    expect(service.seen.jobs + service.seen.halves).toBe(0);
    const jobs = await openJobs(page);
    await expect(jobs.getByTestId('v3-hybrid-places')).toContainText('Saves: 0 in the cloud, 3 on this device — connection lost');
    await expect(jobs.getByTestId('v3-hybrid-places')).toContainText(/Edit previews: 0 in the cloud, [1-3] on this device — connection lost/);
    await expect(jobs.getByTestId('v3-cloud-offline')).toBeVisible();
  });
});

import { expect, test, type Download, type Page } from '@playwright/test';
import { expectExportReady } from './v3-share-helpers';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createProcessingServer, inProcessProcessor, type Processor } from '../services/processing/src/server';
import { WasmDeveloper } from '../services/processing/src/develop';

// Opt-in cloud processing for V3 Share saves, end to end against the processing service on THIS computer (127.0.0.1,
// no other network): Settings off by default; switched on with an address and token; a save asks first, with the
// consent words and the estimate; RAW photos go to the service (here in two steps through signed addresses, as a
// 25-60 MB RAW would on Cloud Run) while the JPEG stays here; a photo the service fails is made on this device instead;
// the Jobs receipt says where they ran, and the device-made and cloud-made files are identical. Synthetic files only (tests/fixtures/synthetic-z8.dng, a drawn JPEG).

const APP = 'http://127.0.0.1:4173';
const TOKEN = 'e2e-token-not-a-secret';
const DNG = readFileSync('tests/fixtures/synthetic-z8.dng');

let server: Server;
let endpoint = '';
const seen = { jobs: 0, failNext: 0 };

test.beforeAll(async () => {
  const wasm = new WebAssembly.Module(readFileSync('src/assets/wasm/kestrel_raw.wasm'));
  const real = inProcessProcessor(new WasmDeveloper(wasm));
  const processor: Processor = {
    concurrency: 2, developer: 'wasm', msPerMegapixel: 200,
    run: (header, original) => {
      seen.jobs += 1;
      if (seen.failNext > 0) { seen.failNext -= 1; return Promise.reject(new Error('simulated service fault')); }
      return real.run(header, original);
    },
  };
  // directMaxBytes below the fixture's size: every RAW goes in two steps, as large RAWs do on Cloud Run.
  server = createProcessingServer({ processor, token: TOKEN, maxInputBytes: 5_000_000, directMaxBytes: 4_000, allowedOrigins: [APP] });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

async function drawnJpeg(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 300; canvas.height = 200;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#6f8fb3'; g.fillRect(0, 0, 300, 200);
    g.fillStyle = '#101010'; g.fillRect(180, 70, 60, 50);
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  });
  return Buffer.from(data, 'base64');
}

async function openSettings(page: Page) {
  await openV3Settings(page);
  await expect(page.getByTestId('v3-settings')).toBeVisible();
}

async function toShareWithRaws(page: Page) {
  await page.getByTestId('v3-add-input').setInputFiles([
    { name: 'BIRD_0001.dng', mimeType: 'image/x-adobe-dng', buffer: DNG },
    { name: 'BIRD_0002.dng', mimeType: 'image/x-adobe-dng', buffer: DNG },
    { name: 'drawn.jpg', mimeType: 'image/jpeg', buffer: await drawnJpeg(page) },
  ]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 3 picks\b/ }).click({ timeout: 120_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expectExportReady(page, 3, 180_000);
}

test('cloud processing: off by default, asks per save, sends only RAWs, falls back per file, says where each ran', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'one browser run is enough; the same code runs on a phone');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const sent: string[] = [];
  page.on('request', (request) => { if (request.url().startsWith(endpoint)) sent.push(`${request.method()} ${new URL(request.url()).pathname.replace(/\/v1\/blobs\/.*/, '/v1/blobs/…')}`); });
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  // Off by default, with no address: the switch cannot even be turned on yet.
  await openSettings(page);
  await openV3SettingsTab(page, 'account');
  const section = page.getByTestId('v3-cloud-settings');
  // The address comes first; until there is one, the switch says what it needs.
  const address = page.getByTestId('v3-cloud-address');
  const cloudSwitch = page.getByTestId('v3-cloud-switch');
  expect(await address.evaluate((a, s) => !!(a.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING), await cloudSwitch.elementHandle())).toBe(true);
  await expect(cloudSwitch).not.toBeChecked();
  await expect(cloudSwitch).toBeDisabled();
  await expect(section).toContainText('Enter the service address to switch this on.');
  await address.fill(endpoint);
  await address.blur();
  await expect(section).toContainText('Off: everything runs on this device.');
  await page.getByTestId('v3-cloud-token').fill(TOKEN);
  await page.getByTestId('v3-cloud-check').click();
  await expect(page.getByTestId('v3-cloud-status')).toHaveText('Service ready: 2 photos at once');
  await cloudSwitch.check();
  // Typing a briefly invalid address does not switch cloud off; leaving the field with one does, and says why.
  await address.fill('http://exa');
  await expect(cloudSwitch).toBeChecked();
  await address.blur();
  await expect(cloudSwitch).not.toBeChecked();
  await expect(page.getByTestId('v3-cloud-switched-off')).toHaveText('Cloud processing is off: that address is not one InFlight can use (https, or http on this computer).');
  await address.fill(endpoint);
  await address.blur();
  await expect(page.getByTestId('v3-cloud-switched-off')).toHaveCount(0);
  await cloudSwitch.check();
  await page.keyboard.press('Escape');
  // Only the service's own description and its bare health check (hybrid pipeline connectivity), nothing about anyone.
  expect(sent.filter((s) => !s.startsWith('GET /v1/about') && s !== 'GET /healthz'), 'nothing but the service\'s own description so far').toEqual([]);

  await toShareWithRaws(page);
  // Closing the confirmation without choosing starts nothing, and says so.
  await page.getByTestId('v3-share-save').click();
  await expect(page.getByTestId('v3-cloud-confirm')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-cloud-confirm')).toBeHidden();
  await expect(page.getByText('Nothing was saved, nothing was sent.')).toBeVisible();
  expect(downloads).toHaveLength(0);
  // The first RAW sent fails on the service: it must be made on this device instead.
  seen.failNext = 1;
  await page.getByTestId('v3-share-save').click();
  const confirm = page.getByTestId('v3-cloud-confirm');
  await expect(confirm).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('v3-cloud-consent')).toContainText('Send 2 original RAW files');
  await expect(page.getByTestId('v3-cloud-consent')).toContainText('1 chosen photo cannot go to the cloud and will not be sent.');
  await expect(page.getByTestId('v3-cloud-estimate')).toContainText('(estimates)');
  await expect(confirm).toContainText('drawn.jpg: The cloud service develops RAW files only for now.');
  expect(sent.some((s) => s.startsWith('PUT') || s.startsWith('POST')), 'nothing is sent before Send').toBe(false);
  await page.getByTestId('v3-cloud-send').click();

  await expect.poll(() => downloads.length, { timeout: 180_000 }).toBe(3);
  const names = downloads.map((d) => d.suggestedFilename()).sort();
  expect(names).toEqual(['BIRD_0001-inflight.jpg', 'BIRD_0002-inflight.jpg', 'drawn-inflight.jpg']);
  // Two steps per RAW through signed addresses; the JPEG never left this device.
  expect(sent.filter((s) => s === 'POST /v1/uploads')).toHaveLength(2);
  expect(sent.filter((s) => s === 'PUT /v1/blobs/…')).toHaveLength(2);
  expect(seen.jobs).toBe(2);
  // One behaviour on every platform: BIRD_0001 was made on this device (the service failed it) and BIRD_0002 in the
  // cloud, from the same RAW with the same edit. With one develop and one JPEG encoder (src/core/jpegEncode.ts) they are
  // the same file, byte for byte.
  const bird = async (name: string) => readFileSync(await downloads.find((d) => d.suggestedFilename() === name)!.path());
  const [deviceMade, cloudMade] = await Promise.all([bird('BIRD_0001-inflight.jpg'), bird('BIRD_0002-inflight.jpg')]);
  expect(deviceMade.length).toBeGreaterThan(1000);
  expect(deviceMade.equals(cloudMade), 'the device-made and cloud-made JPEGs are identical').toBe(true);

  // The receipt says where they ran, and names the one made here after the cloud could not.
  await expect(page.getByTestId('v3-jobs-bar')).toContainText('3 files from 3 photos', { timeout: 30_000 });
  await expect(page.getByTestId('v3-jobs-bar')).toContainText('Nothing running.', { timeout: 30_000 });
  await page.getByTestId('v3-jobs-toggle').click();
  const receipts = page.getByTestId('v3-jobs-list');
  await receipts.getByTestId('v3-jobs-done').locator(':scope > summary').click();
  await expect(receipts.getByTestId('v3-receipt').first()).toContainText('1 in the cloud, 2 on this device');
  await receipts.getByText(/^\d+ photos?$/).first().click();
  await expect(receipts).toContainText('Made on this device instead. The cloud service said: The service could not process this photo.');
  expect(errors).toEqual([]);
});

test('cloud processing switched off: a save never contacts the service', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'covered on desktop');
  test.setTimeout(240_000);
  const contacted: string[] = [];
  page.on('request', (request) => { if (request.url().startsWith(endpoint)) contacted.push(request.url()); });
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  // An address is set but the switch is off.
  await page.addInitScript((address) => localStorage.setItem('inflight.processing.v1', JSON.stringify({ cloudEnabled: false, endpoint: address })), endpoint);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await toShareWithRaws(page);
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 180_000 }).toBe(3);
  await expect(page.getByTestId('v3-cloud-confirm')).toBeHidden();
  expect(contacted).toEqual([]);
});

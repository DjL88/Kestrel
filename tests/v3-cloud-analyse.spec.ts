import { expect, test, type Page } from '@playwright/test';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProcessingServer } from '../services/processing/src/server';
import { Analyser, type AnalyseRuntime } from '../services/processing/src/analyse';
import type { ServiceModel } from '../services/processing/src/analyseModels';

// Opt-in cloud ANALYSIS for V3 (the subject models on the small preview), end to end against the processing service on
// THIS computer (127.0.0.1, no other network), with tiny stand-in models (a few bytes, pinned by their own SHA-256) and
// a stand-in runtime, so it runs in CI without weights. Off by default: nothing goes to the service until cloud
// processing is on AND Settings › Cloud processing › Subject models is switched on (the one hybrid router decides each
// photo). Then only small previews go (never the original),
// the answer comes back as results only, the photo says "Analysed in the cloud"; a service that fails is replaced by
// this device. The real models are measured by tests/v3-cloud-analyse-real.spec.ts. Synthetic photos only.

const APP = 'http://127.0.0.1:4173';
const TOKEN = 'e2e-token-not-a-secret';
const VECTORS = JSON.parse(readFileSync('src/assets/siglip2/vectors.json', 'utf8')) as { labels: { id: string; v: number[] }[] };
const aircraft = VECTORS.labels.find((l) => l.id === 'aircraft')!.v;

const dir = mkdtempSync(join(tmpdir(), 'inflight-analyse-e2e-'));
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
function standIn(task: ServiceModel['task'], id: string): ServiceModel {
  const text = `stand-in ${id}`;
  mkdirSync(join(dir, id), { recursive: true });
  writeFileSync(join(dir, id, 'model.onnx'), text);
  return { task, id, version: 'stand-in', memoryMB: 1, files: [{ role: 'model', disk: 'model.onnx', sha256: sha(text), bytes: Buffer.byteLength(text), sources: [] }] };
}

let server: Server;
let endpoint = '';
const state = { fail: false, previews: [] as number[] };

test.beforeAll(async () => {
  const runtime: AnalyseRuntime = {
    async load() {
      return {
        model: {
          async run() {
            if (state.fail) throw new Error('simulated model fault');
            return { pooler_output: { data: Float32Array.from(aircraft), dims: [1, 768] } };
          },
        },
      };
    },
  };
  // Labels only: the other models are not on this service, so those stages stay on this device.
  const analyser = new Analyser({ dir, runtime, catalogue: [standIn('labels', 'siglip2-base-p16-224-int8')], slots: 2 });
  await analyser.about(); // the models present, listed in /v1/about for the app's router
  const real = analyser.analyse.bind(analyser);
  analyser.analyse = async (header, image) => { state.previews.push(image.byteLength); return real(header, image); };
  server = createProcessingServer({ wasm: new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])), token: TOKEN, maxInputBytes: 1_000_000, allowedOrigins: [APP], analyser });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((resolve) => (server ? server.close(() => { rmSync(dir, { recursive: true, force: true }); resolve(); }) : resolve())));

async function drawnJpeg(page: Page, shade: string) {
  const data = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600; canvas.height = 1067;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#7d9fc6'; g.fillRect(0, 0, 1600, 1067);
    g.fillStyle = fill; g.beginPath(); g.ellipse(800, 520, 260, 90, 0, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 4000; i += 1) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.15})`; g.fillRect(Math.random() * 1600, Math.random() * 1067, 3, 3); }
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  }, shade);
  return Buffer.from(data, 'base64');
}

type Found = { name: string; found?: { labels: string[]; analysedIn?: string } };
const snapshot = (page: Page): Promise<Found[]> => page.evaluate(() =>
  (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: Found[] } } } }).__inflightV3.engine.snapshot().photos.map((p) => ({ name: p.name, found: p.found })));

test('cloud analysis: off by default, its own switch, sends small previews only, says where it ran, falls back on failure', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'one browser run is enough; the same code runs on a phone');
  test.setTimeout(240_000);
  const sent: { method: string; path: string; bytes: number }[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(endpoint) && request.method() !== 'OPTIONS') sent.push({ method: request.method(), path: new URL(request.url()).pathname, bytes: request.postDataBuffer()?.byteLength ?? 0 });
  });
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  // 1. Cloud processing on for saves only: Subject models stays off until it is switched on, and nothing is analysed there.
  await openV3Settings(page);
  await openV3SettingsTab(page, 'files');
  await page.getByTestId('v3-cloud-address').fill(endpoint);
  await page.getByTestId('v3-cloud-token').fill(TOKEN);
  await page.getByTestId('v3-cloud-switch').check();
  await expect(page.getByTestId('v3-cloud-stage-analyse')).not.toBeChecked();
  await page.keyboard.press('Escape');
  const first = await drawnJpeg(page, '#202020');
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'plane-1.jpg', mimeType: 'image/jpeg', buffer: first }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.waitForTimeout(3000);
  expect(sent.filter((s) => s.path === '/v1/analyse' && s.method === 'POST'), 'nothing analysed in the cloud before it is switched on').toEqual([]);

  // 2. Subject models switched on: that only makes the stage ELIGIBLE. The next photos raise one request in the Jobs bar
  //    (#2035's rule: a recorded per-batch confirmation before anything is sent); nothing goes until Send.
  await openV3Settings(page);
  await openV3SettingsTab(page, 'files');
  await expect(page.getByTestId('v3-cloud-stages')).toContainText('never the RAW');
  await page.getByTestId('v3-cloud-stage-analyse').check();
  await page.keyboard.press('Escape');

  const second = await drawnJpeg(page, '#303030');
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'plane-2.jpg', mimeType: 'image/jpeg', buffer: second }]);
  const card = page.getByTestId('v3-stage-consent-analyse');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.getByTestId('v3-stage-consent-text')).toContainText(endpoint.replace('http://', ''));
  expect(sent.filter((s) => s.path === '/v1/analyse' && s.method === 'POST'), 'nothing sent before Send').toEqual([]);
  await card.getByTestId('v3-stage-consent-send').click();
  await expect(card).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page)).find((p) => p.name === 'plane-2.jpg')?.found?.analysedIn, { timeout: 120_000 }).toBe('cloud');
  const found = (await snapshot(page)).find((p) => p.name === 'plane-2.jpg')!.found!;
  expect(found.labels[0]).toBe('aircraft');
  // Only the small preview went: far smaller than the original, never more than 1024 px (the service refuses larger).
  const posts = sent.filter((s) => s.path === '/v1/analyse' && s.method === 'POST');
  expect(posts.length).toBeGreaterThan(0);
  expect(sent.filter((s) => s.method === 'POST').every((s) => s.path === '/v1/analyse'), 'only the analyse route was sent anything').toBe(true);
  expect(Math.max(...posts.map((p) => p.bytes))).toBeLessThan(second.byteLength);
  expect(state.previews.length).toBeGreaterThan(0);

  // 3. Keep on this device: that batch is analysed here and nothing of it is sent.
  const keptBefore = sent.filter((s) => s.method === 'POST').length;
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'plane-kept.jpg', mimeType: 'image/jpeg', buffer: await drawnJpeg(page, '#383838') }]);
  await expect(card).toBeVisible({ timeout: 60_000 });
  await card.getByTestId('v3-stage-consent-here').click();
  await expect.poll(async () => (await snapshot(page)).some((p) => p.name === 'plane-kept.jpg'), { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(2000);
  expect(sent.filter((s) => s.method === 'POST').length, 'Keep on this device sends nothing').toBe(keptBefore);
  expect((await snapshot(page)).find((p) => p.name === 'plane-kept.jpg')?.found?.analysedIn).not.toBe('cloud');

  // 4. The service fails (after Send): the photo is analysed on this device instead (no label model here, so the classical answer),
  //    and it says so; nothing claims the cloud.
  state.fail = true;
  const third = await drawnJpeg(page, '#404040');
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'plane-3.jpg', mimeType: 'image/jpeg', buffer: third }]);
  await expect(card).toBeVisible({ timeout: 60_000 });
  await card.getByTestId('v3-stage-consent-send').click();
  await expect.poll(async () => {
    const photo = (await snapshot(page)).find((p) => p.name === 'plane-3.jpg');
    return photo ? (photo.found?.analysedIn ?? 'none') : 'missing';
  }, { timeout: 120_000 }).not.toBe('missing');
  await page.waitForTimeout(2000);
  const fellBack = (await snapshot(page)).find((p) => p.name === 'plane-3.jpg')!;
  expect(fellBack.found?.analysedIn).not.toBe('cloud');
  expect(fellBack.found?.labels ?? []).not.toContain('aircraft');

  // 5. Switched off again: the next photo sends nothing and asks nothing.
  state.fail = false;
  await openV3Settings(page);
  await openV3SettingsTab(page, 'files');
  await page.getByTestId('v3-cloud-stage-analyse').uncheck();
  await page.keyboard.press('Escape');
  const before = sent.length;
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'plane-4.jpg', mimeType: 'image/jpeg', buffer: await drawnJpeg(page, '#505050') }]);
  // Count photos, not tiles: these drawn frames differ only in random specks, so their difference hashes can fall within
  // the burst distance and two of them may stack into one tile (Stack bursts is on by default). That is grouping, not loss.
  await expect.poll(async () => (await snapshot(page)).map((p) => p.name).sort(), { timeout: 60_000 })
    .toEqual(['plane-1.jpg', 'plane-2.jpg', 'plane-3.jpg', 'plane-4.jpg', 'plane-kept.jpg']);
  await expect(card).toHaveCount(0);
  await page.waitForTimeout(3000);
  expect(sent.slice(before).filter((s) => s.method === 'POST')).toEqual([]);
});

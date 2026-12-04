import { execFileSync } from 'node:child_process';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { createProcessingServer } from '../services/processing/src/server';
import { Analyser } from '../services/processing/src/analyse';
import { analyseCatalogue, modelPresent } from '../services/processing/src/analyseModels';

// Cloud ANALYSIS with the REAL models, device against cloud, on CC0 / public-domain wildlife and aircraft photos.
// Opt-in, never part of CI (the weights are not in git); skipped cleanly when they are missing. Run it with
// `npx playwright test -c playwright.v3-cloud-analyse.config.ts` after:
//   - the service's models in INFLIGHT_MODELS_DIR (`INFLIGHT_MODELS_DIR=... node --import tsx services/processing/src/fetchModels.ts`),
//   - the same SigLIP 2 and RF-DETR files in public/models/ for the app's own Settings › Models download (device pass),
//   - the photos in KESTREL_V3_PHOTOS (Commons CC0, fetched at run time, never committed).
// Device pass: the packs installed in Settings, cloud off (the default). Cloud pass: a fresh browser profile, cloud
// processing on and Subject models switched on, the service on THIS computer running onnxruntime-node. Same photos, same order.

const ROOT = process.cwd();
const MODELS_DIR = process.env.INFLIGHT_MODELS_DIR ?? '';
const PHOTOS = process.env.KESTREL_V3_PHOTOS ?? join(ROOT, 'node_modules', '.cache', 'kestrel-v3-subject-photos');
const OUT = join(ROOT, 'test-results', 'v3-cloud-analyse-real.json');
const BATCH = Number(process.env.KESTREL_V3_BATCH ?? 24);
const APP_FILES = ['siglip2-base-p16-224-vision-int8.onnx', 'rfdetr-nano-fp16.onnx'];
const NAMES = ['robin.jpg', 'heron.jpg', 'fox.jpg', 'airliner.jpg', 'cessna.jpg', 'f15j.jpg', 'helicopter.jpg'];
const photos = () => NAMES.filter((name) => existsSync(join(PHOTOS, name)));
const catalogue = analyseCatalogue();
const ready = async () => !!MODELS_DIR && (await Promise.all(catalogue.filter((m) => m.task !== 'species').map((m) => modelPresent(MODELS_DIR, m)))).every(Boolean)
  && APP_FILES.every((f) => existsSync(join(ROOT, 'public', 'models', f))) && photos().length >= 3;

type Stage = 'waiting' | 'running' | 'done' | 'classical' | 'skipped' | 'failed';
interface Seen {
  name: string;
  found?: { labels: string[]; kind: string | null; subject: { box: { x: number; y: number; w: number; h: number }; source: string; confidence: string } | null; analysedIn?: string };
  ready?: Record<'subject' | 'labels' | 'species' | 'mask', Stage>;
}
interface Mark { task: string; place: string; ms: number; answered: boolean }
const settled = (s: Stage | undefined) => s !== undefined && s !== 'waiting' && s !== 'running';
const snapshot = (page: Page): Promise<Seen[]> => page.evaluate(() => (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: Seen[] } } } }).__inflightV3.engine.snapshot().photos
  .map((p) => ({ name: p.name, found: p.found, ready: p.ready })));
const marks = (page: Page): Promise<Mark[]> => page.evaluate(() => performance.getEntriesByName('v3:analyse').map((m) => (m as PerformanceMark).detail as Mark));

function rssMB(): number | null {
  try { return Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(process.pid)], { encoding: 'utf8' }).trim()) / 1024); } catch { return null; }
}

/** The batch: the CC0 photos repeated under distinct names (distinct cache keys) up to BATCH. */
const batch = () => Array.from({ length: BATCH }, (_, i) => { const name = photos()[i % photos().length]; return { name: `${String(i + 1).padStart(2, '0')}-${name}`, mimeType: 'image/jpeg', buffer: readFileSync(join(PHOTOS, name)) }; });

async function addPickAndWait(page: Page) {
  const files = batch();
  const t0 = Date.now();
  await page.getByTestId('v3-add-input').setInputFiles(files);
  await expect.poll(async () => (await snapshot(page)).length, { timeout: 180_000 }).toBeGreaterThanOrEqual(files.length);
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isVisible().catch(() => false) && await stack.isChecked()) await stack.uncheck();
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Control+a');
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: /pick/i }).first().click();
  await page.keyboard.press('Escape');
  let seen: Seen[] = [];
  await expect.poll(async () => {
    seen = await snapshot(page);
    return seen.length >= files.length && seen.every((p) => (['subject', 'labels', 'species', 'mask'] as const).every((s) => settled(p.ready?.[s])));
  }, { timeout: 30 * 60_000, intervals: [1000] }).toBe(true);
  return { seen, batchMs: Date.now() - t0 };
}

async function open(browser: Browser, choices: Record<string, boolean> = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // The person's own Models switches (Settings › Models), as a fresh profile would have them after a choice.
  await context.addInitScript((value) => { try { localStorage.setItem('inflight.v3.packChoices.v1', value); } catch { /* none */ } }, JSON.stringify(choices));
  const page = await context.newPage();
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 120_000 });
  return { context, page };
}

let server: Server | null = null;
let endpoint = '';
let analyser: Analyser | null = null;

test.beforeAll(async ({ baseURL }) => {
  if (!(await ready())) return;
  const { onnxRuntime } = await import('../services/processing/src/analyseRuntime');
  analyser = new Analyser({ dir: MODELS_DIR, runtime: await onnxRuntime({ threadsPerSession: Math.max(1, Math.floor(availableParallelism() / 2)) }), slots: 2 });
  await analyser.about();
  await analyser.preload(); // as the service does at start
  server = createProcessingServer({ wasm: new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])), token: 'local-measure', maxInputBytes: 1_000_000, allowedOrigins: [new URL(baseURL!).origin], analyser });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

test('real models: device (onnxruntime-web) against the cloud route (onnxruntime-node, this computer), same photos', async ({ browser }) => {
  test.skip(!(await ready()), 'Real models (INFLIGHT_MODELS_DIR, public/models) or CC0 photos not fetched');
  test.setTimeout(60 * 60_000);

  // Device: install the packs this browser is offered (Settings › Models: the app's own consent download and SHA-256 check).
  const device = await open(browser);
  await openV3Settings(device.page);
  for (const role of ['subjectLabels', 'subjectBoxes']) {
    const row = device.page.getByTestId(`v3-pack-${role}`);
    await row.getByTestId(`v3-pack-download-${role}`).click({ timeout: 30_000 });
    await expect(row).toContainText('Downloaded. Runs on this device.', { timeout: 10 * 60_000 });
  }
  await device.page.keyboard.press('Escape');
  const onDevice = await addPickAndWait(device.page);
  const deviceMarks = await marks(device.page);
  await device.context.close();

  // Cloud: a fresh profile (no packs on this device), cloud processing on, Subject models switched on. Twice:
  // first the same two models as the device pass (the outline switched off in Models), then with the outline too
  // (SAM 2.1 is a desktop-only pack, so this browser cannot run it at all: there the cloud is the only way it runs).
  const sent: number[] = [];
  const cloudPass = async (choices: Record<string, boolean>) => {
    const cloud = await open(browser, choices);
    cloud.page.on('request', (r) => { if (r.url().startsWith(endpoint) && r.method() === 'POST') sent.push(r.postDataBuffer()?.byteLength ?? 0); });
    await openV3Settings(cloud.page);
    await openV3SettingsTab(cloud.page, 'files');
    await cloud.page.getByTestId('v3-cloud-address').fill(endpoint);
    await cloud.page.getByTestId('v3-cloud-token').fill('local-measure');
    await cloud.page.getByTestId('v3-cloud-switch').check();
    await cloud.page.getByTestId('v3-cloud-stage-analyse').check();
    await cloud.page.keyboard.press('Escape');
    // Subject models only makes the stage eligible: the batch is confirmed in the Jobs bar's card before anything is sent.
    const card = cloud.page.getByTestId('v3-stage-consent-analyse');
    // The person answers every request that appears (one per import is expected); counted, so a second card shows up.
    let cards = 0;
    let answering = true;
    void (async () => { while (answering) { try { await card.getByTestId('v3-stage-consent-send').click({ timeout: 1_000 }); cards += 1; } catch { /* none showing */ } } })();
    const result = await addPickAndWait(cloud.page);
    answering = false;
    const cloudMarks = await marks(cloud.page);
    await cloud.context.close();
    return { ...result, cloudMarks, cards };
  };
  const lite = await cloudPass({ subjectOutline: false });
  const inCloud = await cloudPass({});
  const cloudMarks = inCloud.cloudMarks;

  // Compare per photo: the top label and the fused subject box (IoU).
  const iou = (a?: { x: number; y: number; w: number; h: number } | null, b?: { x: number; y: number; w: number; h: number } | null) => {
    if (!a || !b) return null;
    const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    return (x * y) / (a.w * a.h + b.w * b.h - x * y);
  };
  const compare = onDevice.seen.map((d) => {
    const c = inCloud.seen.find((p) => p.name === d.name);
    return {
      name: d.name, deviceLabel: d.found?.labels?.[0] ?? null, cloudLabel: c?.found?.labels?.[0] ?? null,
      deviceSubject: d.found?.subject?.source ?? null, cloudSubject: c?.found?.subject?.source ?? null,
      boxIoU: d.found?.subject?.source === 'detector' && c?.found?.subject?.source !== 'focus-point' ? iou(d.found?.subject?.box, c?.found?.subject?.box) : null,
      cloudAnalysedIn: c?.found?.analysedIn ?? null, deviceMask: d.ready?.mask, cloudMask: c?.ready?.mask,
    };
  });
  mkdirSync(join(ROOT, 'test-results'), { recursive: true });
  writeFileSync(OUT, JSON.stringify({
    batch: BATCH, photos: photos(), deviceBatchMs: onDevice.batchMs, cloudLiteBatchMs: lite.batchMs, cloudBatchMs: inCloud.batchMs, deviceMarks, cloudLiteMarks: lite.cloudMarks, cloudMarks, consentCards: [lite.cards, inCloud.cards],
    liteSame: lite.seen.filter((p) => { const d = onDevice.seen.find((q) => q.name === p.name); return (d?.found?.labels?.[0] ?? null) === (p.found?.labels?.[0] ?? null); }).length,
    previewBytes: sent, serviceAbout: await analyser!.about(), testRssMB: rssMB(), compare,
  }, null, 2));

  expect(inCloud.seen.filter((p) => p.found?.analysedIn === 'cloud' || p.found?.analysedIn === 'both').length).toBeGreaterThan(0);
  expect(Math.max(...sent)).toBeLessThan(1_000_000);
  const labelled = compare.filter((c) => c.deviceLabel && c.cloudLabel);
  expect(labelled.length, 'labels answered both on the device and in the cloud').toBeGreaterThan(0);
  expect(labelled.filter((c) => c.deviceLabel === c.cloudLabel).length).toBeGreaterThanOrEqual(Math.floor(labelled.length * 0.8));
});

import { expect, type Browser, type Download, type Page } from '@playwright/test';
import { closeSaveSettings, openSaveSettings } from '../v3-share-helpers';

/**
 * The end-to-end V3 speed benchmark's steps, driven through the real `/v3.html` UI as a person would use it: add files,
 * wait for tiles, Edit, wait for the sensor picture and "Exact", press 1 for 100% and wait for "Refining detail" to
 * finish, Share this photo and save it, then a batch save. Each step is wall-clock from the action to the state on
 * screen, read from the page (test ids and the engine snapshot behind `?v3speed=1`, which only exposes the engine
 * for reading; it changes nothing it does).
 *
 * Used by tests/bench/v3-e2e.bench.ts (the full run on real NEFs, through scripts/bench-v3-e2e.mjs) and by
 * tests/v3-bench-smoke.spec.ts (CI: two drawn JPEGs, no NEF, numbers reported but never enforced).
 */

export interface BenchFile { name: string; path?: string; buffer?: Buffer; mimeType?: string }

export interface ImportTimes {
  files: number;
  /** Add pressed → first tile shows a picture. */
  firstTileMs: number | null;
  /** Add pressed → every photo has a tile picture. */
  allTilesMs: number | null;
  /** Add pressed → every photo measured (the Edit button can offer all of them). */
  allMeasuredMs: number | null;
}

export interface EditTimes {
  /** Edit pressed → any picture on the Edit canvas (camera preview or better). */
  firstPictureMs: number | null;
  firstPictureSource: string | null;
  /** Edit pressed → the picture says it is from the sensor. */
  sensorMs: number | null;
  sensorSource: string | null;
  /** Edit pressed → "Exact" with a sensor picture. */
  exactRawMs: number | null;
  exactSource: string | null;
  /** 1 pressed (100%) → "Refining detail" finished with tiles on screen. */
  detailMs: number | null;
  detailTiles: number | null;
  /** Save pressed (This photo) → "Saved … files". */
  exportMs: number | null;
  exportFiles: number;
  exportBytes: number;
  /** First 16 hex digits of a SHA-256 over the saved files: equal across two commits means the same pictures. */
  exportSha256?: string;
}

export interface BatchTimes {
  files: number;
  /** Edit N picks pressed → Share offers "All N ready". */
  allReadyMs: number | null;
  /** Save pressed (All N ready) → "Saved … files". */
  exportMs: number | null;
  exportFiles: number;
  exportBytes: number;
  exportSha256?: string;
}

type Snap = { photos: { thumbUrl?: string | null; stage?: string }[] };
const snapshot = (page: Page) => page.evaluate(() => {
  const api = (window as unknown as { __inflightV3?: { engine: { snapshot(): Snap } } }).__inflightV3;
  const photos = api ? api.engine.snapshot().photos : [];
  return photos.map((p) => ({ thumb: !!p.thumbUrl, stage: p.stage ?? '' }));
});

/** Poll every 50 ms until `check` is true; returns ms since `start`, or null on timeout. */
async function until(check: () => Promise<boolean>, start: number, timeoutMs: number): Promise<number | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check().catch(() => false)) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

export async function openV3(page: Page) {
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => !!(window as unknown as { __inflightV3?: unknown }).__inflightV3, undefined, { timeout: 30_000 });
}

export async function addAndTime(page: Page, files: BenchFile[], timeoutMs: number): Promise<ImportTimes> {
  const input = page.getByTestId('v3-add-input');
  const payload = files.every((f) => f.path)
    ? files.map((f) => f.path!)
    : files.map((f) => ({ name: f.name, mimeType: f.mimeType ?? 'image/jpeg', buffer: f.buffer! }));
  const start = Date.now();
  await input.setInputFiles(payload as Parameters<typeof input.setInputFiles>[0]);
  const n = files.length;
  const firstTileMs = await until(async () => (await page.locator('[data-testid="v3-tile-picture"] img').count()) > 0, start, timeoutMs);
  const allTilesMs = await until(async () => { const s = await snapshot(page); return s.length === n && s.every((p) => p.thumb); }, start, timeoutMs);
  const allMeasuredMs = await until(async () => {
    const s = await snapshot(page);
    return s.length === n && s.every((p) => p.stage === 'measured' || p.stage === 'unreadable');
  }, start, timeoutMs);
  return { files: n, firstTileMs, allTilesMs, allMeasuredMs };
}

async function clickEdit(page: Page, n: number) {
  await page.getByRole('button', { name: new RegExp(`^Edit (${n} picks?|my best ${n})\\b`) }).click({ timeout: 300_000 });
}

const status = (page: Page) => page.evaluate(() => {
  const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;
  const render = document.querySelector('[data-testid="v3-render-state"]');
  const tiles = document.querySelector('[data-testid="v3-detail-tiles"]');
  const img = document.querySelector('[data-testid="v3-edit-image"]') as HTMLImageElement | null;
  const picture = !!img && img.complete && img.naturalWidth > 0;
  return {
    source: text('v3-source'), render: render?.getAttribute('data-render') ?? null, renderText: render?.textContent ?? null,
    zoom: text('v3-zoom-level'), tiles: tiles ? Number(tiles.getAttribute('data-count') ?? 0) : null, picture, after: !!document.querySelector('[data-testid="v3-view-label"]'),
  };
});

/** The real picture: from the sensor for a RAW; from the file for a JPEG (the smoke run). */
const fromSource = (source: string | null, raw: boolean) => !!source && (raw ? /^From the sensor/ : /^From the (sensor|file)/).test(source);
const savedDone = (page: Page) => page.getByTestId('v3-share-progress').first().textContent().then((t) => /^Saved \d+ files?/.test(t ?? ''));

/** Total bytes of the saved files, and a SHA-256 over them in name order (same picture → same hash, run to run). */
async function collect(downloads: Download[]) {
  const { readFileSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  let bytes = 0;
  const hash = createHash('sha256');
  const named = await Promise.all(downloads.map(async (d) => ({ name: d.suggestedFilename(), path: await d.path().catch(() => null) })));
  for (const { name, path } of named.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!path) continue;
    const data = readFileSync(path);
    bytes += data.length;
    hash.update(name).update(data);
  }
  return { bytes, sha256: hash.digest('hex').slice(0, 16) };
}

/** Where editOneAndTime stops for the caller's own measures (memory, the slider drag): each once, in this order. */
export type EditStage = 'fit' | '100%' | 'before-export' | 'exported';

/** One photo: Edit → first picture → sensor → Exact → 100% detail → Share this photo → saved. */
export async function editOneAndTime(page: Page, timeoutMs: number, { raw = true, at }: { raw?: boolean; at?: (stage: EditStage) => Promise<void> } = {}): Promise<EditTimes> {
  const downloads: Download[] = [];
  page.on('download', (d) => downloads.push(d));
  const start = Date.now();
  await clickEdit(page, 1);
  await expect(page.getByTestId('v3-edit')).toBeVisible({ timeout: 60_000 });
  let firstPictureSource: string | null = null, sensorSource: string | null = null, exactSource: string | null = null;
  const firstPictureMs = await until(async () => { const s = await status(page); if (s.picture || s.after) { firstPictureSource = s.source; return true; } return false; }, start, timeoutMs);
  const sensorMs = await until(async () => { const s = await status(page); if (fromSource(s.source, raw)) { sensorSource = s.source; return true; } return false; }, start, timeoutMs);
  const exactRawMs = await until(async () => { const s = await status(page); if (fromSource(s.source, raw) && s.render === 'exact') { exactSource = s.source; return true; } return false; }, start, timeoutMs);
  await at?.('fit');

  // 100%: the 1 key (the button has been seen to land at 115%).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.locator('[data-testid="v3-edit"]').hover().catch(() => undefined);
  const zoomStart = Date.now();
  await page.keyboard.press('1');
  await until(async () => (await status(page)).zoom === 'Zoom 100%', zoomStart, 10_000);
  let detailTiles: number | null = null;
  const detailMs = await until(async () => {
    const s = await status(page);
    detailTiles = s.tiles;
    return (s.tiles ?? 0) > 0 && !/Refining detail/.test(s.renderText ?? '') && s.render === 'exact';
  }, zoomStart, timeoutMs);
  await at?.('100%');
  await page.keyboard.press('0').catch(() => undefined);
  await at?.('before-export');

  // Share this photo, full size.
  await page.getByTestId('v3-share-photo').first().click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place'), { timeout: 30_000 }).toBe('share');
  const thisPhoto = page.getByRole('radio', { name: 'This photo' });
  if (await thisPhoto.count()) await thisPhoto.first().click();
  const save = page.getByTestId('v3-share-save');
  await expect(save).toBeEnabled({ timeout: timeoutMs });
  downloads.length = 0;
  const exportStart = Date.now();
  await save.click();
  const exportMs = await until(() => savedDone(page), exportStart, timeoutMs);
  await until(async () => downloads.length > 0, Date.now(), 5_000);
  await at?.('exported');
  return { firstPictureMs, firstPictureSource, sensorMs, sensorSource, exactRawMs, exactSource, detailMs, detailTiles, exportMs, ...(await collect(downloads).then((c) => ({ exportBytes: c.bytes, exportSha256: c.sha256 }))), exportFiles: downloads.length };
}

/** N photos already added: Edit N picks → Share → All N ready → Save → saved. */
export async function batchExportAndTime(page: Page, n: number, timeoutMs: number): Promise<BatchTimes> {
  const downloads: Download[] = [];
  page.on('download', (d) => downloads.push(d));
  const start = Date.now();
  await clickEdit(page, n);
  await expect(page.getByTestId('v3-edit')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place'), { timeout: 30_000 }).toBe('share');
  // Wait for readiness independently of the sheet, so opening it is not included in the readiness timing.
  const settings = page.getByTestId('v3-share-save-settings');
  const allReadyMs = await until(async () => (await settings.getAttribute('data-ready-count', { timeout: 1_000 })) === String(n), start, timeoutMs);
  if (allReadyMs === null) return { files: n, allReadyMs, exportMs: null, exportFiles: 0, exportBytes: 0 };
  const sheet = await openSaveSettings(page);
  const all = sheet.getByRole('radio', { name: `All ${n} ready`, exact: true });
  await all.click();
  await expect(all).toHaveAttribute('aria-checked', 'true');
  await closeSaveSettings(page);
  const save = page.getByTestId('v3-share-save');
  await expect(save).toBeEnabled({ timeout: timeoutMs });
  downloads.length = 0;
  const exportStart = Date.now();
  await save.click();
  const exportMs = await until(() => savedDone(page), exportStart, timeoutMs);
  await until(async () => downloads.length >= n, Date.now(), 10_000);
  const saved = await collect(downloads);
  return { files: n, allReadyMs, exportMs, exportFiles: downloads.length, exportBytes: saved.bytes, exportSha256: saved.sha256 };
}

/** The engine's own performance marks (v3:develop, v3:exact, v3:tiles…), for the breakdown behind the wall-clock. */
export const engineMarks = (page: Page) => page.evaluate(() => performance.getEntriesByType('mark')
  .filter((m) => m.name.startsWith('v3:') && m.name !== 'v3:queue-wait')
  .map((m) => ({ name: m.name, at: Math.round(m.startTime), detail: (m as PerformanceMark).detail ?? null })));

export async function machine(browser: Browser, page: Page) {
  const os = await import('node:os');
  const inPage = await page.evaluate(() => ({ cores: navigator.hardwareConcurrency, memoryGb: (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? null, userAgent: navigator.userAgent }));
  return {
    platform: `${os.platform()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model ?? 'unknown', cores: os.cpus().length,
    ramGb: Math.round(os.totalmem() / 1e9), browser: `${browser.browserType().name()} ${browser.version()}`, pageCores: inPage.cores, pageMemoryGb: inPage.memoryGb,
  };
}

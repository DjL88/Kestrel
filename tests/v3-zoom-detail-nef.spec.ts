import { existsSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';

// Owner's report, 30 Nov: on a 45 MP Nikon NEF, zooming in showed the camera's embedded JPEG while the line under the
// photo said "From the sensor · Refining detail · 0%" for minutes. This drives the real V3 Edit with the CC0 Nikon Z 8
// lossless NEF (`node scripts/fetch-raw-samples.mjs --raw-gate`; never committed) and checks that the words under the
// photo move (what it waits for, then seconds developing / preparing) and end on full detail, timing each step.
// Skipped when the file is not there (CI without the samples).

const NEF = 'raw-samples/Nikon_Z8_raw_14_bit_lossless_compression.NEF';

// Surface milestones are DOM observations, not paint timings. Full viewport coverage is separate from the
// first 1:1 tile (an off-screen prefetch or a coarse Fit tile must not satisfy either). Both may arrive together.
type RawZoomTrace = {
  firstExactTileMs: number | null;
  exactViewportMs: number | null;
  engineMarks: { name: string; atMs: number; durationMs?: number; route?: string; regionShare?: number; tiles?: number }[];
};
type BenchWindow = Window & { finishRawZoomTrace?: () => RawZoomTrace };

async function armZoomTrace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as BenchWindow;
    const start = performance.now();
    let firstExactTileMs: number | null = null, exactViewportMs: number | null = null;
    const observeTiles = () => {
      const canvas = document.querySelector('[data-testid="v3-detail-tiles"][data-step="1"]');
      if (!canvas || Number(canvas.getAttribute('data-count')) <= 0) return;
      const elapsed = Math.round(performance.now() - start);
      firstExactTileMs ??= elapsed;
      if (document.querySelector('[data-testid="v3-screen-word"][data-covered="yes"]')) exactViewportMs ??= elapsed;
    };
    const observer = new MutationObserver(observeTiles);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-count', 'data-step', 'data-covered'] });
    w.finishRawZoomTrace = () => {
      observeTiles();
      observer.disconnect();
      delete w.finishRawZoomTrace;
      const names = ['v3:develop', 'v3:develop-fallback', 'v3:region-open', 'v3:region', 'v3:region-refused', 'v3:detail-ready', 'v3:tiles'];
      const engineMarks = (performance.getEntriesByType('mark') as PerformanceMark[])
        .filter(mark => mark.startTime >= start && names.includes(mark.name))
        .map(mark => {
          const { ms, route, share, count } = mark.detail ?? {};
          return {
            name: mark.name, atMs: Math.round(mark.startTime - start),
            ...(typeof ms === 'number' ? { durationMs: ms } : {}),
            ...(typeof route === 'string' ? { route } : {}),
            ...(typeof share === 'number' ? { regionShare: share } : {}),
            ...(mark.name === 'v3:tiles' && typeof count === 'number' ? { tiles: count } : {}),
          };
        });
      return { firstExactTileMs, exactViewportMs, engineMarks };
    };
  });
}

async function reportZoomTrace(page: Page, testInfo: TestInfo, pass: 'cold' | 'warm'): Promise<RawZoomTrace> {
  const trace = await page.evaluate(() => (window as BenchWindow).finishRawZoomTrace!());
  console.log(JSON.stringify({ test: 'Nikon Z8 lossless RAW at 100%', environment: 'Chromium web app, not installed Windows', pass, ...trace }));
  await testInfo.attach(`raw-zoom-${pass}.json`, { body: JSON.stringify({ environment: 'Chromium web app, not installed Windows', pass, ...trace }, null, 2), contentType: 'application/json' });
  expect(trace.firstExactTileMs, 'observed a 1:1 tile before or with full coverage').not.toBeNull();
  expect(trace.exactViewportMs, 'observed a fully covered 1:1 viewport').not.toBeNull();
  expect(trace.firstExactTileMs!).toBeLessThanOrEqual(trace.exactViewportMs!);
  return trace;
}


test('RAW zoom trace distinguishes coarse tiles, the first exact tile and complete coverage', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'test browser timing harness once');
  await page.setContent(`
    <canvas data-testid="v3-detail-tiles" data-step="2" data-count="2"></canvas>
    <span data-testid="v3-screen-word" data-covered="yes"></span>
  `);
  await armZoomTrace(page);
  const coarse = await page.evaluate(() => (window as BenchWindow).finishRawZoomTrace!());
  expect(coarse.firstExactTileMs).toBeNull();
  expect(coarse.exactViewportMs).toBeNull();

  await page.evaluate(() => {
    document.querySelector('[data-testid="v3-screen-word"]')!.setAttribute('data-covered', 'no');
    performance.mark('v3:develop', { detail: { route: 'prior zoom' } });
  });
  await armZoomTrace(page);
  await page.evaluate(() => {
    performance.mark('v3:region', { detail: { ms: 31, share: 0.2 } });
    document.querySelector('canvas')!.setAttribute('data-step', '1');
    document.querySelector('canvas')!.setAttribute('data-count', '1');
  });
  // Give the two DOM transitions distinguishable millisecond timestamps, not a performance target.
  await page.waitForTimeout(30);
  await page.evaluate(() => {
    performance.mark('v3:tiles', { detail: { ms: 4, count: 2 } });
    document.querySelector('canvas')!.setAttribute('data-count', '2');
    document.querySelector('[data-testid="v3-screen-word"]')!.setAttribute('data-covered', 'yes');
  });
  const trace = await page.evaluate(() => (window as BenchWindow).finishRawZoomTrace!());
  expect(trace.firstExactTileMs).not.toBeNull();
  expect(trace.exactViewportMs).not.toBeNull();
  expect(trace.firstExactTileMs!).toBeLessThan(trace.exactViewportMs!);
  expect(trace.engineMarks).toEqual([
    { name: 'v3:region', atMs: expect.any(Number), durationMs: 31, regionShare: 0.2 },
    { name: 'v3:tiles', atMs: expect.any(Number), durationMs: 4, tiles: 2 },
  ]);
});

test('Z 8 NEF: 100% full detail says what it is doing, moves, and completes', async ({ page }, testInfo) => {
  test.skip(!existsSync(NEF), `${NEF} not fetched`);
  test.skip(testInfo.project.name === 'phone', 'measured on the computer');
  test.setTimeout(15 * 60_000);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles(NEF);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 120_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 120_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  // The edit is developed from the sensor first (half size for the review picture), then shown exact.
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 6 * 60_000 });
  await expect(page.getByTestId('v3-source')).toContainText(/sensor/i);

  // Double-click: 100% of the pixels.
  await armZoomTrace(page);
  const started = Date.now();
  await page.getByTestId('v3-edit').locator('.v3-frame').first().dblclick();
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');

  // Sample the words under the photo once a second until every visible tile of full detail has landed.
  const said: { s: number; word: string; screen: string }[] = [];
  const screen = page.getByTestId('v3-screen-word');
  for (;;) {
    const word = (await page.getByTestId('v3-render-state').textContent()) ?? '';
    const shown = (await screen.count()) ? ((await screen.textContent()) ?? '') : '';
    said.push({ s: Math.round((Date.now() - started) / 100) / 10, word, screen: shown });
    if ((await screen.count()) && (await screen.getAttribute('data-covered')) === 'yes') break;
    expect(word, 'never a frozen percentage').not.toMatch(/\b0%/);
    expect(await page.getByTestId('v3-detail-retry').count(), `full detail failed: ${word}`).toBe(0);
    expect(Date.now() - started, 'full detail within 10 min').toBeLessThan(10 * 60_000);
    await page.waitForTimeout(1_000);
  }
  const total = (Date.now() - started) / 1000;
  const words = [...new Set(said.map((s) => s.word))];
  testInfo.annotations.push({ type: 'detail-seconds', description: total.toFixed(1) });
  testInfo.annotations.push({ type: 'words', description: words.join(' | ') });
  console.log(JSON.stringify({ totalSeconds: total, samples: said }, null, 1));
  // It moved: at least one "… s" count was seen rising, or it was quick enough to need none.
  const seconds = said.map((s) => /(\d+) s\b/.exec(s.word)?.[1]).filter(Boolean).map(Number);
  if (total > 5) expect(Math.max(...seconds, 0)).toBeGreaterThan(0);
  // A RAW's full detail is from the sensor, and a high-density screen's enlargement is said (owner, 1 Dec).
  await expect(screen).toHaveText(/^On screen: sensor detail(, each pixel shown ×[\d.]+ by this screen)?$/);

  await reportZoomTrace(page, testInfo, 'cold');

  // Zoom out and in again: the full develop is kept where the device has room (Chromium reports 8 GB here or not).
  const memory = await page.evaluate(() => (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null);
  await page.getByTestId('v3-edit').locator('.v3-frame').first().dblclick();
  await expect(page.getByTestId('v3-zoom-level')).not.toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-detail-tiles')).toHaveCount(0);
  await armZoomTrace(page);
  const again = Date.now();
  await page.getByTestId('v3-edit').locator('.v3-frame').first().dblclick();
  await expect(screen).toHaveAttribute('data-covered', 'yes', { timeout: 10 * 60_000 });
  await expect(screen).toHaveText(/^On screen: sensor detail(, each pixel shown ×[\d.]+ by this screen)?$/);
  const second = (Date.now() - again) / 1000;
  await reportZoomTrace(page, testInfo, 'warm');
  testInfo.annotations.push({ type: 'second-zoom-seconds', description: `${second.toFixed(1)} (deviceMemory ${memory})` });
  console.log(JSON.stringify({ secondZoomSeconds: second, deviceMemory: memory }));
  if (memory !== null && memory >= 8) expect(second).toBeLessThan(15);
});

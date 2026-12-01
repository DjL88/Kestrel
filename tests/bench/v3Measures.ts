import { expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { sumMb, summariseCull, summariseDrag } from '../../scripts/bench-v3-measures.mjs';

/**
 * Three measures for the V3 benchmark (scripts/bench-v3-e2e.mjs; the CI smoke in tests/v3-bench-smoke.spec.ts runs
 * them on drawn JPEGs):
 *   culling    the arrow key in Choose → the next photo's picture painted (`v3:cull-next`, src/v3/ui/cullPaint.ts),
 *              in "This photo" beside the grid and then in the large view
 *   drag       two seconds of pointer moves on Exposure at Fit: the app's handling time per input event, browser frames
 *              and picture redraws while held, time to Exact after letting go, and whether any develop, exact,
 *              analyse or detail job ran while the slider was held (the engine's own `v3:` marks)
 *   memory     measureUserAgentSpecificMemory where the page is cross-origin isolated, the browser's resident memory
 *              (its own processes, from Chromium's process list) and the page's JS heap
 * Every number is reported, never enforced.
 */

type Mark = { name: string; at: number; detail: unknown };
const marks = (page: Page): Promise<Mark[]> => page.evaluate(() => performance.getEntriesByType('mark')
  .filter((m) => m.name.startsWith('v3:') && m.name !== 'v3:queue-wait')
  .map((m) => ({ name: m.name, at: m.startTime, detail: (m as PerformanceMark).detail ?? null })));

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Arrow keys through Choose: half beside the grid ("This photo"), half in the large view (Space). */
export async function cullAndTime(page: Page, presses: number, timeoutMs = 15_000) {
  // Copies of one photo share a capture time and stack as one burst: show every frame so the arrows walk them all.
  const stack = page.locator('.v3-filters .v3-check input[type="checkbox"]').first();
  if (await stack.count() && await stack.isChecked()) await stack.uncheck();
  await page.getByTestId('v3-tile').first().click();
  await expect(page.getByTestId('v3-loupe-image')).toBeVisible({ timeout: timeoutMs }).catch(() => undefined);
  await page.evaluate(() => performance.clearMarks('v3:cull-next'));
  const details: { ms: number; view: string; source: string }[] = [];
  const inLoupe = Math.ceil(presses / 2);
  for (let i = 0; i < presses; i += 1) {
    if (i === inLoupe) {
      await page.keyboard.press('Space');
      await expect(page.getByTestId('v3-large')).toBeVisible({ timeout: timeoutMs }).catch(() => undefined);
      await pause(500);
    }
    const before = await page.evaluate(() => performance.getEntriesByName('v3:cull-next').length);
    await page.keyboard.press('ArrowRight');
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const found = await page.evaluate((n) => {
        const all = performance.getEntriesByName('v3:cull-next');
        return all.length > n ? (all[all.length - 1] as PerformanceMark).detail as { ms: number; view: string; source: string } : null;
      }, before);
      if (found) { details.push(found); break; }
      await pause(20);
    }
    await pause(250); // a person's pace between photos, so one key's work does not land in the next key's time
  }
  if (await page.getByTestId('v3-large').count()) await page.keyboard.press('Escape');
  return summariseCull(details, presses);
}

/** Two seconds of pointer moves on Exposure at Fit, then let go and wait for Exact. */
export async function dragExposureAndTime(page: Page, timeoutMs: number) {
  const tab = page.getByRole('tab', { name: /^Adjust/ });
  await tab.click();
  const light = page.getByTestId('v3-adj-group-light');
  if (await light.count() && (await light.getAttribute('aria-pressed')) !== 'true') await light.click();
  const slider = page.getByTestId('v3-adj-exposure').locator('input[type="range"]');
  await expect(slider).toBeVisible({ timeout: 30_000 });
  // Start from a settled picture, so the drag's numbers are the drag's.
  await expect.poll(() => page.locator('[data-testid="v3-render-state"]').getAttribute('data-render'), { timeout: timeoutMs }).toBe('exact');
  await pause(1_000);
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  const x = (fraction: number) => box.x + 8 + (box.width - 16) * fraction;

  await page.evaluate(() => {
    const probe = { events: [] as { handling: number }[], frames: 0, from: 0, to: 0, open: null as null | number };
    (window as unknown as { __benchDrag: typeof probe }).__benchDrag = probe;
    // First listener (window, capture) and last (window, bubble) on each input event: the app's handling in between.
    window.addEventListener('input', () => { probe.open = performance.now(); }, true);
    window.addEventListener('input', () => {
      if (probe.open === null) return;
      probe.events.push({ handling: performance.now() - probe.open });
      probe.open = null;
    });
    // The page clock, not the events' time stamps: Playwright's synthetic pointer events carry another clock's stamps.
    window.addEventListener('pointerdown', () => {
      probe.from = performance.now();
      const tick = () => { if (probe.to) return; probe.frames += 1; requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    }, true);
    window.addEventListener('pointerup', () => { probe.to = performance.now(); }, true);
  });

  await page.mouse.move(x(0.5), y);
  await page.mouse.down();
  // Up to the right and part way back, as a person finding the value: a move every ~33 ms for two seconds.
  const moves = 60, started = Date.now();
  for (let i = 1; i <= moves; i += 1) {
    const t = i / moves;
    const fraction = t < 0.6 ? 0.5 + 0.3 * (t / 0.6) : 0.8 - 0.15 * ((t - 0.6) / 0.4);
    await page.mouse.move(x(fraction), y);
    const wait = started + i * (2_000 / moves) - Date.now();
    if (wait > 0) await pause(wait);
  }
  await page.mouse.up();

  const probe = await page.evaluate(() => {
    const p = (window as unknown as { __benchDrag: { events: { handling: number }[]; frames: number; from: number; to: number } }).__benchDrag;
    return { events: p.events, frames: p.frames, from: p.from, to: p.to };
  });
  // Exact after letting go: the engine's `v3:exact` mark after pointer up, and the screen saying Exact.
  let exactAt: number | null = null;
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const all = await marks(page);
    const exact = all.find((m) => m.name === 'v3:exact' && m.at >= probe.to);
    const screen = await page.locator('[data-testid="v3-render-state"]').getAttribute('data-render').catch(() => null);
    if (exact && screen === 'exact') { exactAt = exact.at; break; }
    await pause(50);
  }
  const all = await marks(page);
  const drafts = all.filter((m) => m.name === 'v3:draft' && m.at >= probe.from && m.at <= probe.to).length;
  // Which GPU drew the redraws: headless Chromium often draws WebGL in software (SwiftShader), far slower than a real GPU.
  const gpu = await page.evaluate(() => {
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null;
    } catch { return null; }
  });
  return {
    value: await slider.inputValue(), gpu,
    ...summariseDrag({ events: probe.events, frames: probe.frames, drafts, marks: all, from: probe.from, to: probe.to, exactAt }),
  };
}

/** The bench browser's own processes (Chromium's process list over CDP) and their resident memory, in bytes. */
async function browserRss(page: Page): Promise<{ mb: number | null; processes: number; how: string }> {
  const browser = page.context().browser();
  let pids: number[] = [];
  try {
    const cdp = await browser!.newBrowserCDPSession();
    const info = await cdp.send('SystemInfo.getProcessInfo') as { processInfo: { id: number }[] };
    pids = info.processInfo.map((p) => p.id).filter((id) => id > 0);
    await cdp.detach().catch(() => undefined);
  } catch { /* not Chromium, or the call is missing */ }
  if (!pids.length) return { mb: null, processes: 0, how: 'no process list' };
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { $_.WorkingSet64 }`], { encoding: 'utf8' });
      const bytes = out.split(/\r?\n/).map(Number).filter((n) => n > 0);
      return { mb: sumMb(bytes), processes: bytes.length, how: 'working set (Get-Process)' };
    }
    const out = execFileSync('ps', ['-o', 'rss=', '-p', pids.join(',')], { encoding: 'utf8' });
    const bytes = out.split('\n').map((l) => Number(l.trim()) * 1024).filter((n) => n > 0);
    return { mb: sumMb(bytes), processes: bytes.length, how: 'RSS (ps)' };
  } catch { return { mb: null, processes: pids.length, how: 'process memory unreadable' }; }
}

/** One memory sample, labelled with where in the flow it was taken. */
export async function memorySample(page: Page, stage: string) {
  const uaSpecificMb = await page.evaluate(async () => {
    const measure = (performance as unknown as { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }> }).measureUserAgentSpecificMemory;
    if (!globalThis.crossOriginIsolated || typeof measure !== 'function') return null;
    try { return Math.round((await measure.call(performance)).bytes / 1e6); } catch { return null; }
  });
  let jsHeapMb: number | null = null;
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const heap = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value;
    if (heap) jsHeapMb = Math.round(heap / 1e6);
    await cdp.detach().catch(() => undefined);
  } catch { /* not Chromium */ }
  const rss = await browserRss(page);
  return { stage, uaSpecificMb, browserRssMb: rss.mb, processes: rss.processes, rssHow: rss.how, jsHeapMb };
}

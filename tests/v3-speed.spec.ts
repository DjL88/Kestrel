import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// InFlight V3 speed (spec section 5): the engine's own numbers in Chromium, on a synthetic noisy frame drawn in the page
// (no owner photo, nothing uploaded). The engine is reached through `window.__inflightV3`, which exists only with
// `?v3speed=1` in the address. Every figure is REPORTED (annotations and the console), never enforced here: a slow
// machine gives slow numbers, and they are written down as they are. What IS asserted is behaviour: each change ends
// in an exact picture, renders never develop the photo again, tiles and proxies come back, jobs are in the snapshot.
//
// Set V3_SPEED_SHOTS to a folder to save a picture of the engine's outputs (exact, proxy, focus crop, 100% tile).

interface Numbers {
  openMs: number; exactNoMasks: number[]; renderNoMasks: number[]; cores: number; exactWithPair: number[] | null; queueWaitMaxMs: number; queueWaits: number;
  proxyMs: number | null; proxyEdge: number | null; focusCropMs: number | null; focusCentredOn: string | null;
  firstTileMs: number | null; nextTileMs: number | null; developsBefore: number; developsAfter: number;
}

/** A 4000 × 2667 noisy frame: a dark sky gradient, a sharp checked subject on the right third, strong grain. */
async function drawSynthetic(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const w = 4000, h = 2667;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#1d2a3c'); sky.addColorStop(1, '#4a5a6e');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    for (let y = 1000; y < 1700; y += 10) for (let x = 2500; x < 3100; x += 10) {
      g.fillStyle = (x + y) % 20 === 0 ? '#0c0c0c' : '#c8b896';
      g.fillRect(x, y, 10, 10);
    }
    const image = g.getImageData(0, 0, w, h);
    let seed = 7;
    for (let i = 0; i < image.data.length; i += 4) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const n = ((seed >>> 16) % 41) - 20;
      image.data[i] += n; image.data[i + 1] += n; image.data[i + 2] += n;
    }
    g.putImageData(image, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  return Buffer.from(base64, 'base64');
}

const p95 = (values: number[]) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)];
};

test('V3 engine speed: open, release to exact, queue wait, proxy, focus crop and 100% tiles (reported)', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => !!(window as unknown as { __inflightV3?: unknown }).__inflightV3);

  const photo = await drawSynthetic(page);
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'SYNTH_ISO6400.jpg', mimeType: 'image/jpeg', buffer: photo }]);

  const numbers = await page.evaluate(async (): Promise<Numbers> => {
    type Api = { engine: import('../src/v3/contract').V3Engine; develops: () => number };
    const { engine, develops } = (window as unknown as { __inflightV3: Api }).__inflightV3;
    const until = (check: () => boolean, ms = 240_000) => new Promise<void>((resolve, reject) => {
      if (check()) { resolve(); return; }
      const timer = setTimeout(() => { stop(); reject(new Error('timed out waiting')); }, ms);
      const stop = engine.subscribe(() => { if (check()) { clearTimeout(timer); stop(); resolve(); } });
    });
    const photoOf = () => engine.snapshot().photos[0];
    await until(() => photoOf()?.stage === 'measured');
    const id = photoOf().id;
    engine.pick({ count: 1, spreadBursts: true, spreadScenes: true });
    const openStart = performance.now();
    engine.setFocus(id, []);
    await until(() => ['ready', 'left-as-shot', 'failed'].includes(photoOf().edit.status));
    const openMs = performance.now() - openStart;
    if (photoOf().edit.status === 'failed') throw new Error(`edit failed: ${photoOf().edit.message}`);

    const renderMs: number[] = [];
    const exactOnce = async (patch: Record<string, number>) => {
      performance.clearMarks('v3:exact');
      engine.updateRecipe(id, patch);
      await until(() => photoOf().edit.renderState === 'exact');
      const marks = performance.getEntriesByName('v3:exact') as PerformanceMark[];
      const detail = marks.at(-1)?.detail as { ms: number; renderMs: number } | undefined;
      renderMs.push(detail?.renderMs ?? NaN);
      return detail?.ms ?? NaN;
    };
    const hasPair = (photoOf().edit.auto?.recipe.masks ?? []).some((m) => m.id === 'auto-denoise-background');
    performance.clearMarks('v3:queue-wait');
    const developsBefore = develops();
    // (c) with the mask pair, when Auto made one on this frame.
    const exactWithPair: number[] = [];
    if (hasPair) for (let i = 1; i <= 4; i += 1) exactWithPair.push(await exactOnce({ contrast: 0.05 * i }));
    // (c) with no masks: Auto's mask parts switched off.
    engine.setAutoParts(id, ['background', 'subject'], false);
    await until(() => photoOf().edit.renderState === 'exact');
    const exactNoMasks: number[] = [];
    renderMs.length = 0;
    for (let i = 1; i <= 5; i += 1) exactNoMasks.push(await exactOnce({ shadows: 0.06 * i }));
    const renderNoMasks = renderMs.slice();
    const developsAfter = develops();

    const waits = (performance.getEntriesByName('v3:queue-wait') as PerformanceMark[])
      .map((m) => m.detail as { lane: string; cls: string; waitedMs: number })
      .filter((d) => d.cls === 'render');

    let t = performance.now();
    const proxy = await engine.proxy(id);
    const proxyMs = proxy ? performance.now() - t : null;
    t = performance.now();
    const crop = await engine.focusCrop(id);
    const focusCropMs = crop ? performance.now() - t : null;
    t = performance.now();
    const first = await engine.detailTiles(id, [{ x: 2560, y: 1024, width: 512, height: 512 }]);
    const firstTileMs = first.length ? performance.now() - t : null;
    t = performance.now();
    const next = await engine.detailTiles(id, [{ x: 2560 + 512, y: 1024, width: 512, height: 512 }]);
    const nextTileMs = next.length ? performance.now() - t : null;

    // A panel of what the engine made, for the screenshot (test-only DOM; not part of the app).
    const panel = document.createElement('div');
    panel.setAttribute('data-testid', 'v3-speed-panel');
    panel.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#111418;color:#eef;font:13px system-ui;display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;padding:12px;overflow:auto';
    const add = (label: string, bitmap: ImageBitmap | null) => {
      const box = document.createElement('figure');
      box.style.cssText = 'margin:0;display:flex;flex-direction:column;gap:4px';
      const caption = document.createElement('figcaption');
      caption.textContent = label;
      box.append(caption);
      if (bitmap) {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width; canvas.height = bitmap.height;
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
        canvas.style.cssText = 'width:100%;height:auto;max-height:40vh;object-fit:contain;border:1px solid #445';
        box.append(canvas);
      }
      panel.append(box);
    };
    add(`Exact (no JPEG round trip), ${exactNoMasks.map((v) => Math.round(v)).join(' / ')} ms`, engine.exactBitmap(id));
    add(`Proxy for the GPU draft, ${proxy ? `${proxy.width}×${proxy.height}, ${proxy.maskAlphas.length} mask alphas` : 'none'}`, proxy?.bitmap ?? null);
    add(`Camera preview at 100% (${crop ? `${crop.source}, centred on ${crop.centredOn}` : 'none'})`, crop?.bitmap ?? null);
    add('Detail at 100%: exact tile', first[0]?.bitmap ?? null);
    const jobs = engine.snapshot().jobs.map((j) => `${j.kind}: ${j.status} ${j.done}/${j.total}`).join(' · ');
    add(`Jobs: ${jobs}`, null);
    document.body.append(panel);
    engine.cancelDetail(id);

    return {
      openMs, exactNoMasks, renderNoMasks, cores: navigator.hardwareConcurrency ?? 0, exactWithPair: hasPair ? exactWithPair : null,
      queueWaitMaxMs: waits.length ? Math.max(...waits.map((w) => w.waitedMs)) : 0, queueWaits: waits.length,
      proxyMs, proxyEdge: proxy?.edge ?? null, focusCropMs, focusCentredOn: crop?.centredOn ?? null,
      firstTileMs, nextTileMs, developsBefore, developsAfter,
    };
  });

  const report: Record<string, string> = {
    'a open (first develop + analyse, JPEG)': `${Math.round(numbers.openMs)} ms`,
    'c release to exact, no masks (target <= 1200 ms)': `${numbers.exactNoMasks.map(Math.round).join(', ')} ms; p95 ${Math.round(p95(numbers.exactNoMasks))} ms`,
    'c of which the worker render (tone split over the spare cores)': `${numbers.renderNoMasks.map(Math.round).join(', ')} ms on ${numbers.cores} logical cores`,
    'c release to exact, with the mask pair (target <= 2000 ms)': numbers.exactWithPair
      ? `${numbers.exactWithPair.map(Math.round).join(', ')} ms; p95 ${Math.round(p95(numbers.exactWithPair))} ms`
      : 'NOT RUN: Auto made no background-denoise pair on this synthetic frame (no ISO in its EXIF)',
    'h render queue wait (target <= 300 ms)': `max ${Math.round(numbers.queueWaitMaxMs)} ms over ${numbers.queueWaits} renders`,
    'proxy': numbers.proxyMs === null ? 'none' : `${Math.round(numbers.proxyMs)} ms at ${numbers.proxyEdge} px`,
    'f focus check at 100% (target <= 300 ms)': numbers.focusCropMs === null ? 'none' : `${Math.round(numbers.focusCropMs)} ms, centred on ${numbers.focusCentredOn}`,
    'g first 100% tile (includes the full develop)': numbers.firstTileMs === null ? 'none' : `${Math.round(numbers.firstTileMs)} ms`,
    'g next 100% tile (target <= 400 ms)': numbers.nextTileMs === null ? 'none' : `${Math.round(numbers.nextTileMs)} ms`,
  };
  for (const [type, description] of Object.entries(report)) testInfo.annotations.push({ type, description });
  console.log(`[v3-speed ${testInfo.project.name}]\n${Object.entries(report).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`);

  // Behaviour, asserted.
  expect(numbers.exactNoMasks.every(Number.isFinite), 'every change ended in an exact picture').toBe(true);
  expect(numbers.developsAfter, 'renders never develop the photo again').toBe(numbers.developsBefore);
  expect(numbers.proxyMs, 'a proxy came back').not.toBeNull();
  expect(numbers.focusCropMs, 'the camera-preview crop came back').not.toBeNull();
  expect(numbers.firstTileMs, 'a 100% tile came back').not.toBeNull();
  expect(numbers.nextTileMs, 'a second 100% tile came back').not.toBeNull();
  expect(errors, 'no uncaught page errors').toEqual([]);

  const dir = process.env.V3_SPEED_SHOTS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: join(dir, `engine-outputs-${testInfo.project.name}.png`) });
  }
});

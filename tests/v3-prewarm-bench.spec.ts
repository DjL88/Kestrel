import { test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { addAndTime, editOneAndTime, openV3 } from './bench/v3E2eFlow';

// Opt-in: pre-warm against cold, from the real V3 UI. Skipped unless INFLIGHT_PREWARM_RAW=<a RAW file> (the CC0 Z 8
// NEF: node scripts/fetch-raw-samples.mjs --raw-gate). For each run it adds the photo, waits the same idle time on
// Choose (INFLIGHT_PREWARM_IDLE_S, default 90: a person looking at the grid), then times Edit → first picture → sensor
// → Exact (tests/bench/v3E2eFlow.ts). "warm" has pre-warm on (the default), "cold" switches it off first. Not in CI.

const RAW = process.env.INFLIGHT_PREWARM_RAW ?? '';
const IDLE_MS = Number(process.env.INFLIGHT_PREWARM_IDLE_S ?? 90) * 1000;

test('pre-warm: Edit → Exact after pre-warm against cold', async ({ browser }, testInfo) => {
  test.skip(!RAW, 'set INFLIGHT_PREWARM_RAW to run');
  test.skip(testInfo.project.name === 'phone', 'desktop only');
  test.setTimeout(60 * 60_000);
  const rows = [];
  for (const mode of ['cold', 'warm'] as const) {
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.addInitScript((off) => { if (off) localStorage.setItem('inflight.v3.prewarm.v1', 'off'); }, mode === 'cold');
    await openV3(page);
    const imported = await addAndTime(page, [{ name: 'PREWARM_001.NEF', path: RAW }], 600_000);
    let sawPrewarm = false;
    const idleEnd = Date.now() + IDLE_MS;
    while (Date.now() < idleEnd) {
      const p = await page.evaluate(() => (window as unknown as { __inflightV3?: { engine: { snapshot(): { prewarm?: { done: number; total: number } } } } }).__inflightV3?.engine.snapshot().prewarm ?? null);
      if (p) sawPrewarm = true;
      await page.waitForTimeout(1_000);
    }
    const prewarmAtEdit = await page.evaluate(() => (window as unknown as { __inflightV3?: { engine: { snapshot(): { prewarm?: unknown; photos: { ready?: { develop: string } }[] } } } }).__inflightV3?.engine.snapshot() ?? null)
      .then((s) => ({ prewarm: s?.prewarm ?? null, develop: s?.photos[0]?.ready?.develop ?? null }));
    const edit = await editOneAndTime(page, 600_000);
    const row = { mode, idleS: IDLE_MS / 1000, allMeasuredMs: imported.allMeasuredMs, sawPrewarm, ...prewarmAtEdit, ...edit };
    rows.push(row);
    console.log(`PREWARM ${JSON.stringify(row)}`);
    await context.close();
  }
  writeFileSync(testInfo.outputPath('prewarm-bench.json'), JSON.stringify(rows, null, 2));
});

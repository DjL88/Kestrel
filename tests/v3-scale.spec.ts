import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * InFlight V3 on a large import: fast and steady, measured (@stress: runs alone in CI, after the other browser tests).
 *
 * A synthetic shoot (scripts/v3/scale-fixtures.mjs: JPEGs in scenes and 12 fps bursts with EXIF capture times, a few
 * copies of the synthetic RAW tests/fixtures/synthetic-z8.dng, and a few broken files) is added through V3's file
 * input in one go. Inside the page it records:
 *   - time to the first tile with its picture, from the input's change event;
 *   - time until every photo is measured (or found unreadable), and photos measured per second;
 *   - main-thread long tasks and frame gaps while importing;
 *   - peak JS heap of the page (the main thread; workers are not included);
 *   - grid scrolling smoothness with every photo shown (bursts unstacked), and blank tiles seen while scrolling;
 *   - time until tiers and groups are settled.
 * And it checks that nothing is lost or rejected: every file is one photo, measured or listed as unreadable with a
 * plain reason, and only the broken files are unreadable.
 *
 * V3_SCALE_COUNT=2000 for the full run (default 120 so CI stays quick), V3_SCALE_EDGE for the picture size (default
 * 1920, or 1024 for small runs), V3_SCALE_LABEL to name the results file (test-results/v3-scale-<label>.json).
 * Numbers are for the machine that ran them.
 */
const COUNT = Number(process.env.V3_SCALE_COUNT ?? 120);
const EDGE = Number(process.env.V3_SCALE_EDGE ?? (COUNT > 200 ? 1920 : 1024));
const RAWS = COUNT >= 1000 ? 6 : 2;
const BROKEN = COUNT >= 1000 ? 3 : 2;
const LABEL = process.env.V3_SCALE_LABEL ?? `${COUNT}`;

interface ShootFile { name: string; path: string; kind: 'jpeg' | 'raw' | 'broken-format' | 'broken-decode'; takenAt: number; scene: number; burst: number }
interface Manifest { count: number; width: number; height: number; scenes: number; bursts: number; files: ShootFile[] }

function shoot(): Manifest {
  const out = execFileSync(process.execPath, ['scripts/v3/scale-fixtures.mjs', '--count', String(COUNT), '--edge', String(EDGE), '--raws', String(RAWS), '--broken', String(BROKEN)], { encoding: 'utf8', timeout: 1_800_000 });
  const { dir } = JSON.parse(out.trim().split('\n').pop() as string) as { dir: string };
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
}

const pct = (values: number[], p: number) => {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};
const round = (value: number, places = 0) => Math.round(value * 10 ** places) / 10 ** places;

test.use({ launchOptions: { ...(process.env.KESTREL_CHROME_PATH ? { executablePath: process.env.KESTREL_CHROME_PATH } : {}), args: ['--enable-precise-memory-info'] } });

test(`V3 imports ${COUNT} photos fast and steadily, and loses none @stress`, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'A large import is measured once, on the desktop project.');
  test.setTimeout(600_000 + COUNT * 900);
  const manifest = shoot();
  expect(manifest.files).toHaveLength(COUNT);

  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  // In-page recorders, installed before the app starts.
  await page.addInitScript(() => {
    type Bench = {
      t0: number | null; firstTile: number | null; frames: number[]; longTasks: [number, number][]; heap: [number, number][];
      scrolling: boolean; scrollFrames: number[]; blankSeen: number; tileSeen: number;
    };
    const bench: Bench = { t0: null, firstTile: null, frames: [], longTasks: [], heap: [], scrolling: false, scrollFrames: [], blankSeen: 0, tileSeen: 0 };
    (window as unknown as { __bench: Bench }).__bench = bench;
    try {
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) bench.longTasks.push([entry.startTime, entry.duration]); })
        .observe({ type: 'longtask', buffered: true });
    } catch { /* no long-task timing */ }
    window.addEventListener('change', (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.getAttribute?.('data-testid') === 'v3-add-input' && bench.t0 === null) bench.t0 = performance.now();
    }, true);
    const memory = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
    setInterval(() => bench.heap.push([performance.now(), memory()]), 250);
    const frame = (now: number) => {
      if (bench.t0 !== null) bench.frames.push(now);
      if (bench.t0 !== null && bench.firstTile === null) {
        const img = document.querySelector<HTMLImageElement>('[data-testid="v3-tile"] img');
        if (img && img.complete && img.naturalWidth > 0) bench.firstTile = now;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  await page.getByTestId('v3-add-input').setInputFiles(manifest.files.map((file) => file.path));

  // Every photo measured or found unreadable, then tiers and groups settled.
  await page.waitForFunction(() => performance.getEntriesByName('v3:measured-all').length > 0, null, { timeout: 300_000 + COUNT * 600, polling: 500 });
  await page.waitForFunction(() => {
    const all = performance.getEntriesByName('v3:measured-all')[0];
    return !!all && performance.getEntriesByName('v3:grouped').some((entry) => entry.startTime >= all.startTime);
  }, null, { timeout: 60_000, polling: 100 });

  const importing = await page.evaluate(() => {
    const bench = (window as unknown as { __bench: { t0: number; firstTile: number | null; frames: number[]; longTasks: [number, number][]; heap: [number, number][] } }).__bench;
    const first = performance.getEntriesByName('v3:measured-first')[0]?.startTime ?? null;
    const all = performance.getEntriesByName('v3:measured-all')[0].startTime;
    const grouped = performance.getEntriesByName('v3:grouped').find((entry) => entry.startTime >= all) as PerformanceMark;
    const gaps: number[] = [];
    let maxGapAt = 0, maxGap = 0;
    for (let i = 1; i < bench.frames.length; i += 1) {
      if (bench.frames[i] > all) break;
      const gap = bench.frames[i] - bench.frames[i - 1];
      gaps.push(gap);
      if (gap > maxGap) { maxGap = gap; maxGapAt = bench.frames[i - 1] - bench.t0; }
    }
    const longTasks = bench.longTasks.filter(([start]) => start >= bench.t0 && start <= grouped.startTime);
    return {
      t0: bench.t0, firstTile: bench.firstTile, firstMeasured: first, measuredAll: all, grouped: grouped.startTime, summary: grouped.detail,
      gaps, maxGapAt, longTasks: longTasks.map(([, duration]) => duration),
      heapPeak: Math.max(0, ...bench.heap.map(([, bytes]) => bytes)),
      heapAfter: bench.heap[bench.heap.length - 1]?.[1] ?? 0,
    };
  });

  // Scrolling: every photo shown (bursts unstacked), the grid scrolled at a steady pace for five seconds.
  const stack = page.getByRole('checkbox', { name: /group bursts|bursts/i });
  if (await stack.isChecked().catch(() => false)) await stack.uncheck();
  await page.waitForTimeout(500);
  const scrolling = await page.evaluate(async () => {
    const grid = document.querySelector<HTMLElement>('.v3-grid');
    if (!grid) return null;
    const tilesInPage = document.querySelectorAll('[data-testid="v3-tile"]').length;
    const frames: number[] = [];
    let blank = 0, seen = 0, direction = 1;
    const view = grid.getBoundingClientRect();
    const end = performance.now() + 5_000;
    await new Promise<void>((resolve) => {
      const step = (now: number) => {
        frames.push(now);
        const max = grid.scrollHeight - grid.clientHeight;
        let next = grid.scrollTop + direction * 90;
        if (next >= max) { next = max; direction = -1; } else if (next <= 0) { next = 0; direction = 1; }
        grid.scrollTop = next;
        for (const tile of grid.querySelectorAll<HTMLElement>('[data-testid="v3-tile"]')) {
          const box = tile.getBoundingClientRect();
          if (box.bottom < view.top || box.top > view.bottom) continue;
          seen += 1;
          const img = tile.querySelector('img');
          if (!img || !img.complete || img.naturalWidth === 0) blank += 1;
        }
        if (now < end) requestAnimationFrame(step); else resolve();
      };
      requestAnimationFrame(step);
    });
    const gaps = frames.slice(1).map((t, i) => t - frames[i]);
    return { tilesInPage, gaps, blank, seen, maxScroll: grid.scrollHeight - grid.clientHeight };
  });

  const s = importing.summary as {
    total: number; measured: number; unreadable: { name: string; problem: string | null }[]; rejected: number;
    tiers: { best: number; good: number; review: number }; groups: number; scenes: number;
  };
  const measureSeconds = (importing.measuredAll - importing.t0) / 1000;
  const results = {
    label: LABEL, photos: COUNT, picture: `${manifest.width}x${manifest.height}`, raws: RAWS, broken: BROKEN,
    cores: await page.evaluate(() => navigator.hardwareConcurrency),
    firstTileMs: importing.firstTile === null ? null : round(importing.firstTile - importing.t0),
    firstMeasuredMs: importing.firstMeasured === null ? null : round(importing.firstMeasured - importing.t0),
    allMeasuredS: round(measureSeconds, 2),
    photosPerSecond: round(COUNT / measureSeconds, 1),
    tiersAndGroupsS: round((importing.grouped - importing.t0) / 1000, 2),
    groupsAfterLastMeasureMs: round(importing.grouped - importing.measuredAll),
    longTasks: { count: importing.longTasks.length, totalMs: round(importing.longTasks.reduce((a, b) => a + b, 0)), maxMs: round(Math.max(0, ...importing.longTasks)) },
    importFrames: { count: importing.gaps.length, p50Ms: round(pct(importing.gaps, 50), 1), p95Ms: round(pct(importing.gaps, 95), 1), maxMs: round(Math.max(0, ...importing.gaps)), maxStartsAtMs: round(importing.maxGapAt), over100ms: importing.gaps.filter((g) => g > 100).length },
    heapPeakMB: round(importing.heapPeak / 2 ** 20, 1),
    heapAfterImportMB: round(importing.heapAfter / 2 ** 20, 1),
    scroll: scrolling && {
      tilesInPage: scrolling.tilesInPage, frames: scrolling.gaps.length, p50Ms: round(pct(scrolling.gaps, 50), 1), p95Ms: round(pct(scrolling.gaps, 95), 1),
      maxMs: round(Math.max(0, ...scrolling.gaps)), over33ms: scrolling.gaps.filter((g) => g > 33.4).length,
      blankTileShare: scrolling.seen ? round(scrolling.blank / scrolling.seen, 3) : 0,
    },
    summary: { total: s.total, measured: s.measured, unreadable: s.unreadable, rejected: s.rejected, tiers: s.tiers, groups: s.groups, scenes: s.scenes },
  };
  mkdirSync('test-results', { recursive: true });
  writeFileSync(join('test-results', `v3-scale-${LABEL}.json`), JSON.stringify(results, null, 2));
  await testInfo.attach('v3-scale', { body: JSON.stringify(results, null, 2), contentType: 'application/json' });
  console.log(`[v3-scale] ${JSON.stringify(results)}`);

  // Nothing lost, nothing rejected, unreadable files named plainly, and only the broken ones.
  const broken = manifest.files.filter((file) => file.kind.startsWith('broken')).map((file) => file.name).sort();
  expect(s.total, 'every file is one photo').toBe(COUNT);
  expect(s.measured + s.unreadable.length, 'every photo measured or listed as unreadable').toBe(COUNT);
  expect(s.unreadable.map((u) => u.name).sort(), 'only the broken files are unreadable').toEqual(broken);
  for (const u of s.unreadable) expect(u.problem, `${u.name} says why`).toMatch(/^problem[A-Z]/);
  expect(s.rejected, 'nothing is auto-rejected').toBe(0);
  expect(s.tiers.best + s.tiers.good + s.tiers.review, 'every measured photo has a tier').toBe(s.measured);
  expect(s.groups, 'bursts are grouped').toBeLessThan(s.measured);
  expect(s.scenes, 'scenes are told apart').toBeGreaterThan(1);
  expect(scrolling?.tilesInPage ?? 0, 'the grid is windowed').toBeLessThan(200);
  expect(errors, 'no uncaught page errors').toEqual([]);
});

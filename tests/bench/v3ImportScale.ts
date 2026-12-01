import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { openV3 } from './v3E2eFlow';

/**
 * ROADMAP P0.2 at scale: add hundreds or thousands of files to the real `/v3.html` and time it, while a person keeps
 * using the screen (arrow keys and clicks on the grid), then reload half way through and check that every decision and
 * edit comes back on the same file and on no other. Driven by tests/bench/v3-e2e.bench.ts (`npm run bench:v3 -- --import 500,2000`).
 *
 * Files: half hard links of the one CC0 NEF, half drawn JPEGs (24 distinct pictures, linked to make up the count). Nothing
 * is uploaded; nothing is committed. In a browser V3 keeps decisions keyed by name, size and date (persistence.ts), so
 * "after a reload" means the person adds the same files again; the desktop app's relink by path (#2072) is not exercised here.
 */

export interface ImportScaleResult {
  files: number;
  raws: number;
  jpegs: number;
  firstTileMs: number | null;
  allTilesMs: number | null;
  allMeasuredMs: number | null;
  /** Input delay (handler start minus the event's time) of every key and pointer event sent during the import. */
  inputEvents: number;
  inputDelayP90Ms: number | null;
  inputDelayMaxMs: number | null;
  longTasksOver50: number;
  longestTaskMs: number | null;
  /** Resident memory of every browser process (page, workers, GPU), sampled each second: the peak. Null where `ps` is missing. */
  browserRssPeakMb: number | null;
  /** The page's JavaScript heap (main thread), sampled each second: the peak. */
  pageHeapPeakMb: number | null;
  reload?: ReloadResult;
}

export interface ReloadResult {
  /** Measured photos when the page was reloaded. */
  reloadedAt: number;
  decided: number;
  decisionsKept: number;
  rated: number;
  ratingsKept: number;
  editsAsked: number;
  editsKept: number;
  /** Photos that came back with a decision, rating or edit they were never given (a wrong file). */
  wrongFile: number;
  /** Same files added again → every photo back, measured. */
  allMeasuredAgainMs: number | null;
  /** Of those, how many came back with their kept measures instead of being measured again (measureCache.ts). */
  keptMeasures: number | null;
  /** Reopened once more, now that every photo was measured: same files added again → all measured, and how many were kept. */
  reopenAllMeasuredMs: number | null;
  reopenKeptMeasures: number | null;
}

/** The engine's own count of photos whose measures came back from an earlier session (the last `v3:measured-all` mark). */
async function keptFromMarks(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const marks = performance.getEntriesByName('v3:measured-all') as PerformanceMark[];
    const detail = marks.at(-1)?.detail as { kept?: unknown } | undefined;
    return typeof detail?.kept === 'number' ? detail.kept : null;
  });
}

/** Reload, add the same files again, and time until every one is measured. */
async function reopenAndMeasure(page: Page, paths: string[], timeoutMs: number): Promise<{ ms: number | null; kept: number | null }> {
  await page.reload();
  await openV3(page);
  const started = Date.now();
  await page.getByTestId('v3-add-input').setInputFiles(paths);
  while (Date.now() - started < timeoutMs) {
    const c = await counts(page);
    if (c.total === paths.length && c.measured === paths.length) {
      const ms = Date.now() - started;
      await page.waitForTimeout(300);
      return { ms, kept: await keptFromMarks(page) };
    }
    await page.waitForTimeout(250);
  }
  return { ms: null, kept: await keptFromMarks(page) };
}

/** N files: hard links of the NEF and of 24 drawn JPEGs, made once under `dir`. */
export async function scaleFiles(page: Page, dir: string, raw: string, n: number): Promise<{ paths: string[]; raws: number; jpegs: number }> {
  mkdirSync(dir, { recursive: true });
  const raws = Math.ceil(n / 2), jpegs = n - raws;
  const drawn = join(dir, 'drawn');
  mkdirSync(drawn, { recursive: true });
  const DISTINCT = 24;
  if (!existsSync(join(drawn, `D_${DISTINCT - 1}.jpg`))) {
    for (let k = 0; k < DISTINCT; k += 1) {
      const data = await page.evaluate(async (i) => {
        const canvas = document.createElement('canvas');
        canvas.width = 4000; canvas.height = 2667;
        const g = canvas.getContext('2d')!;
        const sky = g.createLinearGradient(0, 0, 0, 2667);
        sky.addColorStop(0, `hsl(${(i * 37) % 360} 40% 40%)`); sky.addColorStop(1, `hsl(${(i * 37 + 120) % 360} 30% 75%)`);
        g.fillStyle = sky; g.fillRect(0, 0, 4000, 2667);
        for (let y = 900; y < 1700; y += 8) for (let x = 1800 + i * 30; x < 2600 + i * 30; x += 8) { g.fillStyle = (x + y) % 16 ? '#f0e6d0' : '#101010'; g.fillRect(x, y, 8, 8); }
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let j = 0; j < bytes.length; j += 0x8000) s += String.fromCharCode(...bytes.subarray(j, j + 0x8000));
        return btoa(s);
      }, k);
      writeFileSync(join(drawn, `D_${k}.jpg`), Buffer.from(data, 'base64'));
    }
  }
  const link = (from: string, to: string) => { if (!existsSync(to)) { try { linkSync(from, to); } catch { copyFileSync(from, to); } } };
  const paths: string[] = [];
  // Interleaved, as a card from a shoot of RAW + JPEG might be read.
  for (let i = 0; i < n; i += 1) {
    const isRaw = i % 2 === 0;
    const name = join(dir, `SCALE_${String(i + 1).padStart(5, '0')}.${isRaw ? 'NEF' : 'jpg'}`);
    link(isRaw ? raw : join(drawn, `D_${i % DISTINCT}.jpg`), name);
    paths.push(name);
  }
  return { paths, raws, jpegs };
}

type Snap = { id: string; name: string; thumb: boolean; stage: string; decision: string | null; rating: number; exposure: number | null; status: string };
const snapshot = (page: Page): Promise<Snap[]> => page.evaluate(() => {
  const api = (window as unknown as { __inflightV3?: { engine: { snapshot(): { photos: { id: string; name: string; thumbUrl?: string | null; stage: string; decision: string | null; rating: number; edit: { status: string; recipe: { exposure?: number } | null } }[] } } } }).__inflightV3;
  return (api ? api.engine.snapshot().photos : []).map((p) => ({ id: p.id, name: p.name, thumb: !!p.thumbUrl, stage: p.stage, decision: p.decision, rating: p.rating, exposure: p.edit.recipe?.exposure ?? null, status: p.edit.status }));
});
const counts = (page: Page) => page.evaluate(() => {
  const api = (window as unknown as { __inflightV3?: { engine: { snapshot(): { photos: { thumbUrl?: string | null; stage: string }[] } } } }).__inflightV3;
  const photos = api ? api.engine.snapshot().photos : [];
  return { total: photos.length, thumbs: photos.filter((p) => p.thumbUrl).length, measured: photos.filter((p) => p.stage === 'measured' || p.stage === 'unreadable').length };
});

/** Every key and pointer event's input delay, and long tasks, from now on (the page's own clock). */
async function startProbe(page: Page) {
  await page.evaluate(() => {
    const probe = { delays: [] as number[], longTasks: [] as number[] };
    (window as unknown as { __scaleProbe: typeof probe }).__scaleProbe = probe;
    for (const type of ['keydown', 'pointerdown', 'click']) {
      window.addEventListener(type, (event) => { probe.delays.push(performance.now() - event.timeStamp); }, { capture: true });
    }
    try { new PerformanceObserver((list) => { for (const e of list.getEntries()) probe.longTasks.push(e.duration); }).observe({ type: 'longtask', buffered: false }); } catch { /* no long task timing */ }
  });
}
const readProbe = (page: Page) => page.evaluate(() => (window as unknown as { __scaleProbe?: { delays: number[]; longTasks: number[] } }).__scaleProbe ?? { delays: [], longTasks: [] });

/** Resident memory of the browser's processes, in MB (best effort: `ps` on Linux and macOS). */
function browserRssMb(): number | null {
  if (process.platform === 'win32') return null;
  try {
    const out = execFileSync('ps', ['-A', '-o', 'rss=,comm='], { encoding: 'utf8' });
    let kb = 0;
    for (const line of out.split('\n')) {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (m && /chrom|headless_shell/i.test(m[2])) kb += Number(m[1]);
    }
    return Math.round(kb / 1024);
  } catch { return null; }
}

/** A person using the screen while the import runs: arrow keys through the grid, a click on a tile now and then. */
function startPerson(page: Page) {
  let stop = false;
  const done = (async () => {
    let n = 0;
    while (!stop) {
      try {
        const tile = page.getByTestId('v3-tile').first();
        if (n % 8 === 0 && await tile.count()) await tile.click({ timeout: 2_000 });
        else await page.keyboard.press(n % 2 ? 'ArrowRight' : 'ArrowLeft');
      } catch { /* the grid moved: try again */ }
      n += 1;
      await page.waitForTimeout(250);
    }
  })();
  return async () => { stop = true; await done; };
}

const p90 = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))]);
};

/**
 * Add `paths`, time first tile / all tiles / all measured while a person uses the screen; with `reloadAt` (a fraction),
 * decide and edit some measured photos, reload at that point, add the same files again and check what came back.
 */
export async function importScale(page: Page, paths: string[], raws: number, { timeoutMs, reloadAt }: { timeoutMs: number; reloadAt?: number }): Promise<ImportScaleResult> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  let rssPeak: number | null = null, heapPeak: number | null = null;
  const sampler = setInterval(() => {
    const rss = browserRssMb();
    if (rss !== null) rssPeak = Math.max(rssPeak ?? 0, rss);
    void cdp.send('Performance.getMetrics').then(({ metrics }) => {
      const heap = metrics.find((m) => m.name === 'JSHeapUsedSize')?.value;
      if (heap) heapPeak = Math.max(heapPeak ?? 0, Math.round(heap / 1e6));
    }).catch(() => undefined);
  }, 1_000);

  const n = paths.length;
  const poll = n > 200 ? 500 : 100;
  await startProbe(page);
  const start = Date.now();
  await page.getByTestId('v3-add-input').setInputFiles(paths);
  const stopPerson = startPerson(page);
  let firstTileMs: number | null = null, allTilesMs: number | null = null, allMeasuredMs: number | null = null;
  let reloadResult: ReloadResult | undefined;
  try {
    while (Date.now() - start < timeoutMs) {
      const c = await counts(page);
      const t = Date.now() - start;
      if (firstTileMs === null && c.thumbs > 0) firstTileMs = t;
      if (allTilesMs === null && c.total === n && c.thumbs === n) allTilesMs = t;
      if (allMeasuredMs === null && c.total === n && c.measured === n) { allMeasuredMs = t; break; }
      if (reloadAt !== undefined && !reloadResult && c.measured >= Math.floor(n * reloadAt)) break;
      await page.waitForTimeout(poll);
    }
  } finally {
    await stopPerson();
  }
  const probe = await readProbe(page);

  if (reloadAt !== undefined && allMeasuredMs === null) reloadResult = await reloadAndCheck(page, paths, timeoutMs);
  clearInterval(sampler);
  await cdp.detach().catch(() => undefined);

  return {
    files: n, raws, jpegs: n - raws, firstTileMs, allTilesMs, allMeasuredMs,
    inputEvents: probe.delays.length, inputDelayP90Ms: p90(probe.delays), inputDelayMaxMs: probe.delays.length ? Math.round(Math.max(...probe.delays)) : null,
    longTasksOver50: probe.longTasks.filter((d) => d > 50).length, longestTaskMs: probe.longTasks.length ? Math.round(Math.max(...probe.longTasks)) : null,
    browserRssPeakMb: rssPeak, pageHeapPeakMb: heapPeak, ...(reloadResult ? { reload: reloadResult } : {}),
  };
}

/** Half way through: decide 12 photos, rate 4, edit 2 JPEGs; reload; add the same files again; check every one by name. */
async function reloadAndCheck(page: Page, paths: string[], timeoutMs: number): Promise<ReloadResult> {
  const before = (await snapshot(page)).filter((p) => p.stage === 'measured');
  const chosen = before.filter((_, i) => i % Math.max(1, Math.floor(before.length / 12)) === 0).slice(0, 12);
  const expected = new Map<string, { decision: string | null; rating: number; exposure: number | null }>();
  const jpegsToEdit = before.filter((p) => /\.jpg$/i.test(p.name)).slice(-2);
  await page.evaluate(({ chosen, jpegs }) => {
    const { engine } = (window as unknown as { __inflightV3: { engine: { setDecision(id: string, d: string): void; setRating(id: string, r: number): void; editNow(id: string): void } } }).__inflightV3;
    chosen.forEach((p, i) => { engine.setDecision(p.id, i % 2 ? 'reject' : 'keep'); if (i % 3 === 0) engine.setRating(p.id, 1 + (i % 5)); });
    for (const p of jpegs) engine.editNow(p.id);
  }, { chosen: chosen.map((p) => ({ id: p.id })), jpegs: jpegsToEdit.map((p) => ({ id: p.id })) });
  chosen.forEach((p, i) => expected.set(p.name, { decision: i % 2 ? 'reject' : 'keep', rating: i % 3 === 0 ? 1 + (i % 5) : 0, exposure: null }));
  // The two JPEG edits: wait until each can take a hand change, then set exposure to a value Auto would not pick.
  let editsAsked = 0;
  for (const [k, p] of jpegsToEdit.entries()) {
    const ok = await page.waitForFunction((id) => {
      const api = (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: { id: string; edit: { status: string } }[] } } } }).__inflightV3;
      const s = api.engine.snapshot().photos.find((x) => x.id === id)?.edit.status;
      return s === 'ready' || s === 'left-as-shot' || s === 'failed';
    }, p.id, { timeout: 180_000, polling: 500 }).then(() => true, () => false);
    if (!ok) continue;
    const exposure = 0.37 + k * 0.11;
    await page.evaluate(({ id, exposure }) => (window as unknown as { __inflightV3: { engine: { updateRecipe(id: string, patch: { exposure: number }): void } } }).__inflightV3.engine.updateRecipe(id, { exposure }), { id: p.id, exposure });
    const prior = expected.get(p.name);
    expected.set(p.name, { decision: prior?.decision ?? null, rating: prior?.rating ?? 0, exposure });
    editsAsked += 1;
  }
  await page.waitForTimeout(1_500); // the store writes after 400 ms (persistence.ts)
  const reloadedAt = (await counts(page)).measured;

  await page.reload();
  await openV3(page);
  const again = Date.now();
  await page.getByTestId('v3-add-input').setInputFiles(paths);
  let allMeasuredAgainMs: number | null = null;
  while (Date.now() - again < timeoutMs) {
    const c = await counts(page);
    if (c.total === paths.length && c.measured === paths.length) { allMeasuredAgainMs = Date.now() - again; break; }
    await page.waitForTimeout(500);
  }
  const keptMeasures = await keptFromMarks(page);
  await page.waitForTimeout(1_000);
  const after = await snapshot(page);
  const editValues = [...expected.values()].map((e) => e.exposure).filter((v): v is number => v !== null);
  let decisionsKept = 0, ratingsKept = 0, editsKept = 0, wrongFile = 0;
  for (const p of after) {
    const want = expected.get(p.name);
    if (!want) {
      if (p.decision !== null || p.rating !== 0 || (p.exposure !== null && editValues.some((v) => Math.abs(p.exposure! - v) < 1e-6))) wrongFile += 1;
      continue;
    }
    if (want.decision && p.decision === want.decision) decisionsKept += 1;
    if (want.rating && p.rating === want.rating) ratingsKept += 1;
    if (want.exposure !== null && p.exposure !== null && Math.abs(p.exposure - want.exposure) < 1e-6) editsKept += 1;
  }
  const decided = [...expected.values()].filter((e) => e.decision).length;
  const rated = [...expected.values()].filter((e) => e.rating).length;
  // Every photo is measured now and its measures kept: a reopened shoot should be back at once.
  await page.waitForTimeout(1_500); // the measures are written after 500 ms (measureCache.ts)
  const reopen = await reopenAndMeasure(page, paths, timeoutMs);
  return {
    reloadedAt, decided, decisionsKept, rated, ratingsKept, editsAsked, editsKept, wrongFile, allMeasuredAgainMs, keptMeasures,
    reopenAllMeasuredMs: reopen.ms, reopenKeptMeasures: reopen.kept,
  };
}

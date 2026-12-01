import { test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { addAndTime, batchExportAndTime, editOneAndTime, engineMarks, machine, openV3, type BenchFile } from './v3E2eFlow';
import { importScale, scaleFiles } from './v3ImportScale';
import { cullAndTime, dragExposureAndTime, memorySample } from './v3Measures';

// The full end-to-end V3 benchmark. Run it through `npm run bench:v3` (scripts/bench-v3-e2e.mjs), which builds the app,
// serves it, makes the file copies and passes these in the environment:
//   BENCH_FILES   JSON list of file paths (copies of one CC0 NEF, never the owner's photos)
//   BENCH_COUNTS  import sizes, e.g. "1,8,24"
//   BENCH_BATCH   batch export size, e.g. 8 (0 skips it)
//   BENCH_OUT     where the JSON result goes
//   BENCH_IMPORT  import-scale sizes, e.g. "500,2000" (ROADMAP P0.2); BENCH_RAW the NEF to link, BENCH_SCALE_DIR where the links go
//   BENCH_RELOAD  "0.5": in the largest import, reload when half is measured and check every decision and edit came back
// Numbers are reported, never enforced: a slow machine gives slow numbers.

const files: string[] = JSON.parse(process.env.BENCH_FILES ?? '[]');
const imports = (process.env.BENCH_IMPORT ?? '').split(',').map(Number).filter((n) => n > 0);
const counts = (process.env.BENCH_COUNTS ?? '1').split(',').map(Number).filter((n) => n > 0);
const batch = Number(process.env.BENCH_BATCH ?? 0);
const out = process.env.BENCH_OUT ?? 'bench-v3/result.json';
const step = Number(process.env.BENCH_STEP_TIMEOUT_MS ?? 600_000);
const pick = (n: number): BenchFile[] => files.slice(0, n).map((path) => ({ name: basename(path), path }));

test.describe.configure({ mode: 'serial' });
const result: Record<string, unknown> = { startedAt: new Date().toISOString(), counts, batch, files: files.length };
const save = () => { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(result, null, 2)); };

test('import sizes, then one photo end to end', async ({ browser, page }) => {
  test.setTimeout(0);
  test.skip(!files.length || !counts.length, 'BENCH_FILES or BENCH_COUNTS not set: run npm run bench:v3');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openV3(page);
  result.machine = await machine(browser, page);
  const imports = [];
  for (const n of counts) {
    if (n > files.length) continue;
    const fresh = n === counts[0] ? page : await browser.newPage();
    if (fresh !== page) { fresh.on('pageerror', (e) => errors.push(e.message)); await openV3(fresh); }
    const times = await addAndTime(fresh, pick(n), step);
    imports.push(times);
    console.log(`[bench] import ${n}: ${JSON.stringify(times)}`);
    if (n === 1) {
      // Memory at Fit, at 100% and after the save; the Exposure drag back at Fit, before the save (so the numbers above
      // it are the same steps as before this measure existed; the saved file carries the drag's exposure).
      const memory: unknown[] = [];
      result.one = await editOneAndTime(fresh, step, {
        at: async (stage) => {
          if (stage === 'before-export') {
            result.drag = await dragExposureAndTime(fresh, step).catch((e: Error) => ({ error: e.message.split('\n')[0] }));
            console.log(`[bench] slider drag: ${JSON.stringify(result.drag)}`);
          } else {
            memory.push(await memorySample(fresh, stage === 'fit' ? 'Fit' : stage === '100%' ? '100%' : 'after save'));
          }
          result.memory = memory; save();
        },
      });
      console.log(`[bench] one photo: ${JSON.stringify(result.one)}`);
      result.oneMarks = await engineMarks(fresh);
    }
    // Culling: the arrow key → the next photo's picture painted, on the first import with more than one photo.
    if (n > 1 && !result.cull) {
      result.cull = await cullAndTime(fresh, Math.min(n - 1, 10)).catch((e: Error) => ({ error: e.message.split('\n')[0] }));
      console.log(`[bench] culling: ${JSON.stringify(result.cull)}`);
    }
    if (fresh !== page) await fresh.close();
    result.imports = imports; save();
  }
  result.errors = errors; save();
});

test('batch export', async ({ browser }) => {
  test.setTimeout(0);
  test.skip(!files.length || batch < 1, 'no batch asked for');
  const page = await browser.newPage();
  await openV3(page);
  await addAndTime(page, pick(batch), step);
  result.batch = await batchExportAndTime(page, batch, step * 3);
  console.log(`[bench] batch: ${JSON.stringify(result.batch)}`);
  result.batchMarks = await engineMarks(page);
  result.finishedAt = new Date().toISOString();
  save();
});

test('import scale: hundreds or thousands of files, the screen kept usable, a reload half way', async ({ browser }) => {
  test.setTimeout(0);
  test.skip(!imports.length, 'no --import asked for');
  const raw = process.env.BENCH_RAW!;
  const dir = process.env.BENCH_SCALE_DIR!;
  const reloadAt = process.env.BENCH_RELOAD ? Number(process.env.BENCH_RELOAD) : undefined;
  const results = [];
  for (const [i, n] of imports.entries()) {
    // A fresh browser context per size: its own storage, so the reload check starts from nothing.
    const context = await browser.newContext();
    const page = await context.newPage();
    await openV3(page);
    if (!result.machine) result.machine = await machine(browser, page);
    const { paths, raws } = await scaleFiles(page, dir, raw, n);
    const scale = await importScale(page, paths, raws, { timeoutMs: step * 6 });
    console.log(`[bench] import scale ${n}: ${JSON.stringify(scale)}`);
    results.push(scale);
    result.importScale = results; save();
    await context.close();
    // The largest size again, reloaded part way (its own context and storage), so its timings above stay whole.
    if (reloadAt !== undefined && i === imports.length - 1) {
      const again = await browser.newContext();
      const reloadPage = await again.newPage();
      await openV3(reloadPage);
      const reloaded = await importScale(reloadPage, paths, raws, { timeoutMs: step * 6, reloadAt });
      console.log(`[bench] import reload ${n}: ${JSON.stringify(reloaded.reload)}`);
      result.importReload = { files: n, ...reloaded.reload }; save();
      await again.close();
    }
  }
});

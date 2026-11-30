import { test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { addAndTime, batchExportAndTime, editOneAndTime, engineMarks, machine, openV3, type BenchFile } from './v3E2eFlow';

// The full end-to-end V3 benchmark. Run it through `npm run bench:v3` (scripts/bench-v3-e2e.mjs), which builds the app,
// serves it, makes the file copies and passes these in the environment:
//   BENCH_FILES   JSON list of file paths (copies of one CC0 NEF, never the owner's photos)
//   BENCH_COUNTS  import sizes, e.g. "1,8,24"
//   BENCH_BATCH   batch export size, e.g. 8 (0 skips it)
//   BENCH_OUT     where the JSON result goes
// Numbers are reported, never enforced: a slow machine gives slow numbers.

const files: string[] = JSON.parse(process.env.BENCH_FILES ?? '[]');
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
  test.skip(!files.length, 'BENCH_FILES not set: run npm run bench:v3');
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
      result.one = await editOneAndTime(fresh, step);
      console.log(`[bench] one photo: ${JSON.stringify(result.one)}`);
      result.oneMarks = await engineMarks(fresh);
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

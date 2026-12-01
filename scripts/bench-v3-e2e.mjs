#!/usr/bin/env node
/**
 * End-to-end speed benchmark for InFlight V3 (`/v3.html`), driving the real UI in Chromium through Playwright.
 *
 *   npm run bench:v3                                   this checkout: build, serve, run 1/8/24 files and a batch of 8
 *   npm run bench:v3 -- --counts 1 --batch 0           quick: one photo end to end only
 *   npm run bench:v3 -- --compare origin/main HEAD     two commits side by side (git worktrees, built separately)
 *   npm run bench:v3 -- --no-build --base-url http://127.0.0.1:4173   time an app that is already served
 *   npm run bench:v3 -- --headed --channel chrome      watch it, in installed Chrome rather than Playwright's Chromium
 *   npm run bench:v3 -- --import 500,2000 --reload 0.5 import scale (ROADMAP P0.2): half NEF links, half drawn JPEGs; arrow keys
 *                                                      and clicks throughout; reload when half of the largest is measured
 *                                                      and check every decision and edit came back on the same file
 *
 * The photo is the CC0 Nikon Z 8 lossless NEF from raw.pixls.us (`node scripts/fetch-raw-samples.mjs --raw-gate`), or any
 * file passed with --raw. Batches use hard links (or copies) of that one file under bench-v3/files: nothing is
 * uploaded and nothing is committed. Results go to bench-v3/<label>.json and bench-v3/<label>.md (gitignored).
 *
 * Every number is wall-clock from the person's action to the state on screen. They are reported, never enforced.
 */
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { memoryCell } from './bench-v3-measures.mjs';

// fileURLToPath, not URL.pathname: on Windows the pathname is /E:/... and resolve() turned it into E:\E:\...
const root = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback; };

const raw = resolve(opt('raw', join(root, 'raw-samples/Nikon_Z8_raw_14_bit_lossless_compression.NEF')));
const imports = opt('import', '').split(',').map(Number).filter((n) => n > 0);
// With --import alone, only the import-scale run (add --counts or --batch for the rest).
const counts = opt('counts', imports.length ? '' : '1,8,24').split(',').map(Number).filter((n) => n > 0);
const batch = Number(opt('batch', imports.length ? '0' : '8'));
const reload = opt('reload', imports.length ? '0.5' : '');
const outDir = resolve(opt('out', join(root, 'bench-v3')));
const compareAt = argv.indexOf('--compare');
const compare = compareAt >= 0 ? [argv[compareAt + 1], argv[compareAt + 2]] : null;

if (flag('help')) { console.log(readFileSync(new URL(import.meta.url)).toString().split('*/')[0]); process.exit(0); }
if (!existsSync(raw)) {
  console.error(`No photo at ${raw}.\nFetch the CC0 Z 8 file first: node scripts/fetch-raw-samples.mjs --raw-gate (or pass --raw <file>).`);
  process.exit(2);
}

/** Hard links (copies across drives) of the one photo, so a batch is N distinct files of the same size. */
function makeFiles(n) {
  const dir = join(outDir, 'files');
  mkdirSync(dir, { recursive: true });
  const ext = raw.split('.').pop();
  return Array.from({ length: n }, (_, i) => {
    const target = join(dir, `BENCH_${String(i + 1).padStart(3, '0')}.${ext}`);
    if (!existsSync(target)) { try { linkSync(raw, target); } catch { copyFileSync(raw, target); } }
    return target;
  });
}

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (cmd, args, cwd, env = {}) => { const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' }); if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.status}) in ${cwd}`); };
/** Playwright exits non-zero when a step fails; the steps before it are still in the JSON, so report those. */
const runSoft = (cmd, args, cwd, env = {}) => { const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' }); if (r.status !== 0) console.warn(`(a step failed: ${cmd} ${args.slice(0, 2).join(' ')} exited ${r.status}; partial results follow)`); };
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

async function serve(cwd) {
  const port = await freePort();
  const child = spawn(npx, ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd, stdio: 'ignore', shell: process.platform === 'win32' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${url}/v3.html`)).ok) return { url, stop: () => child.kill() }; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error(`vite preview did not start in ${cwd}`);
}

/** Build (unless told not to), serve and time one checkout. */
async function benchCheckout(cwd, label) {
  const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  const baseUrl = opt('base-url', null);
  if (!baseUrl && !flag('no-build')) run(npm, ['run', 'build'], cwd);
  const server = baseUrl ? { url: baseUrl, stop: () => {} } : await serve(cwd);
  const files = makeFiles(Math.max(...counts, batch, 0));
  const json = join(outDir, `${label}.json`);
  rmSync(json, { force: true });
  try {
    runSoft(npx, ['playwright', 'test', '-c', join(root, 'playwright.bench.config.ts')], root, {
      BENCH_BASE_URL: server.url, BENCH_FILES: JSON.stringify(files), BENCH_COUNTS: counts.join(','), BENCH_BATCH: String(batch), BENCH_OUT: json,
      BENCH_IMPORT: imports.join(','), BENCH_RELOAD: reload, BENCH_RAW: raw, BENCH_SCALE_DIR: join(outDir, 'scale'),
      BENCH_HEADED: flag('headed') ? '1' : '', BENCH_CHANNEL: opt('channel', ''),
    });
  } finally { server.stop(); }
  const result = existsSync(json) ? JSON.parse(readFileSync(json, 'utf8')) : { failed: true };
  result.commit = commit; result.label = label; result.photo = raw.split(/[\\/]/).pop();
  writeFileSync(json, JSON.stringify(result, null, 2));
  return result;
}

/** A clean checkout of `ref` in a worktree; node_modules shared when the lockfile matches, else installed. */
function worktree(ref) {
  const sha = git('rev-parse', ref);
  // Outside the checkout, so its TypeScript and Vite never see a second copy of the sources.
  const dir = join(tmpdir(), 'kestrel-bench-v3', sha.slice(0, 12));
  if (!existsSync(dir)) git('worktree', 'add', '--detach', dir, sha);
  if (!existsSync(join(dir, 'node_modules'))) {
    const same = readFileSync(join(dir, 'package-lock.json'), 'utf8') === readFileSync(join(root, 'package-lock.json'), 'utf8');
    if (same) symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
    else run(npm, ['ci'], dir);
  }
  return dir;
}

const s = (ms) => (ms === null || ms === undefined ? '—' : `${(ms / 1000).toFixed(1)} s`);
const mb = (b) => (b ? `${(b / 1e6).toFixed(1)} MB` : '—');

/** Rows: [step, value per result]. */
function rows(r) {
  const out = [];
  for (const imp of r.imports ?? []) {
    out.push([`Add ${imp.files} → first tile`, s(imp.firstTileMs)]);
    out.push([`Add ${imp.files} → all tiles`, s(imp.allTilesMs)]);
    out.push([`Add ${imp.files} → all measured`, s(imp.allMeasuredMs)]);
  }
  const one = r.one;
  if (one) {
    out.push(['Edit → first picture', `${s(one.firstPictureMs)}${one.firstPictureSource ? ` (${one.firstPictureSource})` : ''}`]);
    out.push(['Edit → from the sensor', `${s(one.sensorMs)}${one.sensorSource ? ` (${one.sensorSource})` : ''}`]);
    out.push(['Edit → Exact RAW', `${s(one.exactRawMs)}${one.exactSource ? ` (${one.exactSource})` : ''}`]);
    out.push(['100% → detail done', `${s(one.detailMs)}${one.detailTiles ? ` (${one.detailTiles} tiles)` : ''}`]);
    const d = r.drag;
    if (d?.error) out.push(['Exposure drag at Fit', `not measured: ${d.error}`]);
    else if (d) {
      out.push(['Exposure drag at Fit: handling per input event p50 / p90 / max', `${d.handlingP50Ms ?? '—'} / ${d.handlingP90Ms ?? '—'} / ${d.handlingMaxMs ?? '—'} ms over ${d.inputEvents} events in ${s(d.dragMs)}`]);
      out.push(['Exposure drag: browser frames / picture redraws while held', `${d.browserFrames} (${d.framesPerSecond} a second) / ${d.pictureDrafts}${d.gpu ? `; GPU: ${d.gpu}` : ''}`]);
      out.push(['Exposure drag: let go → Exact', s(d.exactAfterReleaseMs)]);
      const j = d.jobsDuringDrag ?? {};
      out.push(['Exposure drag: jobs while held (develop, exact, analyse, detail)', `${d.anyJobDuringDrag ? 'yes' : 'none'} (${j.develop ?? 0}, ${j.exact ?? 0}, ${j.analyse ?? 0}, ${j.detail ?? 0})`]);
    }
    for (const m of r.memory ?? []) out.push([`Memory at ${m.stage}`, memoryCell(m)]);
    out.push(['Save this photo (full size)', `${s(one.exportMs)} · ${one.exportFiles} file(s), ${mb(one.exportBytes)}${one.exportSha256 ? `, sha ${one.exportSha256}` : ''}`]);
  }
  const c = r.cull;
  if (c?.error) out.push(['Choose: arrow → next photo painted', `not measured: ${c.error}`]);
  else if (c) {
    const ms = (v) => (v === null || v === undefined ? '—' : `${v} ms`);
    out.push(['Choose: arrow → next photo painted, median / p90 / max', `${ms(c.medianMs)} / ${ms(c.p90Ms)} / ${ms(c.maxMs)} (${c.painted} of ${c.presses} keys; ${Object.entries(c.views).map(([k, v]) => `${k} ${v}`).join(', ')})`]);
  }
  for (const sc of r.importScale ?? []) {
    const n = `${sc.files} files (${sc.raws} NEF, ${sc.jpegs} JPEG)`;
    out.push([`Import ${n} → first tile`, s(sc.firstTileMs)]);
    out.push([`Import ${sc.files} → all tiles`, s(sc.allTilesMs)]);
    out.push([`Import ${sc.files} → all measured`, s(sc.allMeasuredMs)]);
    out.push([`Import ${sc.files}: input delay p90 / max`, sc.inputEvents ? `${sc.inputDelayP90Ms} / ${sc.inputDelayMaxMs} ms over ${sc.inputEvents} key and pointer events` : '—']);
    out.push([`Import ${sc.files}: long tasks over 50 ms`, `${sc.longTasksOver50}, longest ${sc.longestTaskMs ?? '—'} ms`]);
    out.push([`Import ${sc.files}: memory peak`, `browser ${sc.browserRssPeakMb ?? '—'} MB, page heap ${sc.pageHeapPeakMb ?? '—'} MB`]);
  }
  const rl = r.importReload;
  if (rl) {
    out.push([`Reload at ${rl.reloadedAt} of ${rl.files} measured, same files added again → all measured`, s(rl.allMeasuredAgainMs)]);
    if (rl.keptMeasures !== undefined) out.push(['Reload: measures kept from before (not measured again)', `${rl.keptMeasures ?? '?'} of ${rl.files}`]);
    if (rl.reopenAllMeasuredMs !== undefined) out.push([`Reopen with all ${rl.files} measured before, same files added again → all measured`, `${s(rl.reopenAllMeasuredMs)} (kept ${rl.reopenKeptMeasures ?? '?'})`]);
    out.push(['Reload: decisions / ratings / edits back', `${rl.decisionsKept}/${rl.decided} · ${rl.ratingsKept}/${rl.rated} · ${rl.editsKept}/${rl.editsAsked}; on a wrong file: ${rl.wrongFile}`]);
  }
  const b = r.batch;
  if (b) {
    out.push([`Edit ${b.files} → all ready in Share`, s(b.allReadyMs)]);
    out.push([`Save ${b.files} (batch)`, `${s(b.exportMs)} · ${b.exportFiles} file(s), ${mb(b.exportBytes)}${b.exportSha256 ? `, sha ${b.exportSha256}` : ''}`]);
  }
  return out;
}

function machineLine(r) {
  const m = r.machine ?? {};
  return `${m.cpu ?? '?'} · ${m.cores ?? '?'} cores (browser sees ${m.pageCores ?? '?'}) · ${m.ramGb ?? '?'} GB · ${m.platform ?? '?'} · ${m.browser ?? '?'}`;
}

function markdown(results) {
  const lines = [`### V3 end-to-end benchmark`, '', `Photo: \`${results[0].photo}\` (copies for batches). Machine: ${machineLine(results[0])}.`, ''];
  const header = ['Step', ...results.map((r) => `${r.label} \`${r.commit}\``)];
  lines.push(`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`);
  const all = results.map((r) => new Map(rows(r)));
  const steps = [...new Set(results.flatMap((r) => rows(r).map(([k]) => k)))];
  for (const step of steps) lines.push(`| ${step} | ${all.map((m) => m.get(step) ?? '—').join(' | ')} |`);
  const errors = results.flatMap((r) => (r.errors ?? []).map((e) => `${r.label}: ${e}`));
  if (errors.length) lines.push('', `Page errors: ${errors.slice(0, 5).join('; ')}`);
  return lines.join('\n');
}

mkdirSync(outDir, { recursive: true });
let results;
if (compare) {
  if (!compare[0] || !compare[1]) { console.error('--compare needs two refs, e.g. --compare origin/main HEAD'); process.exit(2); }
  results = [];
  for (const [i, ref] of compare.entries()) results.push(await benchCheckout(worktree(ref), `${i ? 'B' : 'A'}-${ref.replace(/[^\w.-]+/g, '_')}`));
} else {
  results = [await benchCheckout(root, opt('label', 'this'))];
}
const md = markdown(results);
const mdPath = join(outDir, `${results.map((r) => r.label).join('-vs-')}.md`);
writeFileSync(mdPath, `${md}\n`);
console.log(`\n${md}\n\nWritten: ${mdPath}`);

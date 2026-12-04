#!/usr/bin/env node
/**
 * The InFlight V3 speed benchmark in the REAL desktop app (Tauri), not a browser: import scale, the screen kept usable,
 * memory, quit and reopen (projects relink their files by path), and a save of 8 with the native develop.
 *
 *   npm run desktop:build                      (an optimised build of this checkout; or pass --app <path to the binary>)
 *   npm run bench:desktop -- --import 500,2000 --save 8
 *   npm run bench:desktop -- --import 0 --save 0 --detail 8 --app "<installed InFlight executable>"
 * Detail uses a fresh profile and measures first painted 1:1 tile, full viewport and edit batch counts.
 * A batch may finish before zoom on a fast machine; the report shows whether there was actual overlap.
 *
 * How it drives the app: `tauri-driver` (cargo install tauri-driver --locked) starts the app under WebDriver
 * (WebKitWebDriver on Linux, msedgedriver on Windows; macOS has no WebDriver for its web view, so this does not run
 * there). Adding a folder and choosing where to save open the system's own dialogs, which WebDriver cannot reach:
 *   - Linux (X11 or Xvfb, with xdotool): the dialog is answered as a person would (Ctrl+L, the folder, Enter).
 *   - Windows: the script says which folder to choose and waits for you (--manual-dialogs is then the default).
 * The photos are the CC0 Nikon Z 8 NEF (node scripts/fetch-raw-samples.mjs --raw-gate) and drawn JPEGs, hard-linked
 * under bench-v3/desktop (gitignored). Nothing is uploaded, nothing is committed, originals are only read.
 *
 * Every number is wall-clock from the action to the state in the app (read through V3's `?v3speed=1` engine handle,
 * which only reads). Reported, never enforced.
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, linkSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { platform, cpus, totalmem, release, arch } from 'node:os';
import { fileURLToPath } from 'node:url';
import { measureDesktopDetail } from './bench-desktop-detail.mjs';
import { startDesktopBatchExport } from './bench-desktop-export.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback; };
const flag = (name) => argv.includes(`--${name}`);
const exe = platform() === 'win32' ? 'InFlight.exe' : 'InFlight';
const app = resolve(opt('app', join(root, 'src-tauri', 'target', 'release', exe)));
const raw = resolve(opt('raw', join(root, 'raw-samples', 'Nikon_Z8_raw_14_bit_lossless_compression.NEF')));
const imports = opt('import', '500,2000').split(',').map(Number).filter((n) => n > 0);
const saveCount = Number(opt('save', '8'));
const detailCount = Number(opt('detail', '0'));
if (!Number.isInteger(detailCount) || (detailCount !== 0 && (detailCount < 2 || detailCount > 20))) {
  console.error('--detail expects 2 to 20 photos, or 0 to skip.');
  process.exit(2);
}
const outDir = resolve(opt('out', join(root, 'bench-v3')));
const manualDialogs = flag('manual-dialogs') || platform() === 'win32';
const port = Number(opt('port', '4444'));

if (platform() === 'darwin') { console.error('macOS has no WebDriver for the app\'s web view (tauri-driver supports Linux and Windows). Run this on the Windows laptop or Linux.'); process.exit(2); }
for (const [what, path] of [['the app', app], ['the photo', raw]]) {
  if (!existsSync(path)) { console.error(`No ${what} at ${path}. Build it (npm run desktop:build) / fetch it (node scripts/fetch-raw-samples.mjs --raw-gate), or pass --app / --raw.`); process.exit(2); }
}

// ---------------------------------------------------------------- WebDriver (plain HTTP: no extra dependency)
const base = `http://127.0.0.1:${port}`;
async function wd(method, path, body) {
  const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await response.json().catch(() => ({}));
  if (!response.ok || json?.value?.error) throw new Error(`WebDriver ${method} ${path}: ${json?.value?.message ?? response.status}`);
  return json.value;
}
let session = null;
const s = (path) => `/session/${session}${path}`;
const run = (script, args = []) => wd('POST', s('/execute/sync'), { script, args });
const runAsync = (script, args = []) => wd('POST', s('/execute/async'), { script, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Each scenario runs with its own app data (a fresh profile), kept across its own quit and reopen, so nothing one run
 * decided or added carries into the next. Linux: XDG_DATA_HOME / XDG_CONFIG_HOME / XDG_CACHE_HOME; Windows: APPDATA
 * and LOCALAPPDATA (the app's data and its WebView2 profile live under them). Never the person's own profile.
 */
function profileEnv(name) {
  const dir = join(outDir, 'desktop', 'profiles', `${name}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  // Windows apps find their folders through the system (Known Folders), which may ignore APPDATA/LOCALAPPDATA; WebView2,
  // which holds V3's stored decisions, honours WEBVIEW2_USER_DATA_FOLDER. Run-tagged file names (RUN below) keep a run
  // apart from every other even where the profile is shared.
  return platform() === 'win32'
    ? { APPDATA: join(dir, 'Roaming'), LOCALAPPDATA: join(dir, 'Local'), WEBVIEW2_USER_DATA_FOLDER: join(dir, 'WebView2') }
    : { XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_CACHE_HOME: join(dir, 'cache') };
}
let driver = null;
async function useProfile(name) {
  if (driver) { await closeApp(); driver.kill(); await sleep(500); }
  driver = await startDriver(profileEnv(name));
}

async function startDriver(env = {}) {
  for (const value of Object.values(env)) mkdirSync(value, { recursive: true });
  const driver = spawn(process.env.TAURI_DRIVER ?? 'tauri-driver', ['--port', String(port)], { stdio: 'ignore', env: { ...process.env, ...env } });
  for (let i = 0; i < 60; i += 1) { try { await fetch(`${base}/status`); return driver; } catch { await sleep(250); } }
  driver.kill();
  throw new Error('tauri-driver did not start (cargo install tauri-driver --locked; on Linux also the webkit2gtk driver package).');
}
async function openApp() {
  const created = await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: app } } } });
  session = created.sessionId;
  await wd('POST', s('/timeouts'), { script: 900_000 });
  // Wait for the app's own page (the window starts on about:blank).
  let here = '';
  for (let i = 0; i < 120; i += 1) {
    here = await wd('GET', s('/url')).catch(() => '');
    if (/^(tauri|https?):/.test(here) && await run('return document.readyState').catch(() => '') === 'complete') break;
    await sleep(250);
  }
  // V3 with the desktop previews on (linked projects: photos linked by path, relinked when a project opens again).
  await run(`localStorage.setItem('kestrel.preview.v3-desktop.v1','1'); localStorage.setItem('kestrel.preview.v3-linked-projects.v1','1');`);
  // tauri://localhost/ on Linux and macOS, http://tauri.localhost/ on Windows: the scheme and host only.
  const origin = (/^[a-z]+:\/\/[^/?#]+\//i.exec(here) ?? [`${here.replace(/\/?$/, '')}/`])[0];
  await wd('POST', s('/url'), { url: `${origin}v3.html?v3speed=1` });
  for (let i = 0; i < 120; i += 1) { const ok = await run('return !!window.__inflightV3 && !!document.querySelector(\'[data-testid="v3-heading"]\')').catch((e) => { if (i % 20 === 0) console.warn(String(e).slice(0, 200)); return false; }); if (ok) return; await sleep(500); }
  throw new Error(`V3 did not open in the app (from ${here}, at ${await wd('GET', s('/url')).catch(() => '?')})`);
}
async function closeApp() { if (session) { await wd('DELETE', s('')).catch(() => undefined); session = null; } }

// ---------------------------------------------------------------- the system's dialogs
/** Answer the open folder dialog with `folder` (Linux: xdotool; otherwise ask the person). */
async function answerFolderDialog(folder, why) {
  if (manualDialogs) {
    console.log(`\n>>> In the app's dialog (${why}), choose this folder and confirm:\n>>>   ${folder}\n`);
    return null;
  }
  let win = '';
  for (let i = 0; i < 60 && !win; i += 1) {
    try { win = execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'Choose a|Select|Save'], { encoding: 'utf8' }).trim().split('\n').pop() ?? ''; } catch { /* not yet */ }
    if (!win) await sleep(250);
  }
  if (!win) throw new Error('No folder dialog appeared');
  // windowactivate needs a window manager (Xvfb has none); focus works either way. A click on the dialog's own sidebar
  // (Home) gives it the pointer focus GTK wants before it takes typed keys (without it, Return is ignored under Xvfb).
  try { execFileSync('xdotool', ['windowactivate', '--sync', win], { stdio: 'ignore' }); } catch { execFileSync('xdotool', ['windowfocus', '--sync', win], { stdio: 'ignore' }); }
  execFileSync('xdotool', ['mousemove', '--window', win, '57', '59', 'click', '1']);
  await sleep(1_000);
  execFileSync('xdotool', ['key', 'ctrl+l']);
  await sleep(400);
  execFileSync('xdotool', ['type', '--delay', '5', folder]);
  await sleep(500);
  const confirmedAt = Date.now();
  execFileSync('xdotool', ['key', 'Return']);
  await sleep(1_500);
  // A folder chooser may need a second confirm once the folder is open.
  try { execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'Choose a|Select|Save']); execFileSync('xdotool', ['key', 'Return']); } catch { /* closed */ }
  return confirmedAt;
}

// ---------------------------------------------------------------- files
/** This run's tag in every file name: a decision stored by another run (same name, size and date) can never match. */
const RUN = new Date().toISOString().replace(/\D/g, '').slice(2, 12);

function scaleFolder(n) {
  const dir = join(outDir, 'desktop', `import-${n}-${RUN}`);
  const drawn = join(root, 'bench-v3', 'scale', 'drawn');
  if (!existsSync(join(drawn, 'D_0.jpg'))) throw new Error('Drawn JPEGs missing: run npm run bench:v3 -- --import 40 once first (it draws them).');
  mkdirSync(dir, { recursive: true });
  const link = (from, to) => { if (!existsSync(to)) { try { linkSync(from, to); } catch { copyFileSync(from, to); } } };
  for (let i = 0; i < n; i += 1) {
    const isRaw = i % 2 === 0;
    link(isRaw ? raw : join(drawn, `D_${i % 24}.jpg`), join(dir, `SCALE_${RUN}_${String(i + 1).padStart(5, '0')}.${isRaw ? 'NEF' : 'jpg'}`));
  }
  return dir;
}

// ---------------------------------------------------------------- measuring
const COUNTS = `const a = window.__inflightV3; const p = a ? a.engine.snapshot().photos : [];
  return { total: p.length, thumbs: p.filter((x) => x.thumbUrl).length, measured: p.filter((x) => x.stage === 'measured' || x.stage === 'unreadable').length };`;
/** Each photo's measures, by name: what a change to reading must leave exactly as it was. */
const MEASURES = `return window.__inflightV3.engine.snapshot().photos.map((p) => ({ name: p.name, stage: p.stage, kind: p.kind, problem: p.problem, measures: p.measures, exif: p.exif, groupId: p.groupId, groupSize: p.groupSize, tier: p.tier })).sort((a, b) => a.name.localeCompare(b.name));`;
const PROBE = `const probe = { delays: [], longTasks: [] }; window.__scaleProbe = probe;
  for (const type of ['keydown', 'pointerdown', 'click']) window.addEventListener(type, (e) => probe.delays.push(performance.now() - e.timeStamp), { capture: true });
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) probe.longTasks.push(e.duration); }).observe({ type: 'longtask', buffered: false }); } catch {}`;

/** Resident memory of the app and its web view processes, in MB. */
function appRssMb() {
  try {
    if (platform() === 'win32') {
      const out = execFileSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8' });
      let kb = 0;
      for (const line of out.split('\n')) if (/InFlight|msedgewebview2/i.test(line)) kb += Number((line.split('","')[4] ?? '').replace(/[^\d]/g, '')) || 0;
      return Math.round(kb / 1024);
    }
    const out = execFileSync('ps', ['-A', '-o', 'rss=,comm='], { encoding: 'utf8' });
    let kb = 0;
    for (const line of out.split('\n')) { const m = /^\s*(\d+)\s+(.*)$/.exec(line); if (m && /InFlight|WebKit/i.test(m[2])) kb += Number(m[1]); }
    return Math.round(kb / 1024);
  } catch { return null; }
}

/** A person using the screen: arrow keys through the grid (WebDriver key actions) and a click on a tile now and then. */
function startPerson() {
  let stop = false;
  const done = (async () => {
    for (let n = 0; !stop; n += 1) {
      try {
        if (n % 8 === 0) await run(`document.querySelector('[data-testid="v3-tile"]')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); document.querySelector('[data-testid="v3-tile"]')?.click();`);
        else await wd('POST', s('/actions'), { actions: [{ type: 'key', id: 'kb', actions: [{ type: 'keyDown', value: n % 2 ? '' : '' }, { type: 'keyUp', value: n % 2 ? '' : '' }] }] });
      } catch { /* the grid moved */ }
      await sleep(250);
    }
  })();
  return async () => { stop = true; await done; };
}
const p90 = (v) => { if (!v.length) return null; const x = [...v].sort((a, b) => a - b); return Math.round(x[Math.min(x.length - 1, Math.floor(x.length * 0.9))]); };

async function clickFolderButton() {
  await run(`const b = [...document.querySelectorAll('[data-testid="v3-source"] button')].find((x) => /Choose folder/.test(x.getAttribute('aria-label') || '')); if (!b) throw new Error('no Choose folder button'); b.click();`);
}

async function importScale(n) {
  const folder = scaleFolder(n);
  await openApp();
  let rssPeak = null;
  const sampler = setInterval(() => { const r = appRssMb(); if (r !== null) rssPeak = Math.max(rssPeak ?? 0, r); }, 1_000);
  await run(PROBE);
  await clickFolderButton();
  // Timed from the moment the folder is confirmed in the dialog (not from the click that opened it, which would count
  // the typing into the dialog); with a person answering the dialog, from the first photo listed.
  let start = await answerFolderDialog(folder, `add ${n} photos`);
  if (start === null) { while ((await run(COUNTS)).total === 0) await sleep(100); start = Date.now(); }
  const stopPerson = startPerson();
  let firstTile = null, allTiles = null, allMeasured = null;
  while (Date.now() - start < 3_600_000) {
    const c = await run(COUNTS);
    const t = Date.now() - start;
    if (firstTile === null && c.thumbs > 0) firstTile = t;
    if (allTiles === null && c.total === n && c.thumbs === n) allTiles = t;
    if (c.total === n && c.measured === n) { allMeasured = t; break; }
    await sleep(n > 200 ? 500 : 200);
  }
  await stopPerson();
  clearInterval(sampler);
  // --dump <file>: every photo's measures, to compare with another build or the browser (same files, same answers?).
  const dump = opt('dump', '');
  if (dump) writeFileSync(dump.replace('{n}', String(n)), JSON.stringify(await run(MEASURES), null, 1));
  const probe = await run('return window.__scaleProbe');
  const heap = await run('return performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null').catch(() => null);
  return {
    files: n, firstTileMs: firstTile, allTilesMs: allTiles, allMeasuredMs: allMeasured,
    inputEvents: probe.delays.length, inputDelayP90Ms: p90(probe.delays), inputDelayMaxMs: probe.delays.length ? Math.round(Math.max(...probe.delays)) : null,
    longTasksOver50: probe.longTasks.filter((d) => d > 50).length, appRssPeakMb: rssPeak, pageHeapMb: heap,
  };
}

/** Decide and rate some photos, quit the app, open it again, carry on with the project: every decision back on its file? */
async function quitAndReopen(n) {
  const snapshot = `return window.__inflightV3.engine.snapshot().photos.map((p) => ({ id: p.id, name: p.name, decision: p.decision, rating: p.rating, path: p.path ?? null, copyOf: p.copyOf ?? null }))`;
  const before = await run(snapshot);
  const chosen = before.filter((_, i) => i % Math.max(1, Math.floor(before.length / 12)) === 0).slice(0, 12);
  await run(`const e = window.__inflightV3.engine; arguments[0].forEach((p, i) => { e.setDecision(p.id, i % 2 ? 'reject' : 'keep'); if (i % 3 === 0) e.setRating(p.id, 1 + (i % 5)); });`, [chosen]);
  const expected = new Map(chosen.map((p, i) => [p.name, { decision: i % 2 ? 'reject' : 'keep', rating: i % 3 === 0 ? 1 + (i % 5) : 0 }]));
  await sleep(1_500);
  await closeApp();
  await openApp();
  const start = Date.now();
  await run(`const b = [...document.querySelectorAll('button')].find((x) => /^Carry on/.test(x.textContent.trim())); if (!b) throw new Error('no Carry on'); b.click();`);
  let allTiles = null;
  while (Date.now() - start < 1_800_000) {
    const c = await run(COUNTS);
    if (c.total === n && c.thumbs === n) { allTiles = Date.now() - start; break; }
    await sleep(500);
  }
  const after = await run(snapshot);
  // The lists behind the verdict, for a person to check (bench-v3/desktop/reopen-*.json).
  writeFileSync(join(outDir, 'desktop', 'reopen-before.json'), JSON.stringify({ chosen, expected: [...expected] }, null, 1));
  writeFileSync(join(outDir, 'desktop', 'reopen-after.json'), JSON.stringify(after.filter((p) => p.decision !== null || p.rating), null, 1));
  let kept = 0, ratingsKept = 0, wrong = 0;
  for (const p of after) {
    const want = expected.get(p.name);
    if (!want) { if (p.decision !== null || p.rating) wrong += 1; continue; }
    if (p.decision === want.decision) kept += 1;
    if (want.rating && p.rating === want.rating) ratingsKept += 1;
  }
  return { files: n, back: after.length, reopenAllTilesMs: allTiles, decided: expected.size, decisionsKept: kept, rated: [...expected.values()].filter((e) => e.rating).length, ratingsKept, wrongFile: wrong };
}

function rawBatchFolder(kind, count) {
  const folder = join(outDir, 'desktop', `${kind}-${count}-${RUN}`);
  mkdirSync(folder, { recursive: true });
  for (let i = 0; i < count; i += 1) {
    const to = join(folder, `BATCH_${RUN}_${i + 1}.NEF`);
    if (!existsSync(to)) { try { linkSync(raw, to); } catch { copyFileSync(raw, to); } }
  }
  return folder;
}

/** The selected photo is zoomed while Edit picks can still be working through the rest of the batch. */
async function detailBatch(count) {
  const folder = rawBatchFolder('detail', count);
  await openApp();
  await clickFolderButton();
  await answerFolderDialog(folder, `add the ${count} NEFs for the detail check`);
  const deadline = Date.now() + 360_000;
  while (Date.now() < deadline) {
    const c = await run(COUNTS);
    if (c.total === count && c.measured === count) return { files: count, ...await measureDesktopDetail(run, count) };
    await sleep(250);
  }
  return { files: count, outcome: 'import-timeout', firstTileMs: null, viewportMs: null };
}

/** Edit the best N, then save them all at full size into a folder (native develop on desktop). */
async function saveBatch(count) {
  const folder = join(outDir, 'desktop', `save-${count}-${RUN}`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const raws = rawBatchFolder('raws', count);
  await openApp();
  await clickFolderButton();
  await answerFolderDialog(raws, `add the ${count} NEFs`);
  for (let i = 0; i < 240; i += 1) { const c = await run(COUNTS); if (c.measured === count) break; await sleep(500); }
  const start = Date.now();
  await run(`const b = [...document.querySelectorAll('button')].find((x) => new RegExp('^Edit ${count} picks?').test(x.textContent.trim())); if (!b) throw new Error('no Edit button'); b.click();`);
  const allReady = await startDesktopBatchExport(run, count, { startedAt: start });
  if (allReady === null) return { files: count, allReadyMs: null, saveMs: null, saved: 0 };
  // Timed from the folder being confirmed, as the import is.
  const saveStart = (await answerFolderDialog(folder, `save ${count} files`)) ?? Date.now();
  let saveMs = null;
  for (;;) {
    const text = await run(`return document.querySelector('[data-testid="v3-share-progress"]')?.textContent ?? ''`);
    if (/^Saved \d+ files?/.test(text)) { saveMs = Date.now() - saveStart; break; }
    if (Date.now() - saveStart > 3_600_000) break;
    await sleep(1_000);
  }
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
  const saved = existsSync(folder) ? files(folder).filter((f) => /\.(jpe?g|tiff?)$/i.test(f)).length : 0;
  const route = await run(`return performance.getEntriesByName('v3:develop').map((m) => m.detail && m.detail.route).filter(Boolean).slice(-1)[0] ?? null`).catch(() => null);
  await closeApp();
  return { files: count, allReadyMs: allReady, saveMs, saved, developRoute: route };
}

// ---------------------------------------------------------------- run
const secs = (ms) => (ms === null || ms === undefined ? '—' : `${(ms / 1000).toFixed(1)} s`);
let commit = '?';
try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch { /* not a checkout */ }
const result = { startedAt: new Date().toISOString(), app, commit, machine: { platform: `${platform()} ${release()} ${arch()}`, cpu: cpus()[0]?.model, cores: cpus().length, ramGb: Math.round(totalmem() / 1e9) } };
mkdirSync(outDir, { recursive: true });
const jsonPath = join(outDir, `desktop-${commit}.json`);
const save = () => writeFileSync(jsonPath, JSON.stringify(result, null, 2));

try {
  result.imports = [];
  for (const n of imports) {
    await useProfile(`import-${n}`);
    const r = await importScale(n);
    console.log(`[desktop] import ${n}: ${JSON.stringify(r)}`);
    result.imports.push(r); save();
    if (n === imports[imports.length - 1] && !flag('no-reopen')) {
      result.reopen = await quitAndReopen(n);
      console.log(`[desktop] quit and reopen: ${JSON.stringify(result.reopen)}`); save();
    }
    await closeApp();
  }
  if (detailCount > 0) { await useProfile(`detail-${detailCount}`); result.detail = await detailBatch(detailCount); console.log(`[desktop] detail: ${JSON.stringify(result.detail)}`); save(); }
  if (saveCount > 0) { await useProfile(`save-${saveCount}`); result.save = await saveBatch(saveCount); console.log(`[desktop] save: ${JSON.stringify(result.save)}`); save(); }
} finally {
  await closeApp();
  driver?.kill();
}

const rows = [];
for (const r of result.imports ?? []) {
  rows.push([`Import ${r.files} (half NEF, half JPEG) → first tile`, secs(r.firstTileMs)]);
  rows.push([`Import ${r.files} → all tiles / all measured`, `${secs(r.allTilesMs)} / ${secs(r.allMeasuredMs)}`]);
  rows.push([`Import ${r.files}: input delay p90 / max`, r.inputEvents ? `${r.inputDelayP90Ms} / ${r.inputDelayMaxMs} ms over ${r.inputEvents} events` : '—']);
  rows.push([`Import ${r.files}: long tasks over 50 ms`, String(r.longTasksOver50)]);
  rows.push([`Import ${r.files}: memory peak`, `app ${r.appRssPeakMb ?? '—'} MB${r.pageHeapMb ? `, page heap ${r.pageHeapMb} MB` : ''}`]);
}
if (result.reopen) {
  const q = result.reopen;
  rows.push([`Quit and reopen, Carry on → all ${q.files} tiles back`, `${secs(q.reopenAllTilesMs)} (${q.back} photos)`]);
  rows.push(['Decisions / ratings back; on a wrong file', `${q.decisionsKept}/${q.decided} · ${q.ratingsKept}/${q.rated}; ${q.wrongFile}`]);
}
if (result.detail) {
  const d = result.detail;
  const batch = (b) => b ? `${b.done}/${b.total} (${b.status})` : 'not observed';
  rows.push(['Zoom to 100% → detail stage ready (if rebuilt)', secs(d.stageReadyMs)]);
  rows.push([`Zoom to 100% (${d.files} NEFs) → first tile / full viewport`, `${secs(d.firstTileMs)} / ${secs(d.viewportMs)} · ${d.outcome}`]);
  rows.push(['Edit batch at zoom / first tile / full viewport', [d.batchAtZoom, d.batchAtFirstTile, d.batchAtViewport].map(batch).join(' / ')]);
}
if (result.save) {
  rows.push([`Edit ${result.save.files} NEFs → all ready in Export`, secs(result.save.allReadyMs)]);
  rows.push([`Save ${result.save.files} full size into a folder`, `${secs(result.save.saveMs)} · ${result.save.saved} files on disk · develop route: ${result.save.developRoute ?? '?'}`]);
}
const md = [`### InFlight V3, desktop app (Tauri), \`${commit}\``, '', `Machine: ${result.machine.cpu} · ${result.machine.cores} cores · ${result.machine.ramGb} GB · ${result.machine.platform}. App: \`${app}\`.`, '',
  '| Step | Result |', '|---|---|', ...rows.map(([a, b]) => `| ${a} | ${b} |`)].join('\n');
writeFileSync(join(outDir, `desktop-${commit}.md`), `${md}\n`);
console.log(`\n${md}\n\nWritten: ${jsonPath}`);

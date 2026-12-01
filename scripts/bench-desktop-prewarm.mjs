#!/usr/bin/env node
/**
 * Pre-warm in the REAL desktop app (Tauri, native develop): Edit → Exact for a likely pick, cold (pre-warm off) against
 * warm (on), the same idle time on Choose before Edit. Linux (Xvfb + xdotool + tauri-driver + WebKitWebDriver) or
 * Windows (answer the folder dialog yourself). Not in CI; reported, never enforced.
 *
 *   KESTREL_RELEASE=0 npm run desktop:build -- --no-bundle      (an optimised build of this checkout)
 *   node scripts/bench-desktop-prewarm.mjs [--app <binary>] [--raw <NEF>] [--idle 90]
 *
 * The photo is the CC0 Nikon Z 8 NEF (node scripts/fetch-raw-samples.mjs --raw-gate), hard-linked under bench-v3/desktop
 * (gitignored). Each run gets a fresh app profile. Driving follows scripts/bench-desktop.mjs (#2168).
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, linkSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { platform } from 'node:os';

const root = resolve(new URL('..', import.meta.url).pathname);
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const app = resolve(opt('app', join(root, 'src-tauri', 'target', 'release', platform() === 'win32' ? 'InFlight.exe' : 'InFlight')));
const raw = resolve(opt('raw', join(root, 'raw-samples', 'Nikon_Z8_raw_14_bit_lossless_compression.NEF')));
const idleMs = Number(opt('idle', '90')) * 1000;
const outDir = resolve(join(root, 'bench-v3'));
const port = 4455; // not 4445: tauri-driver puts its underlying WebDriver there
const manual = platform() === 'win32';
for (const [what, path] of [['the app', app], ['the photo', raw]]) if (!existsSync(path)) { console.error(`No ${what} at ${path}`); process.exit(2); }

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startDriver(env) {
  for (const value of Object.values(env)) mkdirSync(value, { recursive: true });
  const driver = spawn(process.env.TAURI_DRIVER ?? 'tauri-driver', ['--port', String(port)], { stdio: 'ignore', env: { ...process.env, ...env } });
  for (let i = 0; i < 60; i += 1) { try { await fetch(`${base}/status`); return driver; } catch { await sleep(250); } }
  driver.kill();
  throw new Error('tauri-driver did not start');
}
async function openApp(prewarm) {
  session = (await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: app } } } })).sessionId;
  await wd('POST', s('/timeouts'), { script: 900_000 });
  let here = '';
  for (let i = 0; i < 120; i += 1) {
    here = await wd('GET', s('/url')).catch(() => '');
    if (/^(tauri|https?):/.test(here) && await run('return document.readyState').catch(() => '') === 'complete') break;
    await sleep(250);
  }
  await run(`localStorage.setItem('kestrel.preview.v3-desktop.v1','1'); localStorage.setItem('kestrel.preview.v3-linked-projects.v1','1'); localStorage.setItem('inflight.v3.prewarm.v1', arguments[0] ? 'on' : 'off');`, [prewarm]);
  const origin = (/^[a-z]+:\/\/[^/?#]+\//i.exec(here) ?? [`${here.replace(/\/?$/, '')}/`])[0];
  await wd('POST', s('/url'), { url: `${origin}v3.html?v3speed=1` });
  for (let i = 0; i < 120; i += 1) { if (await run('return !!window.__inflightV3 && !!document.querySelector(\'[data-testid="v3-heading"]\')').catch(() => false)) return; await sleep(500); }
  throw new Error('V3 did not open in the app');
}

async function answerFolderDialog(folder) {
  if (manual) { console.log(`>>> Choose this folder in the app's dialog: ${folder}`); return; }
  let win = '';
  for (let i = 0; i < 60 && !win; i += 1) {
    try { win = execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'Choose a|Select|Save'], { encoding: 'utf8' }).trim().split('\n').pop() ?? ''; } catch { /* not yet */ }
    if (!win) await sleep(250);
  }
  if (!win) throw new Error('No folder dialog appeared');
  try { execFileSync('xdotool', ['windowactivate', '--sync', win], { stdio: 'ignore' }); } catch { execFileSync('xdotool', ['windowfocus', '--sync', win], { stdio: 'ignore' }); }
  execFileSync('xdotool', ['mousemove', '--window', win, '57', '59', 'click', '1']);
  await sleep(1_000);
  execFileSync('xdotool', ['key', 'ctrl+l']); await sleep(400);
  execFileSync('xdotool', ['type', '--delay', '5', folder]); await sleep(500);
  execFileSync('xdotool', ['key', 'Return']); await sleep(1_500);
  try { execFileSync('xdotool', ['search', '--onlyvisible', '--name', 'Choose a|Select|Save']); execFileSync('xdotool', ['key', 'Return']); } catch { /* closed */ }
}

const STATE = `const v3 = window.__inflightV3; const s = v3 ? v3.engine.snapshot() : null;
  const t = (id) => document.querySelector('[data-testid="' + id + '"]');
  return { measured: s ? s.counts.measured : 0, prewarm: s && s.prewarm ? s.prewarm : null, develop: s && s.photos[0] && s.photos[0].ready ? s.photos[0].ready.develop : null,
    source: t('v3-source') ? t('v3-source').textContent : null, render: t('v3-render-state') ? t('v3-render-state').getAttribute('data-render') : null };`;

async function once(mode) {
  const tag = `${mode}-${Date.now()}`;
  const dir = join(outDir, 'desktop', 'profiles', tag);
  const driver = await startDriver({ XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_CACHE_HOME: join(dir, 'cache') });
  try {
    const folder = join(outDir, 'desktop', `prewarm-${tag}`);
    mkdirSync(folder, { recursive: true });
    const to = join(folder, `PREWARM_${tag}.NEF`);
    try { linkSync(raw, to); } catch { copyFileSync(raw, to); }
    await openApp(mode === 'warm');
    await run(`const b = [...document.querySelectorAll('[data-testid="v3-source"] button')].find((x) => /Choose folder/.test(x.getAttribute('aria-label') || '')); if (!b) throw new Error('no Choose folder button'); b.click();`);
    await answerFolderDialog(folder);
    const added = Date.now();
    for (let i = 0; i < 600; i += 1) { if ((await run(STATE)).measured >= 1) break; await sleep(250); }
    const measuredMs = Date.now() - added;
    let sawPrewarm = false;
    while (Date.now() - added < idleMs) { const st = await run(STATE); if (st.prewarm) sawPrewarm = true; await sleep(1_000); }
    const atEdit = await run(STATE);
    const start = Date.now();
    await run(`const b = [...document.querySelectorAll('button')].find((x) => /^Edit (1 pick|my best 1)\\b/.test(x.textContent.trim())); if (!b) throw new Error('no Edit button: ' + [...document.querySelectorAll('button')].map((x) => x.textContent.trim()).filter((t) => /Edit/.test(t)).join(' | ')); b.click();`);
    let sensorMs = null, exactMs = null;
    while (Date.now() - start < 600_000) {
      const st = await run(STATE);
      const fromSensor = /From the sensor/.test(st.source ?? '');
      if (sensorMs === null && fromSensor) sensorMs = Date.now() - start;
      if (fromSensor && st.render === 'exact') { exactMs = Date.now() - start; break; }
      await sleep(50);
    }
    const row = { mode, idleS: idleMs / 1000, measuredMs, sawPrewarm, prewarmAtEdit: atEdit.prewarm, developAtEdit: atEdit.develop, sensorMs, exactMs };
    console.log(`DESKTOP-PREWARM ${JSON.stringify(row)}`);
    return row;
  } finally {
    if (session) await wd('DELETE', s('')).catch(() => undefined);
    session = null;
    driver.kill();
    await sleep(1_000);
  }
}

const rows = [];
for (const mode of ['cold', 'warm']) rows.push(await once(mode));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'desktop-prewarm.json'), JSON.stringify(rows, null, 2));

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUNTIME_FILES, packageStatic } from '../package-static.mjs';

const swSource = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const swFiles = () => JSON.parse(swSource.match(/const FILES = (\[[^\]]*\])/s)[1].replace(/'/g, '"'));

test('the hosted copy holds exactly the files the page and its worker need, and nothing else', async () => {
  assert.deepEqual([...RUNTIME_FILES].sort(), [...swFiles().filter((f) => f !== './'), 'sw.js'].sort());
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  const out = await mkdtemp(join(tmpdir(), 'swipe-static-'));
  await packageStatic(out);
  const all = (await readdir(out, { recursive: true })).filter((f) => /\.\w+$/.test(f)).sort();
  assert.deepEqual(all, [...RUNTIME_FILES].sort());
  assert.ok(!all.some((f) => /test|e2e|demo|\.md$|ingest|export-previews|stats|preview\.js|serve/.test(f)));
  // every module the page imports is in the hosted list
  for (const f of ['app.js', ...RUNTIME_FILES.filter((x) => x.startsWith('lib/'))]) {
    const src = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    for (const m of src.matchAll(/from '\.\/(lib\/)?([\w.]+\.js)'/g)) assert.ok(RUNTIME_FILES.includes('lib/' + m[2]), `${f} imports ${m[2]}, which is not hosted`);
  }
});

// Runs sw.js in a sandbox with a fake network and cache.
function sandbox(responses) {
  const stored = new Map(); const listeners = {};
  const fetched = [];
  const response = (type, text, extra = {}) => ({ ok: true, redirected: false, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : null) }, clone() { return this; }, async text() { return text; }, ...extra });
  const ctx = {
    self: { location: { origin: 'https://x.test' }, addEventListener: (n, f) => { listeners[n] = f; }, skipWaiting() {}, clients: { claim() {} } },
    caches: { open: async () => ({ put: async (k, r) => { stored.set(k, r); } }), keys: async () => [], delete: async () => true, match: async () => undefined },
    fetch: async (f) => { fetched.push(f); return responses(f, response); }, URL, Error, Promise,
  };
  vm.createContext(ctx); vm.runInContext(swSource, ctx);
  const install = () => new Promise((resolve, reject) => listeners.install({ waitUntil: (p) => p.then(resolve, reject) }));
  return { stored, install, fetched };
}
const ok = (f, mk) => (f.endsWith('.js') ? mk('text/javascript', '//') : f.endsWith('.css') ? mk('text/css', '') : f.endsWith('.webmanifest') ? mk('application/manifest+json', '{}') : f.endsWith('.png') ? mk('image/png', '') : mk('text/html; charset=utf-8', '<title>InFlight Swipe</title>'));

test('the worker caches the real files', async () => {
  const s = sandbox(ok); await s.install();
  assert.equal(s.stored.size, swFiles().length);
});

test('after the sign-in expires, the sign-in page is never cached in place of a file', async () => {
  const signIn = (f, mk) => mk('text/html; charset=utf-8', '<title>InFlight — Sign in</title> Sign in with Google');
  const s = sandbox(signIn);
  await assert.rejects(s.install(), /not our (file|page)/);
  assert.equal(s.stored.size, 0);
  // an HTML page that is not ours for index.html, even with a right-looking type, is refused too
  const s2 = sandbox((f, mk) => (f === './' ? mk('text/html', '<title>InFlight — Sign in</title>') : ok(f, mk)));
  await assert.rejects(s2.install(), /not our page/);
  const s3 = sandbox((f, mk) => (f === 'app.js' ? mk('text/javascript', '', { redirected: true }) : ok(f, mk)));
  await assert.rejects(s3.install(), /not our file/);
});

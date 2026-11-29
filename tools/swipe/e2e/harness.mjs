// Browser test harness: serves the app, opens it at a phone viewport, makes synthetic photos (no real photos anywhere).
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { createStaticServer } from '../serve.mjs';
import { exifJpeg } from '../test/helpers.mjs';

// `playwright` comes from the repository's node_modules in CI, or from NODE_PATH locally (ESM imports ignore NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright');

export async function start() {
  const server = createStaticServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  return { origin, browser, async stop() { await browser.close(); server.close(); } };
}

export async function phone(h, extra = {}) {
  const context = await h.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'en-GB', ...extra });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, errors };
}

// A coloured gradient with a bright block, drawn in the browser and encoded as JPEG. Optional EXIF orientation and date.
export async function photo(page, seed, { w = 120, h = 80, orientation = null, date = null } = {}) {
  const b64 = await page.evaluate(async ({ seed, w, h }) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, `hsl(${(seed * 47) % 360} 55% 35%)`); grad.addColorStop(1, `hsl(${(seed * 47 + 90) % 360} 60% 65%)`);
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    g.fillStyle = '#f4e9c8'; g.fillRect(w * 0.1, h * 0.1, w * 0.25, h * 0.25);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (const x of buf) s += String.fromCharCode(x);
    return btoa(s);
  }, { seed, w, h });
  let bytes = Buffer.from(b64, 'base64');
  if (orientation || date) {
    const seg = Buffer.from(exifJpeg({ orientation: orientation || 1, date, gps: true }).subarray(2, 132));
    bytes = Buffer.concat([bytes.subarray(0, 2), seg, bytes.subarray(2)]);
  }
  return bytes;
}

export const upload = (name, buffer, type = 'image/jpeg') => ({ name, mimeType: type, buffer });

export async function choose(page, files, mode) {
  await page.check(`input[name=mode][value=${mode}]`);
  await page.setInputFiles('#files', files);
}

export async function exportText(page) {
  const button = (await page.locator('#done-export').isVisible()) ? '#done-export' : '#export'; // the start screen or the end-of-batch screen
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
  return readFile(await dl.path(), 'utf8');
}
export const lines = (text) => text.trim().split('\n').map((l) => JSON.parse(l));
export const verdicts = (text) => lines(text).filter((r) => r.type === 'verdict');

// A mask picture drawn in the browser: a filled ellipse as a transparent PNG (alpha), or white on black (grey) when `grey`.
export async function maskPng(page, { w = 120, h = 80, grey = false } = {}) {
  const b64 = await page.evaluate(async ({ w, h, grey }) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (grey) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); }
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(w / 2, h / 2, w / 3, h / 3, 0, 0, Math.PI * 2); g.fill();
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (const x of buf) s += String.fromCharCode(x);
    return btoa(s);
  }, { w, h, grey });
  return Buffer.from(b64, 'base64');
}

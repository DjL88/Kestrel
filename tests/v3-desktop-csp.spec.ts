import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * The desktop app's content security policy (src-tauri/tauri.conf.json), applied to the built page the way a release
 * Tauri build applies it: the policy as written, plus a hash of each inline <script> (Tauri adds those itself). This is an
 * emulation in Chromium, not the desktop app: WebView2/WKWebView and Tauri's own asset protocol are not run here, so the
 * desktop check stays NOT RUN until the installed release build is opened.
 *
 * The control: Tauri, without `dangerousDisableAssetCspModification: ['style-src']`, also puts a hash or nonce in
 * style-src, and a hash or nonce makes the browser ignore 'unsafe-inline'. The second test shows what that would refuse.
 */
const security = (JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')) as { app: { security: { csp: string } } }).app.security;

const sha = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

function tauriLikePolicy(html: string, styleNonce: string | null): string {
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => sha(m[1]));
  return security.csp.split(';').map((part) => {
    const d = part.trim();
    if (d.startsWith('script-src ') && scripts.length) return `${d} ${scripts.join(' ')}`;
    if (d.startsWith('style-src ') && styleNonce) return `${d} 'nonce-${styleNonce}'`;
    return d;
  }).join('; ');
}

async function openUnderPolicy(page: Page, styleNonce: string | null) {
  const refused: string[] = [];
  await page.exposeFunction('__cspRefused', (what: string) => { refused.push(what); });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      (window as unknown as { __cspRefused: (what: string) => void }).__cspRefused(`${event.effectiveDirective} ${event.blockedURI || '(inline)'}`);
    });
  });
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    const response = await route.fetch();
    const html = await response.text();
    await route.fulfill({ response, body: html, headers: { ...response.headers(), 'content-security-policy': tauriLikePolicy(html, styleNonce) } });
  });
  await page.goto('/');
  return refused;
}

test('under the desktop app\'s policy (style-src left as written) V3 draws and nothing is refused', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const refused = await openUnderPolicy(page, null);
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  // Let late work (fonts, workers, the first previews) run before reading what was refused.
  await page.waitForTimeout(1_500);
  expect(refused, 'nothing the page needs is refused').toEqual([]);
  expect(errors).toEqual([]);
});

test('control: a style nonce in style-src (what Tauri adds without the setting) voids \'unsafe-inline\'', async ({ page }) => {
  const refused = await openUnderPolicy(page, 'tauri-test-nonce');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1_500);
  // Recorded, not asserted either way: it shows whether V3 itself writes inline styles the nonce would refuse.
  test.info().annotations.push({ type: 'style refusals with a nonce', description: refused.filter((r) => r.startsWith('style-src')).length ? refused.join(' | ') : 'none' });
});

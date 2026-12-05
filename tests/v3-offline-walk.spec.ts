import { expect, test, type Page } from '@playwright/test';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { addEditPhotos } from './v3-edit-helpers';
import { openV3SettingsTab } from './v3-menu-helpers';

/**
 * Owner list, 1 Dec 2026: "Ensure works offline fully. No errors, fail gracefully." One walk through V3 with the
 * network off, the way someone in a hide with no signal uses it: Add → Choose → Edit (Auto, Styles, Second opinion from
 * their own AI) → Share → Jobs, then every place that would reach the internet (sign-in, Dropbox and OneDrive, model
 * packs, cloud processing). Each must say calmly that it needs a connection and leave the local path working.
 *
 * How offline is made here, and why. The installed apps (Windows, Mac, iOS, Android) load InFlight's own code from the
 * device, never from the internet, so offline means: the app's files are there, everything else is gone. The test does
 * exactly that from the very first request: the preview server on 127.0.0.1 stands in for the app's files on disk; every
 * request to any other host is refused and recorded; and the page is told it is offline (`navigator.onLine` false and the
 * `offline` event), as the system says when Wi-Fi is off. A plain web page that goes offline before its code has been
 * fetched is a different case (it needs the offline cache, PR #2170) and is not what this walk proves.
 * - No uncaught error, no console error, no error message in the shell, no error boundary.
 *
 * Synthetic pictures drawn in the page (tests/v3-edit-helpers.ts); the own-AI key is a made-up test value.
 */

const LOCAL = /^(https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/|data:|blob:)/;

async function watch(page: Page) {
  const problems: string[] = [];
  const outside: string[] = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  // Nothing leaves this computer: a request to any other host is refused here and recorded.
  await page.context().route((url) => !LOCAL.test(url.toString()), (route) => {
    outside.push(route.request().url());
    return route.abort('internetdisconnected');
  });
  return { problems, outside };
}

/** The page believes it is offline from its first script (as on a device with Wi-Fi off); `setOnline` changes it later. */
async function startOffline(page: Page) {
  await page.addInitScript(() => {
    const state = window as unknown as { __kestrelOnline?: boolean };
    state.__kestrelOnline = false;
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => state.__kestrelOnline !== false });
  });
}
async function setOnline(page: Page, online: boolean) {
  await page.evaluate((on) => {
    (window as unknown as { __kestrelOnline?: boolean }).__kestrelOnline = on;
    window.dispatchEvent(new Event(on ? 'online' : 'offline'));
  }, online);
}

/** More drawn photos with their own names (a dark subject on a gradient), added from this device. */
async function addMore(page: Page, count: number) {
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 800;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, 800);
    sky.addColorStop(0, ['#6f8fb3', '#b38f6f'][i % 2]); sky.addColorStop(1, '#1d2a22');
    g.fillStyle = sky; g.fillRect(0, 0, 1200, 800);
    g.fillStyle = '#15181f'; g.beginPath(); g.ellipse(500 + i * 120, 480, 150, 110, 0, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({
    name: `offline-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64'),
  })));
}

const shell = (page: Page) => page.locator('.v3-shell');
const place = (page: Page) => shell(page).getAttribute('data-place');
const placeButton = (page: Page, name: string) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: new RegExp(`^${name}`) });

async function openSettings(page: Page) {
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  } else {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
  await expect(page.getByTestId('v3-settings')).toBeVisible();
}

/** No error anywhere on screen: no error message in the shell and no error boundary. */
async function expectCalm(page: Page) {
  await expect(page.locator('[data-testid="v3-message"][data-kind="error"]')).toHaveCount(0);
  await expect(page.locator('.v3-empty-screen[role="alert"]')).toHaveCount(0); // ErrorBoundary.tsx
}

test('offline from start to finish: Add, Choose, Edit, Share and Jobs work, and online-only parts say so calmly', async ({ page }, testInfo) => {
  test.setTimeout(480_000);
  const phone = testInfo.project.name === 'phone';
  // The person set up their own AI earlier (Settings › Your own AI): a cloud model, with a made-up key.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('kestrel.ai.v1', JSON.stringify({ kind: 'gemini', key: 'test-offline-walk-not-a-key', consent: null }));
  });
  const { problems, outside } = await watch(page);
  await startOffline(page);

  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => navigator.onLine)).toBe(false);
  await addEditPhotos(page, 1);
  await expect.poll(() => place(page)).toBe('choose');

  // Add, offline: connecting a drive (Settings › Drives) waits and says so, and adding from this device still works.
  await placeButton(page, 'Add').click();
  await page.getByTestId('v3-add-connect').click();
  for (const drive of await page.getByTestId('v3-drive').all()) {
    const connect = drive.getByTestId('v3-drive-connect');
    if (await connect.count() && (await drive.getAttribute('data-drive')) !== 'nas') {
      await expect(connect).toBeDisabled();
      await expect(drive).toContainText('offline');
    }
  }
  await page.keyboard.press('Escape');
  await addMore(page, 2);
  await expect.poll(() => place(page)).toBe('choose');
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 60_000 });
  // Every photo is read and measured on this device (none "Could not read").
  await expect(page.getByText(/^All \d+ measured/)).toHaveCount(1, { timeout: 120_000 });
  await expectCalm(page);

  // Choose → Edit.
  await page.getByRole('button', { name: /^Edit \d+ picks?\b/ }).click({ timeout: 120_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') {
    await sheet.getByRole('tab', { name: /^Auto/ }).click();
  }

  // Auto › Second opinion: the cloud AI cannot be reached, said before anything is tried; nothing is sent.
  const opinion = page.getByTestId('v3-second-opinion');
  await opinion.scrollIntoViewIfNeeded();
  await opinion.getByTestId('v3-second-opinion-agree').click();
  await expect(opinion.getByTestId('v3-second-opinion-offline')).toContainText('offline');
  await expect(opinion.getByTestId('v3-second-opinion-ask')).toBeDisabled();

  // More › Styles: a style goes on offline.
  await page.getByRole('tab', { name: /^Tools/ }).click();
  await page.getByTestId('v3-more-styles').click();
  const style = page.getByTestId('v3-tool-styles').locator('button[data-style-id]').first();
  await style.click();
  await expect(style).toHaveAttribute('data-applied', 'true');
  await expectCalm(page);

  // Share → save this photo; the Jobs receipt says it was saved here.
  const downloads: unknown[] = [];
  page.on('download', (download) => downloads.push(download));
  await placeButton(page, 'Export').click();
  await expect.poll(() => place(page)).toBe('share');
  await expectExportReady(page, /^[1-9]\d*$/, 180_000);
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click();
  await closeSaveSettings(page);
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBeGreaterThan(0);
  await expect(page.getByTestId('v3-share-progress').first()).toContainText(/^Saved/, { timeout: 60_000 });
  if (!phone) {
    await page.getByTestId('v3-jobs-toggle').click();
    const list = page.getByTestId('v3-jobs-list');
    const done = list.getByTestId('v3-jobs-done');
    if (await done.count() && !(await done.evaluate((el: HTMLDetailsElement) => el.open))) await done.locator(':scope > summary').click();
    await expect(list.getByTestId('v3-receipt').first()).toBeVisible();
    await page.getByTestId('v3-jobs-toggle').click();
  }
  await expectCalm(page);

  // Settings, offline: sign-in says it needs a connection; model packs say Download waits for one.
  await openSettings(page);
  await openV3SettingsTab(page, 'account');
  const settings = page.getByTestId('v3-settings');
  await settings.getByTestId('v3-account-sign-in').click();
  const account = page.getByTestId('v3-account-sheet');
  await expect(account).toBeVisible();
  // V2's own panel says sign-in needs a connection; if its code was never fetched before going offline, V3 says so.
  await expect(account.getByTestId('welcome-offline-sign-in').or(account.getByTestId('v3-sign-in-unloaded'))).toContainText(/connect/i, { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(account).toBeHidden();
  // Model downloads are under Settings › Bring your own.
  await openV3SettingsTab(page, 'own');
  const packs = page.getByTestId('v3-packs');
  await packs.scrollIntoViewIfNeeded();
  await expect(packs.getByTestId('v3-packs-offline')).toContainText('offline');
  for (const download of await packs.locator('[data-testid^="v3-pack-download-"]').all()) await expect(download).toBeDisabled();
  await expectCalm(page);

  // Back online: the online parts come back by themselves, with no reload.
  await setOnline(page, true);
  await expect(packs.getByTestId('v3-packs-offline')).toHaveCount(0);

  expect(problems, 'no uncaught or console errors').toEqual([]);
  expect(outside, 'nothing reached another host').toEqual([]);
});

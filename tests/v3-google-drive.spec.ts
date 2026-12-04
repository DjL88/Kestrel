import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Route } from '@playwright/test';

/**
 * Settings › Drives › Google Drive, then Add › Open Google Drive, on the web: InFlight's own picker page
 * (public/drive-picker.html) signs in with Google, shows Google's Picker, and hands back only the picked photos; the app
 * then reads exactly those, by id. Google's sign-in, its Picker script and the Drive API are stand-ins answered here (the
 * build carries test settings, playwright.config.ts). Every Drive call is recorded: only metadata and downloads by file id
 * are allowed, with the drive.file scope. Nothing is uploaded, moved or deleted.
 */
const PHOTOS = [
  { id: '1PuffinAbCdEfGh', name: 'Puffin.jpg', bytes: readFileSync('tests/fixtures/exif-photo.jpg') },
  { id: '1GannetAbCdEfGh', name: 'Gannet.jpg', bytes: readFileSync('tests/fixtures/gps-london.jpg') },
];
const WHEN = '2026-11-30T10:00:00Z';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET' };

/** Google's Picker, reduced to what the page uses: it "picks" both photos and a text file as soon as it is shown. */
const FAKE_PICKER = `
window.gapi = { load: function (name, opts) { setTimeout(opts.callback, 0); } };
(function () {
  function chain() { var o = {}; ['setIncludeFolders','setMode','addView','enableFeature','setMaxItems','setOAuthToken','setDeveloperKey','setAppId','setOrigin','setTitle']
    .forEach(function (m) { o[m] = function () { window.__picker = window.__picker || {}; window.__picker[m] = Array.prototype.slice.call(arguments); return o; }; }); return o; }
  function DocsView() { return chain(); }
  function PickerBuilder() { var o = chain(); var cb; o.setCallback = function (f) { cb = f; return o; };
    o.build = function () { return { setVisible: function () { setTimeout(function () { cb({ action: 'picked', docs: ${JSON.stringify([
      ...PHOTOS.map((p) => ({ id: p.id, name: p.name, sizeBytes: p.bytes.length, lastEditedUtc: Date.parse(WHEN) })),
      { id: '1NotesAbCdEfGh', name: 'notes.txt', sizeBytes: 10 },
    ])} }); }, 50); } }; }; return o; }
  window.google = { picker: { DocsView: DocsView, PickerBuilder: PickerBuilder, ViewId: { DOCS: 'docs' }, DocsViewMode: { LIST: 'list' },
    Feature: { MULTISELECT_ENABLED: 'multi' }, Response: { ACTION: 'action', DOCUMENTS: 'docs' }, Action: { PICKED: 'picked', CANCEL: 'cancel' },
    Document: { ID: 'id', NAME: 'name', LAST_EDITED_UTC: 'lastEditedUtc' } } };
})();`;

async function fakeGoogle(context: BrowserContext) {
  const calls: string[] = [];
  // Google's sign-in: the person agrees, and Google sends a token back to the picker page in the fragment.
  await context.route('https://accounts.google.com/o/oauth2/v2/auth**', async (route) => {
    const url = new URL(route.request().url());
    calls.push(`authorize ${url.searchParams.get('response_type')} ${url.searchParams.get('scope')}`);
    const back = `${url.searchParams.get('redirect_uri')}#access_token=test-google-token&token_type=Bearer&expires_in=3599&state=${encodeURIComponent(url.searchParams.get('state')!)}`;
    await route.fulfill({ status: 302, headers: { Location: back } });
  });
  await context.route('https://apis.google.com/js/api.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_PICKER }));
  await context.route('https://www.googleapis.com/drive/v3/files/**', async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const url = new URL(request.url());
    const id = decodeURIComponent(url.pathname.split('/').pop()!);
    const auth = (await request.allHeaders()).authorization;
    calls.push(`${request.method()} ${id} ${url.searchParams.get('alt') ?? 'meta'} ${auth === 'Bearer test-google-token' ? 'auth' : 'no-auth'}`);
    const photo = PHOTOS.find((p) => p.id === id);
    if (!photo) return route.fulfill({ status: 404, headers: cors, body: '{}' });
    if (url.searchParams.get('alt') === 'media') {
      const range = /bytes=0-(\d+)/.exec((await request.allHeaders()).range ?? '');
      const bytes = range ? photo.bytes.subarray(0, Number(range[1]) + 1) : photo.bytes;
      return route.fulfill({ status: range ? 206 : 200, body: bytes, headers: { ...cors, 'Content-Type': 'application/octet-stream' } });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: cors,
      body: JSON.stringify({ id, name: photo.name, size: String(photo.bytes.length), modifiedTime: WHEN, mimeType: 'image/jpeg' }) });
  });
  return calls;
}

test('Drives › Google Drive (web): connect, pick in Google\'s Picker, and only the picked photos open, read by id', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const calls = await fakeGoogle(context);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  await page.getByTestId('v3-add-connect').click();
  const google = page.getByTestId('v3-drives').locator('[data-drive="googledrive"]');
  await expect(google).toHaveAttribute('data-state', 'signedOut');
  await expect(google).toContainText("InFlight sees only the photos you choose.");
  await expect(google).toContainText('about an hour');
  const popup = page.waitForEvent('popup');
  await google.getByTestId('v3-drive-connect').click();
  await (await popup).waitForEvent('close', { timeout: 15_000 }).catch(() => undefined);
  await expect(google).toHaveAttribute('data-state', 'signedIn', { timeout: 15_000 });
  await page.keyboard.press('Escape');

  const open = page.getByTestId('v3-add-drive').filter({ hasText: 'Open Google Drive' });
  await expect(open).toBeVisible();
  const picker = page.waitForEvent('popup');
  await open.click();
  await (await picker).waitForEvent('close', { timeout: 15_000 }).catch(() => undefined);

  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  // The text file the Picker handed back is not a photo: two photos, not three.
  await expect(page.getByTestId('v3-tile')).toHaveCount(2, { timeout: 60_000 });

  // drive.file only, the implicit web sign-in (no secret), and Drive calls only by the picked ids, always signed.
  expect(calls.filter((c) => c.startsWith('authorize'))).toEqual(Array(2).fill('authorize token https://www.googleapis.com/auth/drive.file'));
  const drive = calls.filter((c) => !c.startsWith('authorize'));
  expect(drive.length).toBeGreaterThanOrEqual(4);
  expect(drive.every((c) => /^GET (1PuffinAbCdEfGh|1GannetAbCdEfGh) (meta|media) auth$/.test(c))).toBe(true);
  expect(drive.some((c) => c.endsWith('media auth'))).toBe(true);

  // Back on Add, Google Drive is the way used last.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Add/ }).click();
  await expect(page.getByTestId('v3-add-ways')).toHaveAttribute('data-first', 'googledrive');
  await context.setOffline(true);
  await expect(page.getByTestId('v3-add-ways')).toHaveAttribute('data-first', 'photos');
  await expect(page.getByTestId('v3-add-photos')).toHaveClass(/v3-primary/);
  await expect(open).toBeVisible();
  await expect(open).toBeEnabled();
  await expect(open).not.toHaveClass(/v3-primary/);
  expect(await page.evaluate(() => localStorage.getItem('inflight.v3.addWay'))).toBe('googledrive');
  await context.setOffline(false);
  await expect(page.getByTestId('v3-add-ways')).toHaveAttribute('data-first', 'googledrive');
  await expect(open).toHaveClass(/v3-primary/);
  expect(errors).toEqual([]);
});

test('the picker page refuses to send an answer anywhere but this computer\'s InFlight listener', async ({ page }) => {
  await page.goto('/drive-picker.html#mode=desktop&state=s&client=c&key=k&app=1&back=https%3A%2F%2Fevil.example%2Fcollect');
  await expect(page.locator('#m')).toHaveText('This request did not come from InFlight on this computer.');
  expect(page.url()).toContain('/drive-picker.html');
});

import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Settings › Bring your own › Drives, then Add › "Add your photos" › Open Dropbox: connect through the real pop-up and
 * callback page, look through folders, choose photos and open them where they are. Dropbox itself is a stand-in answered
 * here (the build carries a test registration, playwright.config.ts): every call is recorded, and only sign-in, listing,
 * metadata and download calls may be made. Nothing is uploaded, moved or deleted. OneDrive is not registered in this
 * build, and its row says so instead of offering a sign-in.
 */
const PHOTOS = [
  { name: 'Puffin.jpg', bytes: readFileSync('tests/fixtures/exif-photo.jpg') },
  { name: 'Gannet.jpg', bytes: readFileSync('tests/fixtures/gps-london.jpg') },
];
const WHEN = '2026-11-30T10:00:00Z';

async function fakeDropbox(page: Page) {
  const calls: string[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
  const preflight = (route: Route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, GET' } });
  // The sign-in page: the person agrees, and Dropbox sends them back to InFlight's callback with a one-time code.
  await page.context().route('https://www.dropbox.com/oauth2/authorize**', async (route) => {
    const url = new URL(route.request().url());
    calls.push(`authorize ${url.searchParams.get('scope')}`);
    const back = new URL(url.searchParams.get('redirect_uri')!);
    back.searchParams.set('code', 'one-time-code');
    back.searchParams.set('state', url.searchParams.get('state')!);
    await route.fulfill({ status: 302, headers: { Location: back.toString() } });
  });
  await page.context().route('https://api.dropboxapi.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return preflight(route);
    const path = new URL(request.url()).pathname;
    calls.push(path);
    if (path === '/oauth2/token') return json(route, { access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 14_400 });
    const body = request.postDataJSON() as { path?: string };
    if (path === '/2/files/list_folder' && body.path === '') return json(route, { entries: [{ '.tag': 'folder', name: 'Shoot', path_display: '/Shoot' }], has_more: false, cursor: '' });
    if (path === '/2/files/list_folder' && body.path === '/Shoot') {
      return json(route, { has_more: false, cursor: '', entries: [
        ...PHOTOS.map((photo, i) => ({ '.tag': 'file', name: photo.name, path_display: `/Shoot/${photo.name}`, size: photo.bytes.length, client_modified: WHEN, rev: `rev${i}` })),
        { '.tag': 'file', name: 'Puffin.xmp', path_display: '/Shoot/Puffin.xmp', size: 40, client_modified: WHEN, rev: 'x' },
      ] });
    }
    if (path === '/2/files/get_metadata') {
      const i = PHOTOS.findIndex((photo) => `/Shoot/${photo.name}` === body.path);
      return i < 0 ? json(route, { error_summary: 'path/not_found' }, 409) : json(route, { '.tag': 'file', size: PHOTOS[i].bytes.length, client_modified: WHEN, rev: `rev${i}` });
    }
    return json(route, { error_summary: 'unexpected' }, 400);
  });
  await page.context().route('https://content.dropboxapi.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return preflight(route);
    const path = new URL(request.url()).pathname;
    const arg = JSON.parse((await request.allHeaders())['dropbox-api-arg'] ?? '{}') as { path?: string };
    calls.push(`${path} ${arg.path}`);
    const i = Number(/^rev:rev(\d)$/.exec(arg.path ?? '')?.[1] ?? -1);
    if (path !== '/2/files/download' || !PHOTOS[i]) return json(route, { error_summary: 'unexpected' }, 400);
    const range = /bytes=0-(\d+)/.exec((await request.allHeaders()).range ?? '');
    const bytes = range ? PHOTOS[i].bytes.subarray(0, Number(range[1]) + 1) : PHOTOS[i].bytes;
    return route.fulfill({ status: range ? 206 : 200, body: bytes, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/octet-stream' } });
  });
  return calls;
}

test('Drives › Dropbox: connect in Settings, then Add › Open Dropbox adds photos where they are (read only), and comes first next time', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const calls = await fakeDropbox(page);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  // No drive connected: Add photos comes first and there is no drive button; "Connect a drive" opens Settings › Drives.
  const ways = page.getByTestId('v3-add-ways');
  await expect(ways).toContainText('Add your photos');
  await expect(ways).toHaveAttribute('data-first', 'photos');
  await expect(page.getByTestId('v3-add-drive')).toHaveCount(0);
  await page.getByTestId('v3-add-connect').click();
  const drives = page.getByTestId('v3-drives');
  await expect(drives).toBeVisible();
  await expect(drives).toContainText('Read only');
  const dropbox = drives.locator('[data-drive="dropbox"]');
  await expect(dropbox).toHaveAttribute('data-state', 'signedOut');
  // OneDrive is not registered in this build: no sign-in that leads nowhere, and it says so.
  const onedrive = drives.locator('[data-drive="onedrive"]');
  await expect(onedrive).toContainText('Signing in to OneDrive is not set up in this copy of InFlight yet.');
  await expect(onedrive.getByRole('button')).toHaveCount(0);

  const popup = page.waitForEvent('popup');
  await dropbox.getByTestId('v3-drive-connect').click();
  await (await popup).waitForEvent('close', { timeout: 15_000 }).catch(() => undefined);
  await expect(dropbox).toHaveAttribute('data-state', 'signedIn', { timeout: 15_000 });
  await expect(dropbox).toContainText('Connected on this device.');
  await page.keyboard.press('Escape');
  await expect(drives).toBeHidden();

  // Add now has Open Dropbox.
  const open = page.getByTestId('v3-add-drive');
  await expect(open).toContainText('Open Dropbox');
  await expect(page.getByTestId('v3-add-connect')).toContainText('Connect another drive');
  await open.click();
  const sheet = page.getByTestId('v3-cloud-browser');
  await expect(sheet).toBeVisible({ timeout: 15_000 });
  await expect(sheet).toContainText('Originals stay in Dropbox.');
  await expect(page.getByTestId('v3-cloud-up')).toBeDisabled();
  await page.getByTestId('v3-cloud-folder').filter({ hasText: 'Shoot' }).click();
  await expect(page.getByTestId('v3-cloud-crumbs')).toContainText('Shoot');
  await expect(page.getByTestId('v3-cloud-photo')).toHaveCount(2);
  await expect(sheet).toContainText('Other files here, not photos: 1');
  await expect(page.getByTestId('v3-cloud-add')).toBeDisabled();
  await page.getByTestId('v3-cloud-all').click();
  await expect(page.getByTestId('v3-cloud-chosen')).toHaveText('Chosen: 2');
  await page.getByTestId('v3-cloud-add').click();
  await expect(sheet).toBeHidden();

  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(2, { timeout: 60_000 });

  // Read only, and exactly the versions listed: sign-in, listing, metadata and downloads by rev. Nothing else.
  expect(calls[0]).toBe('authorize files.metadata.read files.content.read account_info.read');
  expect(calls).toContain('/oauth2/token');
  const downloads = calls.filter((call) => call.startsWith('/2/files/download'));
  expect(downloads.length).toBeGreaterThanOrEqual(2);
  expect(downloads.every((call) => / rev:rev[01]$/.test(call))).toBe(true);
  expect(calls.every((call) => /^(authorize |\/oauth2\/token$|\/2\/files\/(list_folder|get_metadata)$|\/2\/files\/download )/.test(call))).toBe(true);

  // Back on Add, the way used last comes first and is the main button, and says so in words.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Add/ }).click();
  await expect(ways).toHaveAttribute('data-first', 'dropbox');
  await expect(open).toHaveClass(/v3-primary/);
  await expect(open).toContainText('last used');

  // Disconnect in Settings forgets the sign-in here; the button leaves Add and Add photos comes first again.
  await page.getByTestId('v3-add-connect').click();
  await dropbox.getByTestId('v3-drive-disconnect').click();
  await expect(dropbox).toHaveAttribute('data-state', 'signedOut');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-add-drive')).toHaveCount(0);
  await expect(ways).toHaveAttribute('data-first', 'photos');
  expect(errors).toEqual([]);
});

test('Drives › Dropbox: a refused sign-in says so calmly and changes nothing', async ({ page }) => {
  await page.context().route('https://www.dropbox.com/oauth2/authorize**', async (route) => {
    const url = new URL(route.request().url());
    const back = new URL(url.searchParams.get('redirect_uri')!);
    back.searchParams.set('error', 'access_denied');
    back.searchParams.set('state', url.searchParams.get('state')!);
    await route.fulfill({ status: 302, headers: { Location: back.toString() } });
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-connect').click();
  const dropbox = page.getByTestId('v3-drives').locator('[data-drive="dropbox"]');
  await dropbox.getByTestId('v3-drive-connect').click();
  await expect(dropbox).toContainText('Signing in to Dropbox did not finish. Nothing was changed.', { timeout: 15_000 });
  await expect(dropbox).toHaveAttribute('data-state', 'signedOut');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-add-drive')).toHaveCount(0);
});

test('Drives: offline, Connect waits and says so', async ({ page, context }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-connect').click();
  await context.setOffline(true);
  const dropbox = page.getByTestId('v3-drives').locator('[data-drive="dropbox"]');
  await expect(dropbox.getByTestId('v3-drive-connect')).toBeDisabled();
  await expect(dropbox).toContainText("You're offline. Connect Dropbox when you're back online.");
  await context.setOffline(false);
  await expect(dropbox.getByTestId('v3-drive-connect')).toBeEnabled();
});

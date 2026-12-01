import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * A browser that keeps no file handles (as Firefox and Safari): a project of Dropbox photos still reopens them from
 * Dropbox, with no file picker; a photo no longer there is listed, and Find moved photos is not offered where the
 * browser cannot choose a folder. Dropbox is a stand-in answered here (read only: listing, metadata, downloads).
 */
const PHOTOS = [
  { name: 'Puffin.jpg', bytes: readFileSync('tests/fixtures/exif-photo.jpg') },
  { name: 'Gannet.jpg', bytes: readFileSync('tests/fixtures/gps-london.jpg') },
];
const WHEN = '2026-11-30T10:00:00Z';

async function fakeDropbox(page: Page) {
  const state = { gone: new Set<string>(), downloads: 0 };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
  const preflight = (route: Route) => route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, GET' } });
  await page.context().route('https://api.dropboxapi.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return preflight(route);
    const path = new URL(request.url()).pathname;
    const body = request.postDataJSON() as { path?: string };
    if (path === '/2/files/list_folder' && body.path === '') return json(route, { entries: [{ '.tag': 'folder', name: 'Shoot', path_display: '/Shoot' }], has_more: false, cursor: '' });
    if (path === '/2/files/list_folder' && body.path === '/Shoot') {
      return json(route, { has_more: false, cursor: '', entries: PHOTOS.map((p, i) => ({ '.tag': 'file', name: p.name, path_display: `/Shoot/${p.name}`, size: p.bytes.length, client_modified: WHEN, rev: `rev${i}` })) });
    }
    if (path === '/2/files/get_metadata') {
      const i = PHOTOS.findIndex((p) => `/Shoot/${p.name}` === body.path);
      if (i < 0 || state.gone.has(PHOTOS[i].name)) return json(route, { error_summary: 'path/not_found' }, 409);
      return json(route, { '.tag': 'file', size: PHOTOS[i].bytes.length, client_modified: WHEN, rev: `rev${i}` });
    }
    return json(route, { error_summary: 'unexpected' }, 400);
  });
  await page.context().route('https://content.dropboxapi.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return preflight(route);
    const arg = JSON.parse((await request.allHeaders())['dropbox-api-arg'] ?? '{}') as { path?: string };
    const i = Number(/^rev:rev(\d)$/.exec(arg.path ?? '')?.[1] ?? -1);
    if (!PHOTOS[i]) return json(route, { error_summary: 'unexpected' }, 400);
    state.downloads += 1;
    const range = /bytes=0-(\d+)/.exec((await request.allHeaders()).range ?? '');
    const bytes = range ? PHOTOS[i].bytes.subarray(0, Number(range[1]) + 1) : PHOTOS[i].bytes;
    return route.fulfill({ status: range ? 206 : 200, body: bytes, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/octet-stream' } });
  });
  return state;
}

test('no file handles here: a Dropbox project reopens from Dropbox with no picker; a missing photo is listed, with no Find offered', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let choosers = 0;
  page.on('filechooser', () => { choosers += 1; });
  await page.addInitScript(() => {
    // As Firefox and Safari: no file or folder handles, none from drops.
    for (const name of ['showOpenFilePicker', 'showDirectoryPicker', 'showSaveFilePicker']) delete (window as unknown as Record<string, unknown>)[name];
    if (typeof DataTransferItem !== 'undefined') delete (DataTransferItem.prototype as unknown as Record<string, unknown>).getAsFileSystemHandle;
    // Signed in to Dropbox on this device already (the stand-in's token).
    if (!localStorage.getItem('seeded')) {
      localStorage.setItem('kestrel.cloud-tokens.v1.v3-photos-dropbox', JSON.stringify({ accessToken: 'test-access', refreshToken: 'test-refresh', expiresAt: Date.now() + 3_600_000 }));
      localStorage.setItem('seeded', '1');
    }
  });
  const dropbox = await fakeDropbox(page);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  // Add the two photos from Dropbox (the button is on Add's Dropbox card, or Add's "Open Dropbox").
  await page.locator('[data-testid="v3-source-cloud"], [data-testid="v3-add-drive"][data-way="dropbox"]').first().click();
  await page.getByTestId('v3-cloud-folder').filter({ hasText: 'Shoot' }).click();
  await page.getByTestId('v3-cloud-all').click();
  await page.getByTestId('v3-cloud-add').click();
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(2, { timeout: 60_000 });

  // Where they are is kept in this browser as their Dropbox links (written in the background; waited for here).
  const kept = () => page.evaluate(() => new Promise<string[]>((resolve) => {
    const req = indexedDB.open('inflight-v3-files', 1);
    req.onsuccess = () => {
      try {
        const all = req.result.transaction('projects', 'readonly').objectStore('projects').getAll();
        all.onsuccess = () => { resolve((all.result as { files: { path: string }[] }[]).flatMap((p) => p.files.map((f) => f.path))); req.result.close(); };
        all.onerror = () => resolve([]);
      } catch { resolve([]); }
    };
    req.onerror = () => resolve([]);
  }));
  await expect.poll(async () => (await kept()).sort()).toEqual(['dropbox:/Shoot/Gannet.jpg', 'dropbox:/Shoot/Puffin.jpg']);

  // The window is closed and opened again: the project reopens its photos from Dropbox, with no picker.
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const before = dropbox.downloads;
  await page.getByTestId('v3-project').first().locator('.v3-project-open').click();
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  if (await stack.isChecked()) await stack.uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(2, { timeout: 60_000 });
  expect(dropbox.downloads).toBeGreaterThan(before);

  // One photo is no longer in Dropbox: the other opens, the missing one is listed, and no Find is offered here.
  dropbox.gone.add('Gannet.jpg');
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-project').first().locator('.v3-project-open').click();
  const card = page.getByTestId('v3-relink');
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Gannet.jpg');
  await expect(page.getByTestId('v3-relink-button')).toHaveCount(0);
  expect(choosers).toBe(0);
  expect(errors).toEqual([]);
});

import { readFileSync } from 'node:fs';
import { expect, test, type Route } from '@playwright/test';

/**
 * Settings › Drives › NAS (WebDAV), then Add › Open NAS, in a browser: connect with an address, user and password (tried
 * before anything is kept), look through folders, choose photos and open them where they are. The NAS is a stand-in
 * answered here; every call is recorded, and only PROPFIND and GET with the user's login may be sent. Nothing on the NAS
 * is written, moved or deleted.
 */
const PHOTOS = [
  { name: 'Puffin.jpg', bytes: readFileSync('tests/fixtures/exif-photo.jpg') },
  { name: 'Gannet.jpg', bytes: readFileSync('tests/fixtures/gps-london.jpg') },
];
const WHEN = 'Sun, 30 Nov 2026 10:00:00 GMT';
const BASE = 'https://nas.example.test/photo';
const cors = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Depth, Content-Type, Range',
  'Access-Control-Allow-Methods': 'GET, PROPFIND', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range',
};
const entry = (href: string, folder: boolean, size?: number) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>`
  + `<d:resourcetype>${folder ? '<d:collection/>' : ''}</d:resourcetype>${size === undefined ? '' : `<d:getcontentlength>${size}</d:getcontentlength><d:getlastmodified>${WHEN}</d:getlastmodified>`}`
  + '</d:prop></d:propstat></d:response>';
const multistatus = (entries: string[]) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${entries.join('')}</d:multistatus>`;

test('Drives › NAS: connect (tried first), then Add › Open NAS lists folders and adds photos where they are (read only)', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const calls: string[] = [];
  const login = `Basic ${Buffer.from('photos:right-password').toString('base64')}`;
  await context.route(`${BASE}/**`, async (route: Route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const headers = await request.allHeaders();
    const path = decodeURIComponent(new URL(request.url()).pathname);
    calls.push(`${request.method()} ${path} ${headers.depth ?? ''}`.trim());
    if (headers.authorization !== login) return route.fulfill({ status: 401, headers: cors });
    if (request.method() === 'PROPFIND') {
      if (path === '/photo/' || path === '/photo') {
        const body = headers.depth === '0' ? multistatus([entry('/photo/', true)]) : multistatus([entry('/photo/', true), entry('/photo/Shoot/', true), entry('/photo/@eaDir/', true)]);
        return route.fulfill({ status: 207, headers: { ...cors, 'Content-Type': 'application/xml' }, body });
      }
      if (path === '/photo/Shoot') {
        return route.fulfill({ status: 207, headers: { ...cors, 'Content-Type': 'application/xml' }, body: multistatus([
          entry('/photo/Shoot/', true), ...PHOTOS.map((p) => entry(`/photo/Shoot/${p.name}`, false, p.bytes.length)), entry('/photo/Shoot/notes.txt', false, 5),
        ]) });
      }
      const photo = PHOTOS.find((p) => path === `/photo/Shoot/${p.name}`);
      if (photo) return route.fulfill({ status: 207, headers: { ...cors, 'Content-Type': 'application/xml' }, body: multistatus([entry(`/photo/Shoot/${photo.name}`, false, photo.bytes.length)]) });
      return route.fulfill({ status: 404, headers: cors });
    }
    const photo = PHOTOS.find((p) => path === `/photo/Shoot/${p.name}`);
    if (request.method() !== 'GET' || !photo) return route.fulfill({ status: 405, headers: cors });
    const range = /bytes=0-(\d+)/.exec(headers.range ?? '');
    const bytes = range ? photo.bytes.subarray(0, Number(range[1]) + 1) : photo.bytes;
    return route.fulfill({ status: range ? 206 : 200, body: bytes, headers: { ...cors, 'Content-Type': 'application/octet-stream' } });
  });

  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-connect').click();
  const nas = page.getByTestId('v3-drives').locator('[data-drive="nas"]');
  await expect(nas).toHaveAttribute('data-state', 'signedOut');
  await nas.getByTestId('v3-drive-connect').click();
  const form = page.getByTestId('v3-nas-form');
  // In a browser the password is kept for this tab only, and the form says so.
  await expect(form).toContainText('kept for this tab only');
  await form.getByTestId('v3-nas-url').fill('http://nas.example.test/photo');
  await form.getByTestId('v3-nas-user').fill('photos');
  await form.getByTestId('v3-nas-password').fill('wrong');
  await form.getByTestId('v3-nas-connect').click();
  // Plain http to an address on the internet is refused before anything is sent.
  await expect(page.getByTestId('v3-nas-problems')).toContainText('Use https://');
  expect(calls).toEqual([]);
  await form.getByTestId('v3-nas-url').fill(BASE);
  await form.getByTestId('v3-nas-connect').click();
  await expect(page.getByTestId('v3-nas-problems')).toContainText('did not accept that user name and password');
  await expect(nas).toHaveAttribute('data-state', 'signedOut');
  await form.getByTestId('v3-nas-password').fill('right-password');
  await form.getByTestId('v3-nas-connect').click();
  await expect(nas).toHaveAttribute('data-state', 'signedIn', { timeout: 15_000 });
  await expect(page.getByTestId('v3-nas-place')).toHaveText(BASE);
  await page.keyboard.press('Escape');

  const open = page.getByTestId('v3-add-drive').filter({ hasText: 'Open NAS' });
  await open.click();
  const sheet = page.getByTestId('v3-cloud-browser');
  await expect(sheet).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('v3-cloud-folder')).toHaveCount(1);
  await page.getByTestId('v3-cloud-folder').filter({ hasText: 'Shoot' }).click();
  await expect(page.getByTestId('v3-cloud-photo')).toHaveCount(2);
  await expect(sheet).toContainText('Other files here, not photos: 1');
  await page.getByTestId('v3-cloud-all').click();
  await page.getByTestId('v3-cloud-add').click();
  await expect(sheet).toBeHidden();

  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(2, { timeout: 60_000 });

  // Read only: PROPFIND and GET, nothing else (no PUT, MKCOL, MOVE, DELETE).
  expect(calls.every((call) => /^(PROPFIND|GET) /.test(call))).toBe(true);
  expect(calls.some((call) => call.startsWith('GET /photo/Shoot/'))).toBe(true);
  expect(errors).toEqual([]);
});

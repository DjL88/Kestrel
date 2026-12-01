import assert from 'node:assert/strict';
import { test } from 'node:test';

// V2's token store keeps sign-ins in localStorage; a plain map stands in for it here.
const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); },
};
const { cloudLinkedFile, isSignedIn, listCloudFolder, signOutOfPhotoSource, SourceError, statCloud } = await import('./cloudPhotoSources.ts');
const { rememberTokens } = await import('./oauthSession.ts');

const reply = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(body === undefined ? null : body instanceof Uint8Array ? (body as BodyInit) : JSON.stringify(body), { status, headers });
const signIn = (kind: 'dropbox' | 'onedrive') => rememberTokens(`v3-photos-${kind}`, { accessToken: `token-${kind}`, refreshToken: 'r', expiresAt: Date.now() + 3_600_000 });

const RAW = new Uint8Array(1000).map((_, i) => i % 251);
const WHEN = '2026-11-30T10:00:00Z';

/** A tiny read-only Dropbox: one folder with a RAW, a sidecar and a sub-folder, listed in two pages. */
function fakeDropbox(file = { size: RAW.length, rev: 'rev1', when: WHEN }) {
  const calls: { url: string; auth: string; arg?: unknown; range?: string; body?: unknown }[] = [];
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    const arg = headers['Dropbox-API-Arg'] ? JSON.parse(headers['Dropbox-API-Arg']) : undefined;
    calls.push({ url, auth: headers.Authorization, arg, range: headers.Range, body });
    if (url.endsWith('/files/list_folder')) return reply(200, { entries: [{ '.tag': 'folder', name: 'Birds', path_display: '/Shoot/Birds' }], has_more: true, cursor: 'c1' });
    if (url.endsWith('/files/list_folder/continue')) {
      return reply(200, { entries: [
        { '.tag': 'file', name: 'DSC_1.NEF', path_display: '/Shoot/DSC_1.NEF', size: RAW.length, client_modified: WHEN },
        { '.tag': 'file', name: 'DSC_1.xmp', path_display: '/Shoot/DSC_1.xmp', size: 10 },
      ], has_more: false, cursor: '' });
    }
    if (url.endsWith('/files/get_metadata')) return body.path === '/Shoot/DSC_1.NEF' ? reply(200, { '.tag': 'file', size: file.size, client_modified: file.when, rev: file.rev }) : reply(409, { error: { '.tag': 'path' } });
    if (url.endsWith('/files/download')) {
      if (arg.path !== `rev:${file.rev}`) return reply(409, {});
      const end = headers.Range ? Number(/bytes=0-(\d+)/.exec(headers.Range)![1]) + 1 : RAW.length;
      return reply(headers.Range ? 206 : 200, RAW.slice(0, end));
    }
    return reply(500);
  };
  return { calls, fetchImpl };
}

test('Dropbox: lists one folder (every page), photos only, with the person\'s token; nothing but read calls', async () => {
  signIn('dropbox');
  assert.equal(isSignedIn('dropbox'), true);
  const dropbox = fakeDropbox();
  const listing = await listCloudFolder('dropbox', '/Shoot', dropbox.fetchImpl);
  assert.deepEqual(listing.folders, [{ name: 'Birds', path: '/Shoot/Birds' }]);
  assert.deepEqual(listing.photos.map((photo) => photo.name), ['DSC_1.NEF']);
  assert.equal(listing.others, 1);
  assert.deepEqual(dropbox.calls[0].body, { path: '/Shoot', recursive: false, limit: 1000 });
  assert.ok(dropbox.calls.every((call) => call.auth === 'Bearer token-dropbox'));
  assert.ok(dropbox.calls.every((call) => /list_folder|get_metadata|download/.test(call.url)), 'only read calls');
  // The top of the account is "" to Dropbox.
  await listCloudFolder('dropbox', '/', dropbox.fetchImpl);
  assert.deepEqual(dropbox.calls.at(-2)!.body, { path: '', recursive: false, limit: 1000 });
});

test('Dropbox: a linked photo checks the file is unchanged, then reads exactly that version (whole, or just its start)', async () => {
  signIn('dropbox');
  const dropbox = fakeDropbox();
  const photo = { name: 'DSC_1.NEF', path: '/Shoot/DSC_1.NEF', size: RAW.length, lastModified: Date.parse(WHEN) };
  const file = cloudLinkedFile('dropbox', photo, dropbox.fetchImpl);
  assert.equal(file.path, 'dropbox:/Shoot/DSC_1.NEF');
  assert.equal(file.name, 'DSC_1.NEF');
  const head = await file.head(64);
  assert.deepEqual([...head], [...RAW.slice(0, 64)]);
  assert.equal(dropbox.calls.at(-1)!.range, 'bytes=0-63');
  const whole = await file.read();
  assert.equal(whole.size, RAW.length);
  assert.deepEqual(new Uint8Array(await whole.arrayBuffer()), RAW);
  assert.deepEqual(dropbox.calls.at(-1)!.arg, { path: 'rev:rev1' });
});

test('Dropbox: a photo replaced in the service (other size or time) is refused, never read as the wrong file', async () => {
  signIn('dropbox');
  const photo = { name: 'DSC_1.NEF', path: '/Shoot/DSC_1.NEF', size: RAW.length, lastModified: Date.parse(WHEN) };
  for (const changed of [{ size: RAW.length + 1, rev: 'rev2', when: WHEN }, { size: RAW.length, rev: 'rev2', when: '2026-12-01T10:00:00Z' }]) {
    const dropbox = fakeDropbox(changed);
    await assert.rejects(cloudLinkedFile('dropbox', photo, dropbox.fetchImpl).read(), (error: unknown) => error instanceof SourceError && error.reason === 'changed');
    assert.ok(!dropbox.calls.some((call) => call.url.endsWith('/download')), 'nothing downloaded');
  }
  const gone = fakeDropbox();
  assert.equal(await statCloud('dropbox', '/Shoot/Gone.NEF', gone.fetchImpl), null);
});

test('OneDrive: lists by path through Microsoft Graph, follows pages, reads the item by id', async () => {
  signIn('onedrive');
  const seen: { url: string; auth: string; range?: string }[] = [];
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    seen.push({ url, auth: headers.Authorization, range: headers.Range });
    if (url.startsWith('https://graph.microsoft.com/v1.0/me/drive/root:/Pictures:/children')) {
      return reply(200, { value: [{ name: 'Gulls', folder: {} }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/page2' });
    }
    if (url === 'https://graph.microsoft.com/v1.0/page2') return reply(200, { value: [{ name: 'IMG_1.CR3', size: RAW.length, file: {}, lastModifiedDateTime: WHEN }] });
    if (url.startsWith('https://graph.microsoft.com/v1.0/me/drive/root:/Pictures/IMG_1.CR3:')) return reply(200, { id: 'ITEM1', size: RAW.length, file: {}, lastModifiedDateTime: WHEN });
    if (url === 'https://graph.microsoft.com/v1.0/me/drive/items/ITEM1/content') return reply(200, RAW);
    return reply(404);
  };
  const listing = await listCloudFolder('onedrive', '/Pictures', fetchImpl);
  assert.deepEqual(listing.folders.map((f) => f.path), ['/Pictures/Gulls']);
  assert.deepEqual(listing.photos.map((p) => p.path), ['/Pictures/IMG_1.CR3']);
  const file = cloudLinkedFile('onedrive', listing.photos[0], fetchImpl);
  assert.equal(file.path, 'onedrive:/Pictures/IMG_1.CR3');
  assert.equal((await file.read()).size, RAW.length);
  // A service that ignores Range and sends the whole file: only the start is handed on.
  assert.equal((await file.head(16)).byteLength, 16);
  assert.ok(seen.every((call) => call.auth === 'Bearer token-onedrive'));
});

test('signed out, or refused by the service: the reason is "sign in again", never an empty list', async () => {
  signIn('dropbox');
  const refused = async () => reply(401, {});
  await assert.rejects(listCloudFolder('dropbox', '/', refused), (error: unknown) => error instanceof SourceError && error.reason === 'signIn');
  const offline = async () => { throw new TypeError('network'); };
  await assert.rejects(listCloudFolder('dropbox', '/', offline), (error: unknown) => error instanceof SourceError && error.reason === 'offline');
  const busy = async () => reply(429, {});
  await assert.rejects(listCloudFolder('dropbox', '/', busy), (error: unknown) => error instanceof SourceError && error.reason === 'busy');
  signOutOfPhotoSource('dropbox');
  assert.equal(isSignedIn('dropbox'), false);
  await assert.rejects(listCloudFolder('dropbox', '/', fakeDropbox().fetchImpl), (error: unknown) => error instanceof SourceError && error.reason === 'signIn');
});

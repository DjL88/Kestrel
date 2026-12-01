import test from 'node:test';
import assert from 'node:assert/strict';
import { GalleryStore } from '../src/gallery.ts';
import { MemorySafeCopyStorage } from '../src/safeCopy.ts';
import { newLicence } from '../src/store.ts';
import { MemoryFirestore } from './memoryFirestore.ts';
import { startHarness } from './helpers.ts';

/**
 * Client picks on previews (owner-approved, 1 Dec 2026): a Pro account sends photos to a client with no shared project
 * (collaboration stays off); the client opens the same /gallery link and picks; the picks come back to the owner only.
 */
const sha = 'b'.repeat(64);
const photo = (n: number) => `${String(n).repeat(64).slice(0, 64)}`; // a hashed photo id, as the app sends (never a file name)

async function harness(extras: { requireAdminSwitch?: boolean } = {}) {
  const db = new MemoryFirestore();
  const storage = new MemorySafeCopyStorage();
  // No collab store at all: personal links must not need shared projects.
  const h = await startHarness(undefined, undefined, { gallery: new GalleryStore(db, storage), ...extras });
  const pro = await h.app.createAccount('pro@example.test', 'a-long-password-123', 'user');
  await h.app.store.insertLicence(newLicence('lic-pro', 'subscriber', h.clock.now, { accountId: pro }));
  const token = (await h.app.issueSession(pro, 'user')).accessToken;
  const freeId = await h.app.createAccount('free@example.test', 'a-long-password-123', 'user');
  const free = (await h.app.issueSession(freeId, 'user')).accessToken;
  const post = (path: string, body?: object, t: string = token) => h.call('POST', path, { token: t, body });
  return { h, storage, token, free, post };
}

test('Pro sends previews with no shared project; the client opens and picks; the picks come back to the owner only', async () => {
  const ctx = await harness();
  try {
    const made = await ctx.post('/v1/me/galleries', { name: 'Skomer selects', photoIds: [photo(1), photo(2)], allowFavourites: true, allowApproval: true });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const { galleryId, linkToken } = made.body;
    assert.equal((await ctx.post(`/v1/me/galleries/${galleryId}/photos/${photo(1)}/upload-url`, { sha256: sha, bytes: 400_000 })).status, 200);
    assert.equal((await ctx.post(`/v1/me/galleries/${galleryId}/photos/${photo(1)}/commit`)).status, 200);

    // The client: no account, the same public page and endpoints.
    const open = await ctx.h.call('POST', '/v1/gallery/open', { body: { token: linkToken } });
    assert.equal(open.status, 200);
    assert.deepEqual(open.body.photos.map((p: { photoId: string }) => p.photoId), [photo(1)]);
    assert.equal((await ctx.h.call('POST', '/v1/gallery/feedback', { body: { token: linkToken, visitor: 'client-1', photoId: photo(1), kind: 'favourite' } })).status, 200);

    const picks = await ctx.h.call('GET', `/v1/me/galleries/${galleryId}/feedback`, { token: ctx.token });
    assert.deepEqual(picks.body.favourites, { [photo(1)]: 1 });
    const listed = await ctx.h.call('GET', '/v1/me/galleries', { token: ctx.token });
    assert.deepEqual(listed.body.galleries.map((g: { name: string; published: number }) => [g.name, g.published]), [['Skomer selects', 1]]);

    // Nobody else sees or changes it.
    assert.equal((await ctx.h.call('GET', `/v1/me/galleries/${galleryId}/feedback`, { token: ctx.h.user.token })).status, 404);
    assert.equal((await ctx.post(`/v1/me/galleries/${galleryId}/revoke`, undefined, ctx.h.user.token)).status, 404);
    assert.deepEqual((await ctx.h.call('GET', '/v1/me/galleries', { token: ctx.h.user.token })).body.galleries, []);

    // Revoked: the link closes and its previews are deleted.
    assert.equal((await ctx.post(`/v1/me/galleries/${galleryId}/revoke`)).status, 200);
    assert.notEqual((await ctx.h.call('POST', '/v1/gallery/open', { body: { token: linkToken } })).status, 200);
    assert.equal(ctx.storage.has(`galleries/${galleryId}/${photo(1)}.jpg`), false);
  } finally { await ctx.h.close(); }
});

test('Free cannot send (403) but can always list; off until the owner switches it on; not set up is 503', async () => {
  const ctx = await harness({ requireAdminSwitch: true });
  try {
    assert.deepEqual((await ctx.h.call('GET', '/v1/me/galleries/status', { token: ctx.token })).body, { available: false, pro: false });
    const off = await ctx.post('/v1/me/galleries', { name: 'x', photoIds: [photo(3)] });
    assert.equal(off.status, 503);
    assert.equal(off.body.error.code, 'CLIENT_PICKS_OFF');
    assert.equal((await ctx.post('/v1/admin/switches/set', { key: 'client-picks', on: true }, ctx.h.adminToken)).status, 200);
    assert.equal((await ctx.post('/v1/me/galleries', { name: 'x', photoIds: [photo(3)] })).status, 200);
    assert.deepEqual((await ctx.h.call('GET', '/v1/me/galleries/status', { token: ctx.token })).body, { available: true, pro: true });
    assert.deepEqual((await ctx.h.call('GET', '/v1/me/galleries/status', { token: ctx.free })).body, { available: true, pro: false });
    const free = await ctx.post('/v1/me/galleries', { name: 'x', photoIds: [photo(3)] }, ctx.free);
    assert.equal(free.status, 403);
    assert.equal(free.body.error.code, 'CLIENT_PICKS_NOT_PRO');
    assert.equal((await ctx.h.call('GET', '/v1/me/galleries', { token: ctx.free })).status, 200);
  } finally { await ctx.h.close(); }
  const bare = await startHarness();
  try {
    assert.equal((await bare.call('GET', '/v1/me/galleries', { token: bare.user.token })).status, 503);
  } finally { await bare.close(); }
});

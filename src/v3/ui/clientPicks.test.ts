/** Send to a client for picks: ids, link, how many go, filmstrip size. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLIENT_MAX_PHOTOS, clientLink, clientPhotoId, photosToSend, thumbSize } from './clientPicks';

const photo = (name: string, size = 30_000_000, takenAt: number | undefined = 1_700_000_000_000) => ({ name, size, exif: { takenAt } as never });

test('a photo\'s id is a hash of its name, size and capture time: the same file gets the same id, and no name is in it', () => {
  const a = clientPhotoId(photo('DSC_0001.NEF'));
  assert.equal(a, clientPhotoId(photo('DSC_0001.NEF')));
  assert.notEqual(a, clientPhotoId(photo('DSC_0001.NEF', 30_000_001)));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(a, /DSC/);
  // The server's photo id rule (appShared.ts PhotoId) accepts it.
  assert.match(a, /^[A-Za-z0-9_-]{1,96}$/);
});

test('the client\'s link is the site\'s /gallery page with the secret after #, so the browser never sends it to a server', () => {
  assert.equal(clientLink('https://inflight.studio/', 'tok en'), 'https://inflight.studio/gallery#t=tok%20en');
});

test('at most 200 photos go in one link, the rest are said', () => {
  const many = Array.from({ length: CLIENT_MAX_PHOTOS + 5 }, (_, i) => ({ id: String(i) }));
  const { send, left } = photosToSend(many);
  assert.equal(send.length, CLIENT_MAX_PHOTOS);
  assert.equal(left, 5);
});

test('the filmstrip picture is at most 400 px on the long edge, never enlarged', () => {
  assert.deepEqual(thumbSize(2048, 1365), { width: 400, height: 267 });
  assert.deepEqual(thumbSize(300, 200), { width: 300, height: 200 });
});

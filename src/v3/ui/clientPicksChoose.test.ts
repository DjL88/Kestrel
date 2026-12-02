/** The client's picks back in Choose: which links, matching photos, and nothing changed without a press. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientPicked, forgetLink, linksFor, notYetPicked, rememberLink } from './clientPicksChoose';
import { clientPhotoId } from './clientPicks';

const memory = () => { const map = new Map<string, string>(); return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } }; };
const photo = (id: string, name: string, picked = false) => ({ id, name, size: 1_000, exif: { takenAt: 5 } as never, picked });

test('links are remembered per shoot on this device, newest first; a shoot that sent none asks for nothing', () => {
  const store = memory();
  assert.deepEqual(linksFor('shoot-a', store), []);
  assert.deepEqual(linksFor(null, store), []);
  rememberLink('shoot-a', 'g1', store);
  rememberLink('shoot-a', 'g2', store);
  rememberLink('shoot-a', 'g1', store);
  rememberLink('shoot-b', 'g3', store);
  assert.deepEqual(linksFor('shoot-a', store), ['g1', 'g2']);
  forgetLink('g1', store);
  assert.deepEqual(linksFor('shoot-a', store), ['g2']);
  assert.deepEqual(linksFor('shoot-b', store), ['g3']);
});

test('favourites and approvals match this shoot\'s photos by the link\'s hashed id; change requests are counted, never acted on', () => {
  const photos = [photo('p1', 'a.NEF'), photo('p2', 'b.NEF', true), photo('p3', 'c.NEF')];
  const [a, b, c] = photos.map(clientPhotoId);
  const elsewhere = 'f'.repeat(64);
  const picked = clientPicked(photos, [{
    photoIds: [a, b, c, elsewhere],
    events: [
      { visitor: 'v1', photoId: a, kind: 'favourite', text: null, atMs: 1 },
      { visitor: 'v1', photoId: b, kind: 'approve', text: null, atMs: 2 },
      { visitor: 'v1', photoId: c, kind: 'request-changes', text: 'Crop tighter', atMs: 3 },
      { visitor: 'v1', photoId: elsewhere, kind: 'favourite', text: null, atMs: 4 },
    ],
  }]);
  assert.deepEqual([...picked.ids].sort(), ['p1', 'p2']);
  assert.deepEqual([picked.favourites, picked.approvals, picked.changeRequests], [1, 1, 1]);
  // Only the one not already in the photographer's picks would be added, and only on a press.
  assert.deepEqual(notYetPicked(photos, picked), ['p1']);
  assert.equal(photos[0].picked, false);
});

test('an unfavourite takes a favourite back', () => {
  const photos = [photo('p1', 'a.NEF')];
  const a = clientPhotoId(photos[0]);
  const picked = clientPicked(photos, [{ photoIds: [a], events: [
    { visitor: 'v1', photoId: a, kind: 'favourite', text: null, atMs: 1 },
    { visitor: 'v1', photoId: a, kind: 'unfavourite', text: null, atMs: 2 },
  ] }]);
  assert.equal(picked.ids.size, 0);
});

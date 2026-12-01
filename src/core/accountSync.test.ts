import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergePhoto, sanitiseLocation, sanitisePhoto, sanitiseProject, sanitiseRecipe, sanitiseSetup, SYNC_LIMITS } from './accountSync.ts';

const NOW = 1_800_000_000_000;

test('setup keeps drives and Copy to destinations, never a password, token or secret, even when one is sent', () => {
  const setup = sanitiseSetup({
    drives: [
      { kind: 'dropbox', label: 'Dropbox', folder: '/Photos', accessToken: 'sl.secret', refreshToken: 'r' },
      { kind: 'nas', label: 'Studio', nas: { url: 'https://me:pw@nas.local:5006/photo?token=x#y', username: 'photos', password: 'hunter2' } },
      { kind: 'nas', label: 'No user', nas: { url: 'https://nas.local' } },
      { kind: 'icloud', label: 'iCloud' },
    ],
    copyTo: [{ kind: 'googledrive', label: 'Drive', root: 'folder-id', template: '{projectName}', key: 'x' }, { kind: 'folder', root: '' }],
  }, NOW);
  assert.deepEqual(setup.drives, [
    { kind: 'dropbox', label: 'Dropbox', folder: '/Photos', nas: null },
    { kind: 'nas', label: 'Studio', folder: null, nas: { url: 'https://nas.local:5006/photo', username: 'photos' } },
  ]);
  assert.deepEqual(setup.copyTo, [{ kind: 'googledrive', label: 'Drive', root: 'folder-id', template: '{projectName}' }]);
  assert.equal(setup.updatedAtMs, NOW);
  assert.doesNotMatch(JSON.stringify(setup), /secret|hunter2|pw@|token|refresh/i);
});

test('locations: drive links and device paths (with the device named); a browser handle or anything else is not kept', () => {
  assert.deepEqual(sanitiseLocation({ link: 'dropbox:/Shoots/a.NEF', name: 'a.NEF', size: 5, lastModified: 7 }), { link: 'dropbox:/Shoots/a.NEF', name: 'a.NEF', size: 5, lastModified: 7, device: null });
  assert.deepEqual(sanitiseLocation({ link: 'D:\\Shoots\\a.NEF', name: 'a.NEF', device: "Dave's laptop" })!.device, "Dave's laptop");
  assert.equal(sanitiseLocation({ link: '/Users/me/a.NEF', name: 'a.NEF' })!.device, 'another device');
  assert.equal(sanitiseLocation({ link: 'webfs:root/a.NEF', name: 'a.NEF' }), null);
  assert.equal(sanitiseLocation({ link: 'https://example.com/a.NEF', name: 'a.NEF' }), null);
});

test('a project carries its counts and locations, never its cover', () => {
  const project = sanitiseProject({ id: 'p1', title: 'Puffins', photoCount: 3, cover: 'data:image/jpeg;base64,AAAA', locations: [{ link: 'nas:/a.NEF', name: 'a.NEF' }] }, NOW)!;
  assert.equal(project.title, 'Puffins');
  assert.equal(project.locations.length, 1);
  assert.equal('cover' in project, false);
  assert.equal(sanitiseProject({ id: '../x' }, NOW), null);
});

test('recipes are slider values only: a mask or picture is refused', () => {
  assert.deepEqual(sanitiseRecipe({ exposure: 0.3, bw: false, style: 'Calm', mask: 'data:image/png;base64,AAAA', nested: { a: 1 }, 'bad key': 1 }), { exposure: 0.3, bw: false, style: 'Calm' });
  const big = Object.fromEntries(Array.from({ length: 2_000 }, (_, i) => [`k${i}`, i]));
  assert.equal(sanitiseRecipe(big), null);
  assert.ok(SYNC_LIMITS.recipeBytes <= 8_000);
});

test('two devices merge field by field: the later change wins, a tie keeps what was kept', () => {
  const kept = sanitisePhoto({ key: 'fp-00000001', stars: 3, pick: 'pick', subject: 'Puffin', recipe: { exposure: 0.2 }, at: { stars: 100, pick: 100, subject: 100, recipe: 300 } })!;
  const laptop = sanitisePhoto({ key: 'fp-00000001', stars: 5, pick: 'reject', subject: 'Gannet', recipe: { exposure: 0.9 }, at: { stars: 200, pick: 100, recipe: 250 } })!;
  const merged = mergePhoto(kept, laptop);
  assert.equal(merged.stars, 5); // later
  assert.equal(merged.pick, 'pick'); // tie keeps kept
  assert.equal(merged.subject, 'Puffin'); // the laptop never changed it
  assert.deepEqual(merged.recipe, { exposure: 0.2 }); // kept is later
  assert.deepEqual(merged.at, { stars: 200, pick: 100, subject: 100, recipe: 300 });
  assert.equal(sanitisePhoto({ key: 'short' }), null);
  assert.equal(sanitisePhoto({ key: 'fp-00000001', stars: 9 })!.stars, null);
});

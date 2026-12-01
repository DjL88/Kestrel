import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWebLink, newRootId, parseWebLink, rootsOf, shownPath, webLink } from './webFileLinks';
import { matchRelink, reopenPlan, sanitiseLocations, type V3FileLocation } from '../v3/engine/locations';

test('a browser link names its kept root and the folders to the photo, and reads back the same', () => {
  const link = webLink('abc123', ['Kingfishers', 'Day 2', 'DSC_0001.NEF'])!;
  assert.equal(link, 'webfs:abc123/Kingfishers/Day%202/DSC_0001.NEF');
  assert.deepEqual(parseWebLink(link), { rootId: 'abc123', parts: ['Kingfishers', 'Day 2', 'DSC_0001.NEF'] });
  assert.equal(isWebLink(link), true);
  // A name with a slash, percent or hash survives the round trip; it never becomes another folder.
  const odd = webLink('r1', ['a%b#c.jpg'])!;
  assert.deepEqual(parseWebLink(odd)?.parts, ['a%b#c.jpg']);
});

test('links that could not be real are refused: bad ids, empty or climbing names, desktop paths, cloud links, junk', () => {
  assert.equal(webLink('has/slash', ['a.jpg']), null);
  assert.equal(webLink('', ['a.jpg']), null);
  assert.equal(webLink('ok', []), null);
  assert.equal(webLink('ok', ['..', 'a.jpg']), null);
  assert.equal(webLink('ok', ['a/b.jpg']), null);
  for (const bad of ['C:\\Photos\\a.NEF', '/Users/me/a.NEF', 'dropbox:/a.NEF', 'webfs:', 'webfs:id', 'webfs:id/%E0%A4%A', 'webfs:id/../a.jpg', 'webfs:bad id/a.jpg']) {
    assert.equal(parseWebLink(bad), null, bad);
    assert.equal(isWebLink(bad), false, bad);
  }
});

test('the person sees folder and file names, never the internal id; other paths are shown as they are', () => {
  assert.equal(shownPath('webfs:abc/Kingfishers/Day 2/a.NEF'.replace('Day 2', 'Day%202')), 'Kingfishers/Day 2/a.NEF');
  assert.equal(shownPath('D:\\Photos\\a.NEF'), 'D:\\Photos\\a.NEF');
});

test('the kept roots a project needs are listed once each, in order; other links are ignored', () => {
  assert.deepEqual(rootsOf(['webfs:b/x/1.jpg', 'D:\\a.jpg', 'webfs:a/2.jpg', 'webfs:b/x/3.jpg']), ['b', 'a']);
});

test('root ids are 32 hex characters and differ', () => {
  const a = newRootId();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, newRootId());
  assert.ok(isWebLink(webLink(a, ['p.jpg'])!));
});

test('browser links go through the same reopen and Find moved photos rules as desktop paths', () => {
  const t = 1_700_000_000_000;
  const kept: V3FileLocation[] = sanitiseLocations([
    { path: webLink('r1', ['Kingfishers', 'a.NEF']), name: 'a.NEF', size: 10, lastModified: t },
    { path: webLink('r1', ['Kingfishers', 'b.NEF']), name: 'b.NEF', size: 20, lastModified: t },
  ]);
  assert.equal(kept.length, 2, 'stored browser links survive sanitising');
  const plan = reopenPlan(kept, [{ size: 10, lastModified: t }, null]);
  assert.deepEqual(plan.found.map((f) => f.name), ['a.NEF']);
  assert.deepEqual(plan.missing.map((f) => f.name), ['b.NEF']);
  const moved = { path: webLink('r2', ['Moved', 'b.NEF'])!, name: 'b.NEF', size: 20, lastModified: t };
  const result = matchRelink(plan.missing, [moved]);
  assert.deepEqual(result.attach.map((pair) => pair.file.path), [moved.path]);
});

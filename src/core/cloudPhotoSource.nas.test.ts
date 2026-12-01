import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCloudLink, parseDavListing, parseDavStat } from './cloudPhotoSource.ts';

const DAV = `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">
<D:response><D:href>/photo/Shoots/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
<D:response><D:href>/photo/Shoots/Puffins%20Skomer/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
<D:response><D:href>https://nas.local:5006/photo/Shoots/DSC_0001.NEF</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>30000000</D:getcontentlength><D:getlastmodified>Sun, 30 Nov 2026 10:00:00 GMT</D:getlastmodified><D:getetag>"abc"</D:getetag></D:prop></D:propstat></D:response>
<D:response><D:href>/photo/Shoots/100%25.jpg</D:href><D:propstat><D:prop><D:getcontentlength>5</D:getcontentlength></D:prop></D:propstat></D:response>
<D:response><D:href>/photo/Shoots/notes.txt</D:href><D:propstat><D:prop><D:getcontentlength>5</D:getcontentlength></D:prop></D:propstat></D:response>
<D:response><D:href>/photo/Shoots/@eaDir/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
<D:response><D:href>/elsewhere/secret.jpg</D:href><D:propstat><D:prop><D:getcontentlength>5</D:getcontentlength></D:prop></D:propstat></D:response>
</D:multistatus>`;

test('NAS (WebDAV): a folder lists its folders and photos, under the connected folder only; names decode once', () => {
  const listing = parseDavListing(DAV, '/photo/', '/Shoots');
  assert.deepEqual(listing.folders, [{ name: 'Puffins Skomer', path: '/Shoots/Puffins Skomer' }]);
  assert.deepEqual(listing.photos.map((photo) => [photo.name, photo.path, photo.size]), [['100%.jpg', '/Shoots/100%.jpg', 5], ['DSC_0001.NEF', '/Shoots/DSC_0001.NEF', 30_000_000]]);
  assert.equal(listing.photos[1].lastModified, Date.parse('Sun, 30 Nov 2026 10:00:00 GMT'));
  // notes.txt is counted; the Synology thumbnail folder and anything outside /photo are not shown.
  assert.equal(listing.others, 1);
  assert.deepEqual(parseCloudLink('nas:/Shoots/DSC_0001.NEF'), { kind: 'nas', path: '/Shoots/DSC_0001.NEF' });
});

test('NAS (WebDAV): a file stats by size and time; a folder or nothing is null', () => {
  const one = '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/photo/a.NEF</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>7</d:getcontentlength><d:getlastmodified>Sun, 30 Nov 2026 10:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response></d:multistatus>';
  assert.deepEqual(parseDavStat(one, '/a.NEF'), { size: 7, lastModified: Date.parse('Sun, 30 Nov 2026 10:00:00 GMT'), version: '/a.NEF' });
  assert.equal(parseDavStat(DAV, '/Shoots'), null);
  assert.equal(parseDavStat('', '/a.NEF'), null);
});

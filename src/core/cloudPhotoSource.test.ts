import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cloudLink, crumbs, dropboxArg, isPhotoName, normalisePath, oneDriveItemUrl, parentOf, parseCloudLink, parseDropboxListing,
  parseDropboxStat, parseOneDriveListing, parseOneDriveStat, PHOTO_SOURCES,
} from './cloudPhotoSource.ts';
import { CLOUD_DRIVES } from './cloudDrive.ts';

test('photo sources ask for read-only scopes, never write, on their own Dropbox app and the same Microsoft app', () => {
  for (const config of Object.values(PHOTO_SOURCES)) {
    assert.ok(config.scopes.every((scope) => !/write/i.test(scope)), config.scopes.join(' '));
  }
  assert.deepEqual(PHOTO_SOURCES.dropbox.scopes, ['files.metadata.read', 'files.content.read', 'account_info.read']);
  assert.equal(PHOTO_SOURCES.dropbox.clientIdEnv, 'VITE_DROPBOX_PHOTOS_APP_KEY');
  assert.deepEqual(PHOTO_SOURCES.onedrive.scopes, ['Files.Read', 'offline_access']);
  assert.equal(PHOTO_SOURCES.onedrive.clientIdEnv, CLOUD_DRIVES.onedrive.clientIdEnv);
  // V2's app-folder connections are unchanged.
  assert.deepEqual(CLOUD_DRIVES.dropbox.scopes, ['files.content.read', 'files.content.write', 'account_info.read']);
});

test('links: the service and the path, round trip; anything else is not a cloud link', () => {
  assert.equal(cloudLink('dropbox', 'Photos//Puffins/'), 'dropbox:/Photos/Puffins');
  assert.deepEqual(parseCloudLink('onedrive:/Pictures/a b.NEF'), { kind: 'onedrive', path: '/Pictures/a b.NEF' });
  assert.equal(parseCloudLink('C:/Photos/a.NEF'), null);
  assert.equal(parseCloudLink('/Users/me/a.NEF'), null);
  assert.equal(parseCloudLink('icloud:/a.NEF'), null);
});

test('paths: normalised, parent, and the "you are here" trail', () => {
  assert.equal(normalisePath(''), '/');
  assert.equal(normalisePath('/a/b/'), '/a/b');
  assert.equal(parentOf('/a/b'), '/a');
  assert.equal(parentOf('/a'), '/');
  assert.equal(parentOf('/'), '/');
  assert.deepEqual(crumbs('/Photos/2026', 'Dropbox'), [{ name: 'Dropbox', path: '/' }, { name: 'Photos', path: '/Photos' }, { name: '2026', path: '/Photos/2026' }]);
});

test('photo names: RAW, JPEG and HEIF open; sidecars and video do not', () => {
  for (const name of ['a.NEF', 'b.cr3', 'c.JPG', 'd.heic', 'e.dng']) assert.ok(isPhotoName(name), name);
  for (const name of ['a.xmp', 'b.mov', 'c', '.NEF', 'd.txt']) assert.ok(!isPhotoName(name), name);
});

test('Dropbox listing: folders and photos sorted naturally, other files counted, a cursor when there is more', () => {
  const listing = parseDropboxListing({
    entries: [
      { '.tag': 'file', name: 'DSC_10.NEF', path_display: '/Shoot/DSC_10.NEF', size: 30_000_000, client_modified: '2026-11-30T10:00:00Z' },
      { '.tag': 'file', name: 'DSC_9.NEF', path_display: '/Shoot/DSC_9.NEF', size: 29_000_000, client_modified: '2026-11-30T09:59:00Z' },
      { '.tag': 'file', name: 'DSC_9.xmp', path_display: '/Shoot/DSC_9.xmp', size: 2_000 },
      { '.tag': 'folder', name: 'Edits', path_display: '/Shoot/Edits' },
      { '.tag': 'deleted', name: 'Old.NEF', path_display: '/Shoot/Old.NEF' },
    ],
    has_more: true, cursor: 'c1',
  });
  assert.deepEqual(listing.folders, [{ name: 'Edits', path: '/Shoot/Edits' }]);
  assert.deepEqual(listing.photos.map((p) => p.name), ['DSC_9.NEF', 'DSC_10.NEF']);
  assert.equal(listing.photos[0].lastModified, Date.parse('2026-11-30T09:59:00Z'));
  assert.equal(listing.others, 1);
  assert.equal(listing.next, 'c1');
  assert.equal(parseDropboxListing(null).next, null);
});

test('OneDrive listing: paths built from the folder, a next page only on Microsoft Graph', () => {
  const listing = parseOneDriveListing({
    value: [
      { name: 'IMG_1.CR3', size: 25_000_000, file: {}, fileSystemInfo: { lastModifiedDateTime: '2026-11-29T08:00:00Z' }, lastModifiedDateTime: '2026-11-30T00:00:00Z' },
      { name: 'Birds', folder: { childCount: 3 } },
      { name: 'notes.txt', size: 10, file: {} },
    ],
    '@odata.nextLink': 'https://graph.microsoft.com/v1.0/next',
  }, '/Pictures');
  assert.deepEqual(listing.folders, [{ name: 'Birds', path: '/Pictures/Birds' }]);
  assert.deepEqual(listing.photos, [{ name: 'IMG_1.CR3', path: '/Pictures/IMG_1.CR3', size: 25_000_000, lastModified: Date.parse('2026-11-29T08:00:00Z') }]);
  assert.equal(listing.others, 1);
  assert.equal(listing.next, 'https://graph.microsoft.com/v1.0/next');
  assert.equal(parseOneDriveListing({ value: [], '@odata.nextLink': 'https://evil.example/next' }, '/').next, null);
});

test('stats: only files, with the version a read asks for', () => {
  assert.deepEqual(parseDropboxStat({ '.tag': 'file', size: 5, client_modified: '2026-01-01T00:00:00Z', rev: 'r1' }), { size: 5, lastModified: Date.parse('2026-01-01T00:00:00Z'), version: 'r1' });
  assert.equal(parseDropboxStat({ '.tag': 'folder' }), null);
  assert.deepEqual(parseOneDriveStat({ id: 'ID1', size: 7, file: {}, lastModifiedDateTime: '2026-01-02T00:00:00Z' }), { size: 7, lastModified: Date.parse('2026-01-02T00:00:00Z'), version: 'ID1' });
  assert.equal(parseOneDriveStat({ id: 'F', folder: {} }), null);
});

test('OneDrive path addressing escapes each part; Dropbox arguments stay ASCII', () => {
  assert.equal(oneDriveItemUrl('/', 'children'), 'https://graph.microsoft.com/v1.0/me/drive/root/children');
  assert.equal(oneDriveItemUrl('/Pictures/Été #1', 'children'), 'https://graph.microsoft.com/v1.0/me/drive/root:/Pictures/%C3%89t%C3%A9%20%231:/children');
  assert.equal(oneDriveItemUrl('/a.NEF'), 'https://graph.microsoft.com/v1.0/me/drive/root:/a.NEF:');
  assert.equal(dropboxArg({ path: '/Été' }), '{"path":"/\\u00c9t\\u00e9"}');
});

test('Google Drive: drive.file only (the files picked in Google\'s Picker), kept by file id, and only readable files stat', async () => {
  const { PHOTO_SOURCES: sources, parseDriveStat, parsePickedDocs, parsePickedIds, driveFileId, cloudLink: link, parseCloudLink: parse } = await import('./cloudPhotoSource.ts');
  assert.deepEqual(sources.googledrive.scopes, ['https://www.googleapis.com/auth/drive.file']);
  assert.deepEqual(parse(link('googledrive', '/1AbCdEfGhIjK')), { kind: 'googledrive', path: '/1AbCdEfGhIjK' });
  assert.equal(driveFileId('/1AbCdEfGhIjK'), '1AbCdEfGhIjK');
  assert.deepEqual(parseDriveStat({ id: '1AbCdEfGhIjK', size: '25000000', modifiedTime: '2026-11-30T10:00:00Z', mimeType: 'image/x-nikon-nef' }),
    { size: 25_000_000, lastModified: Date.parse('2026-11-30T10:00:00Z'), version: '1AbCdEfGhIjK' });
  assert.equal(parseDriveStat({ id: '1AbCdEfGhIjK', size: '1', trashed: true }), null);
  assert.equal(parseDriveStat({ id: '1AbCdEfGhIjK', mimeType: 'application/vnd.google-apps.folder' }), null);
  assert.equal(parseDriveStat({ id: '1AbCdEfGhIjK' }), null);
  const docs = parsePickedDocs([
    { id: '1AbCdEfGhIjK', name: 'DSC_0001.NEF', sizeBytes: '30000000', lastEditedUtc: 1_700_000_000_000 },
    { id: '2AbCdEfGhIjK', name: 'notes.txt', sizeBytes: 10 },
    { id: 'bad id!', name: 'x.jpg' },
  ]);
  assert.deepEqual(docs, [{ id: '1AbCdEfGhIjK', name: 'DSC_0001.NEF', path: '/1AbCdEfGhIjK', size: 30_000_000, lastModified: 1_700_000_000_000 }]);
  assert.deepEqual(parsePickedIds('code=picker&state=s&ids=1AbCdEfGhIjK,1AbCdEfGhIjK,../etc,2AbCdEfGhIjK'), ['1AbCdEfGhIjK', '2AbCdEfGhIjK']);
  assert.deepEqual(parsePickedIds('error=access_denied'), []);
});

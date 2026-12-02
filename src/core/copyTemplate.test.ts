import assert from 'node:assert/strict';
import test from 'node:test';
import { copyOutcome, defaultOriginalsPolicy, expandTemplate, freeCopyName, readFrom, resolveFrom, safeToFormat, type CopyRecord } from './copyTemplate';

const values = { projectName: 'Puffins: Farne', taken: new Date(2026, 11, 1, 9, 30), camera: 'Nikon Z5_2', cardLabel: 'NIKON Z5' };

test('a card or a tether is copied by default; a fixed disk is left where it is', () => {
  assert.equal(defaultOriginalsPolicy('tether'), 'copy');
  assert.equal(defaultOriginalsPolicy('removable'), 'copy');
  assert.equal(defaultOriginalsPolicy('fixed'), 'leave');
  assert.equal(defaultOriginalsPolicy('network'), 'leave');
});

test('tokens fill in as safe folder names: a value can never add a folder or climb out', () => {
  assert.deepEqual(expandTemplate('{yyyy}/{date} {projectName}', values, { allowUp: false }), { up: 0, segments: ['2026', '2026-12-01 Puffins- Farne'] });
  const sneaky = expandTemplate('{projectName}', { ...values, projectName: '../../Windows/System32' }, { allowUp: false });
  assert.equal(sneaky.up, 0);
  assert.equal(sneaky.segments.length, 1);
  assert.ok(!sneaky.segments[0].includes('/') && !sneaky.segments[0].includes('\\'));
  assert.deepEqual(expandTemplate('{camera}', { ...values, camera: null }, { allowUp: false }).segments, ['Unknown camera']);
  assert.deepEqual(expandTemplate('{projectName}', { ...values, projectName: 'CON' }, { allowUp: false }).segments, ['Untitled project']);
});

test('../ is relative to the photo\'s own folder, only for a folder or NAS, and only at the start', () => {
  const up = expandTemplate('../{projectName}', values, { allowUp: true });
  assert.equal(resolveFrom('E:\\DCIM\\100NIKON', up), 'E:\\DCIM\\Puffins- Farne');
  assert.equal(resolveFrom('/Volumes/NIKON/DCIM/100NIKON/', up), '/Volumes/NIKON/DCIM/Puffins- Farne');
  assert.throws(() => expandTemplate('../{projectName}', values, { allowUp: false }), /only works for a folder/);
  assert.throws(() => expandTemplate('{projectName}/../x', values, { allowUp: true }), /only come at the start/);
  assert.throws(() => expandTemplate('{nope}', values, { allowUp: false }), /Unknown part \{nope\}/);
  assert.throws(() => resolveFrom('E:', expandTemplate('../../x', values, { allowUp: true })), /above the top/);
});

test('a copy never takes an existing name: it gets the next free number, whatever the letter case', () => {
  assert.equal(freeCopyName('DSC_0001.NEF', new Set()), 'DSC_0001.NEF');
  assert.equal(freeCopyName('DSC_0001.NEF', new Set(['dsc_0001.nef'])), 'DSC_0001 (2).NEF');
  assert.equal(freeCopyName('DSC_0001.NEF', new Set(['DSC_0001.NEF', 'DSC_0001 (2).NEF'])), 'DSC_0001 (3).NEF');
});

test('a copy counts only when its read-back matches; until then the project keeps reading the source', () => {
  const source = { sha256: 'AB12', size: 10 };
  assert.equal(copyOutcome(source, { sha256: 'ab12', size: 10 }), 'verified');
  assert.equal(copyOutcome(source, { sha256: 'ab12', size: 9 }), 'mismatch');
  assert.equal(copyOutcome(source, null), 'missing');
  const records: CopyRecord[] = [
    { source: 'E:/a.NEF', sourceSha256: 'x', size: 1, destination: 'main', copyPath: 'D:/P/a.NEF', verified: false },
  ];
  assert.equal(readFrom('E:/a.NEF', records), 'E:/a.NEF', 'a half copy is never read');
  records[0].verified = true;
  assert.equal(readFrom('E:/a.NEF', records), 'D:/P/a.NEF');
});

test('a card is safe to format only when every photo has a verified copy at every destination', () => {
  const rec = (source: string, destination: string, verified = true): CopyRecord => ({ source, sourceSha256: 'h', size: 1, destination, copyPath: `${destination}/${source}`, verified });
  const photos = ['a', 'b'];
  assert.deepEqual(safeToFormat(photos, ['main', 'backup'], [rec('a', 'main'), rec('b', 'main'), rec('a', 'backup')]), { safe: false, missing: 1 });
  assert.deepEqual(safeToFormat(photos, ['main', 'backup'], [rec('a', 'main'), rec('b', 'main'), rec('a', 'backup'), rec('b', 'backup', false)]), { safe: false, missing: 1 });
  assert.deepEqual(safeToFormat(photos, ['main', 'backup'], [rec('a', 'main'), rec('b', 'main'), rec('a', 'backup'), rec('b', 'backup')]), { safe: true, missing: 0 });
  assert.equal(safeToFormat([], ['main'], []).safe, false);
});

test('a camera card is recognised by its DCIM folder, a network share by its start; the rest is not guessed', async () => {
  const { sourceKindOfPath } = await import('./copyTemplate');
  assert.equal(sourceKindOfPath('E:\\DCIM\\100NIKON\\DSC_0001.NEF'), 'removable');
  assert.equal(sourceKindOfPath('/Volumes/NIKON Z5/DCIM/100NIKON/DSC_0001.NEF'), 'removable');
  assert.equal(sourceKindOfPath('\\\\nas\\photos\\a.NEF'), 'network');
  assert.equal(sourceKindOfPath('D:\\Photos\\a.NEF'), 'unknown');
});

test('Copy to is off until switched on; "auto" copies cards and tethers only; settings survive bad storage', async () => {
  const { DEFAULT_COPY_TO, readCopyTo, saveCopyTo, shouldCopy } = await import('./copyTemplate');
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  assert.deepEqual(readCopyTo(storage), DEFAULT_COPY_TO);
  assert.equal(shouldCopy(DEFAULT_COPY_TO, 'removable'), false, 'off by default: nothing changes');
  const on = { ...DEFAULT_COPY_TO, on: true, root: 'D:\\Shoots' };
  assert.equal(shouldCopy(on, 'removable'), true);
  assert.equal(shouldCopy(on, 'tether'), true);
  assert.equal(shouldCopy(on, 'unknown'), false);
  assert.equal(shouldCopy({ ...on, originals: 'always' }, 'unknown'), true);
  assert.equal(shouldCopy({ ...on, originals: 'leave' }, 'removable'), false);
  saveCopyTo(storage, on);
  assert.deepEqual(readCopyTo(storage), on);
  kept.set('kestrel.copyTo.v1', '{nonsense');
  assert.deepEqual(readCopyTo(storage), DEFAULT_COPY_TO);
});

test('the copy folder is under the chosen folder, or next to the photo with ../', async () => {
  const { copyFolderFor } = await import('./copyTemplate');
  const v = { projectName: 'Puffins', taken: new Date(2026, 11, 1) };
  assert.equal(copyFolderFor({ root: 'D:\\Shoots', template: '{yyyy}/{date} {projectName}' }, 'D:\\Shoots', 'E:\\DCIM\\100NIKON\\a.NEF', v), 'D:\\Shoots\\2026\\2026-12-01 Puffins');
  assert.equal(copyFolderFor({ root: null, template: '../{projectName}' }, null, 'D:\\Card\\DCIM\\100NIKON\\a.NEF', v), 'D:\\Card\\DCIM\\Puffins');
  assert.throws(() => copyFolderFor({ root: null, template: '{projectName}' }, null, 'E:\\DCIM\\a.NEF', v), /Choose a folder/);
});

test('a drive backup goes in "InFlight copies" with the template\'s folders; ../ falls back to the standard folders', async () => {
  const { driveCopyFolder, readCopyTo } = await import('./copyTemplate');
  const v = { projectName: 'Puffins', taken: new Date(2026, 11, 1) };
  assert.equal(driveCopyFolder('{yyyy}/{date} {projectName}', v), 'InFlight copies/2026/2026-12-01 Puffins');
  assert.equal(driveCopyFolder('../{projectName}', v), 'InFlight copies/2026/2026-12-01 Puffins');
  const kept = new Map([['kestrel.copyTo.v1', JSON.stringify({ on: true, backupDrive: 'dropbox' })]]);
  assert.equal(readCopyTo({ getItem: (k: string) => kept.get(k) ?? null }).backupDrive, 'dropbox');
  kept.set('kestrel.copyTo.v1', JSON.stringify({ on: true, backupDrive: 'myspace' }));
  assert.equal(readCopyTo({ getItem: (k: string) => kept.get(k) ?? null }).backupDrive, null);
});

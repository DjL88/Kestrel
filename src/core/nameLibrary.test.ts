import test from 'node:test';
import assert from 'node:assert/strict';
import { friendlyCamera, friendlyLens, renameRule, rulesInUse } from './autoCorrectNames.ts';
import {
  isNewerList, MAX_NAME_LENGTH, MAX_SEEN_NAMES, myChangeCount, nameRows, namesInPhotos, parseFirestoreNameList, parseNameList,
  parseSeenNames, rawCameraLabel, rememberNames, type SharedNameList,
} from './nameLibrary.ts';

const str = (stringValue: string) => ({ stringValue });
const entry = (kind: string, file: string, shown: string) => ({ mapValue: { fields: { kind: str(kind), file: str(file), shown: str(shown) } } });
const firestoreDoc = (version: number, names: unknown[]) => ({
  name: 'projects/demo/databases/(default)/documents/nameLists/shared',
  fields: { schema: { integerValue: '1' }, version: { integerValue: String(version) }, updatedAt: { timestampValue: '2026-12-01T09:30:00Z' }, names: { arrayValue: { values: names } } },
});

test('the owner\'s examples read as the cameras are sold, with no download', () => {
  assert.equal(friendlyCamera(rawCameraLabel('NIKON CORPORATION', 'NIKON Z 5_2')), 'Nikon Z5 II');
  assert.equal(friendlyCamera(rawCameraLabel('SONY', 'ILCE-1M2')), 'Sony α1 II');
  assert.equal(friendlyCamera(rawCameraLabel('Canon', 'Canon EOS R5m2')), 'Canon EOS R5 Mark II');
});

test('a Firestore document becomes the shared list; broken entries are dropped, never shown', () => {
  const list = parseFirestoreNameList(firestoreDoc(3, [
    entry('camera', 'MYCAM-X1', 'MyCam X1'),
    entry('lens', 'LENS 1', 'Lens One'),
    entry('camera', 'mycam-x1', 'Duplicate'),
    entry('tripod', 'T', 'Tripod'),
    entry('camera', 'BAD\u0000NAME', 'x'),
    entry('camera', 'LONG', 'x'.repeat(MAX_NAME_LENGTH + 1)),
    { stringValue: 'not a map' },
  ]));
  assert.ok(list);
  assert.equal(list.version, 3);
  assert.equal(list.updatedAt, Date.parse('2026-12-01T09:30:00Z'));
  assert.deepEqual(list.names, [{ kind: 'camera', file: 'MYCAM-X1', shown: 'MyCam X1' }, { kind: 'lens', file: 'LENS 1', shown: 'Lens One' }]);
  assert.equal(parseFirestoreNameList({ fields: { schema: { integerValue: '2' } } }), null, 'another schema is not read');
  assert.equal(parseFirestoreNameList({ error: { code: 403 } }), null);
  assert.equal(parseFirestoreNameList(null), null);
  assert.equal(parseNameList({ schema: 1, version: 0, updatedAt: 1, names: [] }), null, 'version starts at 1');
});

test('only a newer list replaces the kept one: a device never goes back', () => {
  const kept: SharedNameList = { schema: 1, version: 4, updatedAt: 1, names: [] };
  assert.equal(isNewerList({ ...kept, version: 5 }, kept), true);
  assert.equal(isNewerList({ ...kept, version: 4 }, kept), false);
  assert.equal(isNewerList({ ...kept, version: 3 }, kept), false);
  assert.equal(isNewerList(kept, null), true);
});

test('shared names win over built-in, the person\'s own win over both, and a download never replaces theirs', () => {
  const shared = [{ kind: 'camera' as const, file: 'NIKON Z 5_2', shown: 'Nikon Z5ii' }, { kind: 'lens' as const, file: 'LENS 1', shown: 'Lens One' }];
  assert.equal(friendlyCamera('NIKON Z 5_2', rulesInUse({}, shared)), 'Nikon Z5ii');
  assert.equal(friendlyLens('LENS 1', rulesInUse({}, shared)), 'Lens One');
  const mine = renameRule('camera', 'NIKON Z 5_2', 'My Z5');
  assert.equal(friendlyCamera('NIKON Z 5_2', rulesInUse({ yours: [mine] }, shared)), 'My Z5');
  // A later list with a different name for it: the person's own name stays.
  assert.equal(friendlyCamera('NIKON Z 5_2', rulesInUse({ yours: [mine] }, [{ kind: 'camera', file: 'NIKON Z 5_2', shown: 'Nikon Z5 Mk2' }])), 'My Z5');
});

test('names in the person\'s photos are remembered once each, newest kept at the limit', () => {
  const found = namesInPhotos([
    { exif: { make: 'NIKON CORPORATION', model: 'NIKON Z 5_2', lens: 'NIKKOR Z 24-120mm f/4 S' } },
    { exif: { make: 'NIKON CORPORATION', model: 'NIKON  Z 5_2' } },
    { exif: {} },
  ]);
  assert.deepEqual(found.map((n) => `${n.kind}:${n.file}`), ['camera:NIKON Z 5_2', 'lens:NIKKOR Z 24-120mm f/4 S', 'camera:NIKON Z 5_2']);
  const kept = rememberNames([], found);
  assert.equal(kept.length, 2);
  assert.equal(rememberNames(kept, found), kept, 'nothing new: the same list');
  const many = Array.from({ length: MAX_SEEN_NAMES + 5 }, (_, i) => ({ kind: 'camera' as const, file: `CAM ${i}` }));
  const full = rememberNames([], many);
  assert.equal(full.length, MAX_SEEN_NAMES);
  assert.equal(full.at(-1)!.file, `CAM ${MAX_SEEN_NAMES + 4}`);
  assert.deepEqual(parseSeenNames([{ kind: 'camera', file: 'A' }, { kind: 'x', file: 'B' }, 'junk', { kind: 'lens', file: '' }]), [{ kind: 'camera', file: 'A' }]);
});

test('the tab lists only names from the person\'s photos and their own, filtered by kind, their changes and search', () => {
  const seen = [{ kind: 'camera' as const, file: 'NIKON Z 5_2' }, { kind: 'camera' as const, file: 'ILCE-1M2' }, { kind: 'lens' as const, file: 'FE 200-600mm F5.6-6.3 G OSS' }];
  const mine = renameRule('camera', 'MYCAM-X1', 'MyCam X1');
  const rules = rulesInUse({ yours: [mine] }, [{ kind: 'camera', file: 'Canon EOS R1', shown: 'Canon EOS R1' }]);
  const cameras = nameRows(seen, rules, { kind: 'camera' });
  // The shared list's Canon is not in the person's photos, so it is not listed.
  assert.deepEqual(cameras.map((r) => [r.file, r.shown, r.mine]), [
    ['MYCAM-X1', 'MyCam X1', true], ['NIKON Z 5_2', 'Nikon Z5 II', false], ['ILCE-1M2', 'ILCE-1M2', false],
  ].sort((a, b) => String(a[1]).localeCompare(String(b[1]))));
  assert.deepEqual(nameRows(seen, rules, { kind: 'camera', onlyMine: true }).map((r) => r.file), ['MYCAM-X1']);
  assert.deepEqual(nameRows(seen, rules, { kind: 'camera', search: 'z5' }).map((r) => r.file), ['NIKON Z 5_2'], 'search matches the shown name');
  assert.deepEqual(nameRows(seen, rules, { kind: 'camera', search: 'ilce' }).map((r) => r.file), ['ILCE-1M2'], 'search matches the file name');
  assert.deepEqual(nameRows(seen, rules, { kind: 'lens' }).map((r) => r.shown), ['FE 200–600mm f/5.6–6.3 G OSS']);
  assert.equal(myChangeCount(rules), 1);
});

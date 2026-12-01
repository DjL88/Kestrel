import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLibraryList, serialiseLibraryList, shareRequest } from './sharedStyles';
import type { Style } from './styles';

const style: Style = {
  id: 'mine-abc', name: '  Quiet   evening ', source: 'mine', genres: ['landscape', 'golden-hour', 'birds', 'mammals', 'macro'],
  delta: { exposure: 0.3, contrast: 9 }, areas: [{ area: 'sky', edit: { exposure: -0.3 } }],
};

test('sharing sends the name, at most four genres and the numbers, and nothing else', () => {
  const body = shareRequest(style)!;
  assert.deepEqual(body, {
    consent: true,
    style: { name: 'Quiet evening', genres: ['landscape', 'golden-hour', 'birds', 'mammals'], delta: { exposure: 0.3, contrast: 1.2 }, areas: [{ area: 'sky', edit: { exposure: -0.3 } }] },
  });
  assert.doesNotMatch(JSON.stringify(body), /mine-abc|source|people|photos/);
  assert.equal(shareRequest({ ...style, delta: {}, areas: [] }), null, 'nothing to share');
});

test('the list keeps only well-formed, clamped styles, marked as Library', () => {
  const list = parseLibraryList({
    available: true, day: '2026-12-01',
    styles: [
      { id: 'a'.repeat(24), name: 'Soft blue', genres: ['landscape'], delta: { warmth: -5 }, day: '2026-12-01' },
      { id: 'a'.repeat(24), name: 'Duplicate', genres: [], delta: { exposure: 0.1 } },
      { id: 'not-an-id', name: 'Bad id', genres: [], delta: { exposure: 0.1 } },
      { id: 'b'.repeat(24), name: '', genres: [], delta: { exposure: 0.1 } },
      { id: 'c'.repeat(24), name: 'Areas only', genres: ['birds'], delta: {}, areas: [{ area: 'background', edit: { texture: -0.4 } }] },
    ],
  })!;
  assert.equal(list.available, true);
  assert.equal(list.day, '2026-12-01');
  assert.deepEqual(list.styles.map((s) => [s.id, s.source]), [[`library:${'a'.repeat(24)}`, 'library'], [`library:${'c'.repeat(24)}`, 'library']]);
  assert.equal(list.styles[0].delta.warmth, -0.5, 'clamped to what a style may do');
  // Kept on the device and read back the same.
  assert.deepEqual(parseLibraryList(serialiseLibraryList(list)), list);
});

test('anything unreadable is null; a server without a Library says so', () => {
  assert.equal(parseLibraryList('{'), null);
  assert.equal(parseLibraryList({ styles: [] }), null);
  assert.deepEqual(parseLibraryList({ available: false, styles: [] }), { available: false, day: null, styles: [] });
});

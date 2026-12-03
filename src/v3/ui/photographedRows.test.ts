import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { V3Found, V3Photo } from '../contract';
import { photographedRows } from './photographedRows';

const photo = (over: Partial<V3Photo> = {}) => ({ stage: 'measured', ...over }) as V3Photo;
const bird = { kind: 'bird' } as V3Found;
const owl = { name: 'Barn owl', sure: true, source: 'person' as const };

test('one original photo counts once: certainty, not sightings or working copies', () => {
  const rows = photographedRows([
    photo({ subjectName: owl }), photo({ subjectName: { ...owl, name: 'BARN OWL' } }),
    photo({ subjectName: { ...owl, source: 'model', scientific: 'Tyto alba' } }),
    photo({ subjectName: { ...owl, source: 'model', sure: false }, found: bird }),
    photo({ found: bird }), photo(), photo({ stage: 'unreadable' }), photo({ stage: 'arriving' }),
    photo({ ready: { labels: 'running' } as V3Photo['ready'] }),
    photo({ copyOf: 'p1', subjectName: owl }), photo({ made: {} as V3Photo['made'], subjectName: owl }),
  ]);
  assert.equal(rows.reduce((sum, row) => sum + row.count, 0), 9);
  assert.deepEqual(Object.fromEntries(rows.map(({ key, count }) => [key, count])), {
    'person:barn owl': 2, 'kind:bird': 1, 'suggested:tyto alba': 1,
    tentative: 1, unknown: 1, unreadable: 1, pending: 2,
  });
});

test('previously stored species result keeps the same threshold as the rest of the editor', () => {
  const species = { common: 'Barn owl', scientific: 'Tyto alba', share: 0.9 };
  const rows = photographedRows([photo({ found: { ...bird, species } }), photo({ found: { ...bird, species: { ...species, share: 0.5 } } })]);
  assert.deepEqual(rows.map(({ type, count }) => [type, count]), [['suggested', 1], ['tentative', 1]]);
});

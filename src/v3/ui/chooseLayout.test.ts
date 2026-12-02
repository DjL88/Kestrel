import assert from 'node:assert/strict';
import { test } from 'node:test';
import { firstVisibleIndex, sectionLayout, sectionWindow } from './chooseLayout';
import { gridGeometry } from './gridWindow';

test('grouped scrolling skips preceding groups while preserving edges and gaps', () => {
  const geometry = gridGeometry({ width: 360, count: 5000 });
  const layout = sectionLayout(
    Array.from({ length: 5000 }, (_, index) => ({ id: String(index), count: 1 })),
    geometry,
    34,
  );
  const current = layout.sections[4200];
  const next = layout.sections[4201];
  assert.equal(firstVisibleIndex(layout, current.bottom), current.start);
  assert.equal(firstVisibleIndex(layout, current.bottom + 1), next.start);
  assert.deepEqual(
    sectionWindow(layout, current.bottom, next.top - current.bottom, 0).map(({ section }) => section.id),
    [current.id, next.id],
  );
  assert.deepEqual(sectionWindow(layout, current.bottom + 1, 0, 0), []);
  assert.deepEqual(sectionWindow(layout, layout.totalHeight + 1, 0, 0), []);
  assert.equal(firstVisibleIndex(layout, layout.totalHeight + 1), 4999);
});

import { expect, test } from '@playwright/test';
import type { V3Engine } from '../src/v3/contract';
import { mosaic } from './rawFixture';

type ProbeWindow = Window & { __inflightV3: { engine: V3Engine } };

test('full RAW detail follows highlight recovery and Undo, without decoding again for tone alone', async ({ page }) => {
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles({ name: 'detail.dng', mimeType: 'image/x-adobe-dng', buffer: mosaic });
  await expect(page.getByRole('button', { name: /^Edit 1 picks?\b/ })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 30_000 });
  await expect(page.getByTestId('v3-source')).toContainText(/sensor/i);

  const result = await page.evaluate(async () => {
    const api = (window as unknown as ProbeWindow).__inflightV3.engine;
    const id = api.snapshot().photos[0].id;
    const rect = { x: 0, y: 0, width: 24, height: 24 };
    const fullStarts = () => (performance.getEntriesByName('v3:develop', 'mark') as PerformanceMark[])
      .filter((m) => m.detail?.forExport === true && m.detail?.id === id).length;
    const start = fullStarts();
    const inspect = async () => {
      const tiles = await api.detailTiles(id, [rect], 1);
      const count = tiles.length;
      for (const tile of tiles) tile.bitmap.close();
      return { count, fullDevelops: fullStarts() - start };
    };
    try {
      const first = await inspect();
      api.updateRecipe(id, { exposure: 0.25 });
      const toneOnly = await inspect();
      api.updateRecipe(id, { recoveryEv: -1.25 });
      const recovery = await inspect();
      api.undo(id);
      const undone = await inspect();
      const pending = api.detailTiles(id, [rect], 1);
      api.updateRecipe(id, { recoveryEv: -2 });
      const late = await pending;
      const lateCount = late.length;
      for (const tile of late) tile.bitmap.close();
      const latest = await inspect();
      return { first, toneOnly, recovery, undone, lateCount, latest };
    } finally {
      api.cancelDetail(id);
    }
  });
  expect(result).toEqual({
    first: { count: 1, fullDevelops: 1 },
    toneOnly: { count: 1, fullDevelops: 1 },
    recovery: { count: 1, fullDevelops: 2 },
    undone: { count: 1, fullDevelops: 3 },
    lateCount: 0,
    latest: { count: 1, fullDevelops: 4 },
  });
});

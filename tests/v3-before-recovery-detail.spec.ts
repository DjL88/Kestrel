import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import type { V3Engine } from '../src/v3/contract';
// CC0 Nikon Z5 II HE DX, supplied by scripts/fetch-raw-samples.mjs --raw-gate.
const raw = 'raw-samples/Nikon_Z5II_high_efficiency_dx.NEF';

test('cold Before opens the same recovery develop as After', async ({ page }, info) => {
  test.skip(!existsSync(raw), 'The opt-in Nikon RAW fixture is not installed.');
  test.skip(info.project.name !== 'desktop', 'One browser layout is enough for an engine check.');
  test.setTimeout(200_000);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'deviceMemory', { get: () => 4, configurable: true });
    localStorage.setItem('inflight.v3.settings', JSON.stringify({ autoEditAll: false, graphics: 'off' }));
  });
  await page.goto('/v3.html?v3speed=1');
  await page.getByTestId('v3-add-input').setInputFiles(raw);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 120_000 });
  await expect(page.getByTestId('v3-source')).toContainText(/sensor/i);
  await page.evaluate(() => {
    const e = (window as unknown as { __inflightV3: { engine: V3Engine } }).__inflightV3.engine;
    e.updateRecipe(e.snapshot().photos[0].id, { recoveryEv: -0.5, exposure: 0.35 });
  });
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('v3:highlights-back').length), { timeout: 100_000 }).toBeGreaterThan(0);
  const result = await page.evaluate(async () => {
    const e = (window as unknown as { __inflightV3: { engine: V3Engine } }).__inflightV3.engine;
    const photo = e.snapshot().photos[0];
    const rect = { x: 512, y: 512, width: 512, height: 512 };
    // No 100% view has been opened. Before, not After, makes the first full-size request.
    performance.clearMarks('v3:detail-open');
    performance.clearMarks('v3:detail-failed');
    const before = await e.detailTiles(photo.id, [rect], 1, undefined, { unedited: true });
    const after = await e.detailTiles(photo.id, [rect], 1);
    for (const tile of [...before, ...after]) tile.bitmap.close();
    return {
      recovery: photo.edit.recipe?.recoveryEv, before: before.length, after: after.length,
      opens: performance.getEntriesByName('v3:detail-open').map((m) => (m as PerformanceMark).detail),
      failures: performance.getEntriesByName('v3:detail-failed').map((m) => (m as PerformanceMark).detail),
    };
  });
  console.log(JSON.stringify(result));
  expect(result.recovery).toBe(-0.5);
  expect(result.before).toBe(1);
  expect(result.after).toBe(1);
  expect(result.failures).toEqual([]);
  expect(result.opens).toHaveLength(1);
  expect(result.opens[0]).toMatchObject({ unedited: true, regional: false });
});

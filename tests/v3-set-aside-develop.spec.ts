import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// A photo set aside lets its develop go (release-candidate walkthrough, 1 Dec 2026: a set-aside NEF kept developing in
// the background). Picks are half-developed ahead of Edit, one develop slot at a time; two picks set aside while they
// wait are never developed, and none of the photos set aside holds a develop. Synthetic DNGs only
// (tests/fixtures/synthetic-z8.dng); the engine is reached through the speed spec's hook (?v3speed=1).

const DNG = readFileSync('tests/fixtures/synthetic-z8.dng');
const COUNT = 6;

interface Seen { id: string; name: string; stage: string; picked: boolean; decision: string | null; ready?: { develop: string } }
type Engine = { snapshot(): { photos: Seen[] }; setPicked(id: string, picked: boolean): void; setDecision(id: string, d: 'keep' | 'reject' | null): void };

const photos = (page: Page): Promise<Seen[]> => page.evaluate(() => (window as unknown as { __inflightV3: { engine: Engine } }).__inflightV3.engine.snapshot().photos
  .map((p) => ({ id: p.id, name: p.name, stage: p.stage, picked: p.picked, decision: p.decision, ready: p.ready })));

test('a pick set aside never develops in the background, and holds no develop', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the pipeline is the same on every project: one run is enough');
  test.setTimeout(300_000);
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles(Array.from({ length: COUNT }, (_, i) => ({
    name: `ASIDE_${String(i + 1).padStart(3, '0')}.dng`, mimeType: 'image/x-adobe-dng', buffer: DNG,
  })));
  await expect.poll(async () => (await photos(page)).filter((p) => p.stage === 'measured').length, { timeout: 180_000 }).toBe(COUNT);

  // Pick all six (their half develops are queued, one slot at a time), and set the last two aside at once, while they
  // still wait for the slot.
  const ids = (await photos(page)).sort((a, b) => a.name.localeCompare(b.name)).map((p) => p.id);
  const aside = ids.slice(-2);
  await page.evaluate(({ all, out }) => {
    const engine = (window as unknown as { __inflightV3: { engine: Engine } }).__inflightV3.engine;
    for (const id of all) engine.setPicked(id, true);
    for (const id of out) engine.setDecision(id, 'reject');
  }, { all: ids, out: aside });

  // Every pick still wanted is developed ahead of Edit.
  const kept = ids.slice(0, -2);
  await expect.poll(async () => (await photos(page)).filter((p) => kept.includes(p.id) && p.ready?.develop === 'done').length, { timeout: 240_000 }).toBe(kept.length);
  // Then a moment more, so a develop dropped only from the queue's head would have started by now.
  await page.waitForTimeout(3_000);

  const started = await page.evaluate(() => performance.getEntriesByName('v3:pipeline-develop').map((e) => ((e as PerformanceMark).detail as { id: string }).id));
  const after = await photos(page);
  const row = { started, aside, asideReady: after.filter((p) => aside.includes(p.id)).map((p) => ({ decision: p.decision, picked: p.picked, develop: p.ready?.develop })) };
  console.log(`SET-ASIDE ${JSON.stringify(row)}`);
  await testInfo.attach('set-aside.json', { body: JSON.stringify(row, null, 2), contentType: 'application/json' });

  for (const id of kept) expect(started, `kept pick ${id} is developed`).toContain(id);
  for (const id of aside) {
    expect(started, `set-aside ${id} is never developed`).not.toContain(id);
    const p = after.find((x) => x.id === id)!;
    expect(p.decision).toBe('reject');
    expect(p.picked).toBe(false);
    expect(p.ready?.develop).not.toBe('done');
  }
});

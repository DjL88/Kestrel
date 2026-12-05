import { expect, test } from '@playwright/test';
import type { V3Engine } from '../src/v3/contract';
import { addEditPhotos } from './v3-edit-helpers';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';

interface Probe extends Window {
  __inflightV3: { engine: V3Engine };
  letFirstSaveFinish: () => void;
  startedSaves: string[];
}

test('a second photo can be queued and saved in order with its own format', async ({ page }) => {
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  await addEditPhotos(page, 2, { width: 768, height: 512 });
  await page.getByRole('button', { name: /^Edit 2 picks\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();

  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo', exact: true }).click();
  await page.getByRole('radio', { name: 'JPEG', exact: true }).click();
  await closeSaveSettings(page);

  // Hold only the first request at the renderer boundary; both eventually write real downloads.
  await page.evaluate(() => {
    const w = window as unknown as Probe;
    const engine = w.__inflightV3.engine;
    const exportNow = engine.exportNow.bind(engine);
    w.startedSaves = [];
    engine.exportNow = async (request, ...args) => {
      w.startedSaves.push(request.format);
      if (w.startedSaves.length === 1) await new Promise<void>((resolve) => { w.letFirstSaveFinish = resolve; });
      return exportNow(request, ...args);
    };
  });
  const jobs = () => page.evaluate(() => (window as unknown as Probe).__inflightV3.engine.snapshot().jobs.filter(j => j.kind === 'share'));
  const save = page.getByTestId('v3-share-save');
  const names: string[] = [];
  page.on('download', (file) => names.push(file.suggestedFilename()));
  await save.click();
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as Probe).letFirstSaveFinish))).toBe(true);

  await page.getByRole('button', { name: 'Next photo', exact: true }).click();
  await openSaveSettings(page);
  await page.getByRole('radio', { name: '16-bit TIFF', exact: true }).click();
  await closeSaveSettings(page);
  await expect(save).toBeEnabled({ timeout: 2000 });
  await save.click();

  await expect.poll(async () => (await jobs()).map(j => j.waitingFor).filter(Boolean)).toEqual(['export']);
  await expect(page.getByTestId('v3-share-progress')).toContainText('waiting for a save to finish');
  expect(await page.evaluate(() => (window as unknown as Probe).startedSaves)).toEqual(['jpeg']);
  expect(names).toEqual([]);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Edit/ }).click();
  await page.evaluate(() => (window as unknown as Probe).letFirstSaveFinish());

  await expect.poll(() => names.length, { timeout: 60_000 }).toBe(2);
  expect(names[0]).toMatch(/\.jpg$/i);
  expect(names[1]).toMatch(/\.tiff?$/i);
  expect(names[0].match(/edit-\d/)?.[0]).toBeDefined();
  expect(names[1].match(/edit-\d/)?.[0]).not.toBe(names[0].match(/edit-\d/)?.[0]);
  await expect.poll(async () => (await jobs()).map(j => j.saved?.count)).toEqual([1, 1]);
});

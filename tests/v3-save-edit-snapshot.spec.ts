import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { V3Engine } from '../src/v3/contract';
import { addEditPhotos } from './v3-edit-helpers';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';

interface SaveProbe extends Window {
  __inflightV3: { engine: V3Engine };
  finishQueuedSave?: () => void;
}

const go = (page: Page, place: 'Edit' | 'Export') =>
  page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: new RegExp('^' + place) }).click();

test('a clean Save keeps the clicked edit while a new Save uses the newer edit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop workflow');
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  await addEditPhotos(page, 1);
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact');
  await go(page, 'Export');
  await expectExportReady(page, 1, 60_000);
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click();
  await closeSaveSettings(page);
  const save = page.getByTestId('v3-share-save');
  const waitFile = async () => {
    const file = await page.waitForEvent('download');
    return readFile(await file.path());
  };
  const baselineWait = waitFile();
  await save.click();
  const original = await baselineWait;
  await expect(page.getByTestId('v3-share-progress')).toContainText('Saved 1 file');

  // Let the button start its real task, but hold its dispatch to the renderer like a queued save.
  await page.evaluate(() => {
    const w = window as unknown as SaveProbe;
    const engine = w.__inflightV3.engine;
    const run = engine.exportNow.bind(engine);
    engine.exportNow = async (...args) => {
      engine.exportNow = run;
      await new Promise<void>(resolve => { w.finishQueuedSave = resolve; });
      return run(...args);
    };
  });
  await save.click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as SaveProbe).finishQueuedSave)).toBe(true);
  await go(page, 'Edit');
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  await page.getByTestId('v3-adj-group-light').click();
  const exposure = page.getByTestId('v3-adj-exposure').locator('input[type=range]');
  await exposure.press('End');
  await expect(exposure).toHaveValue('5');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact');
  const queuedWait = waitFile();
  await page.evaluate(() => (window as unknown as SaveProbe).finishQueuedSave?.());
  const queued = await queuedWait;

  await go(page, 'Export');
  await expectExportReady(page, 1, 60_000);
  const subsequentWait = waitFile();
  await save.click();
  const subsequent = await subsequentWait;
  expect(subsequent.equals(original), 'a new Save must include the new Exposure').toBe(false);
  expect(queued.equals(original), 'the earlier Save must not pick up that later Exposure').toBe(true);
});

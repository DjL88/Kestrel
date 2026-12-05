import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { V3Engine } from '../src/v3/contract';
import { addEditPhotos } from './v3-edit-helpers';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';

interface Probe extends Window { __inflightV3: { engine: V3Engine } }

for (const format of ['JPEG', '16-bit TIFF']) {
  test(`exports an unedited pick at source size as ${format} without Auto or opening Edit`, async ({ page }, info) => {
    await page.goto('/v3.html?v3speed=1');
    await expect(page.getByTestId('v3-heading')).toBeVisible();
    const W = 3001, H = 2001; // larger than the 2,560 px review copy
    await addEditPhotos(page, 1, { width: W, height: H });
    // On touch the desktop photo panel is hidden; Select exposes the same action.
    const phone = info.project.name === 'phone';
    const tile = page.getByTestId('v3-tile').first();
    await expect(page.getByRole('status').filter({ hasText: 'All 1 measured' }).first()).toBeVisible();
    if (phone) await page.getByRole('button', { name: 'Select', exact: true }).click();
    await tile.click();
    const selectionBar = page.getByTestId('v3-selection-bar');
    if (phone) await expect(selectionBar).toContainText('1 selected');
    const picking = phone ? selectionBar : page;
    await picking.getByRole('button', { name: /Add to picks/i }).first().click();
    const photo = () => page.evaluate(() => {
      const photo = (window as unknown as Probe).__inflightV3.engine.snapshot().photos[0];
      return { status: photo.edit.status, recipe: !!photo.edit.recipe };
    });
    expect(await photo()).toEqual({ status: 'none', recipe: false });
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
    await openSaveSettings(page);
    await page.getByRole('radio', { name: 'This photo', exact: true }).click();
    await page.getByRole('radio', { name: format, exact: true }).click();
    await closeSaveSettings(page);
    const pending = page.waitForEvent('download');
    await page.getByTestId('v3-share-save').click();
    const download = await pending;
    const data = await readFile(await download.path());
    expect(download.suggestedFilename()).toMatch(format === 'JPEG' ? /\.jpg$/i : /\.tiff?$/i);
    if (format === 'JPEG') {
      const size = await page.evaluate(async (base64) => {
        const image = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + base64)).blob());
        const size = [image.width, image.height]; image.close();
        return size;
      }, data.toString('base64'));
      expect(size).toEqual([W, H]);
    } else {
      expect(data.toString('ascii', 0, 2)).toBe('II');
      const ifd = data.readUInt32LE(4);
      const facts = new Map<number, number>();
      for (let i = 0; i < data.readUInt16LE(ifd); i++) {
        const q = ifd + 2 + i * 12;
        facts.set(data.readUInt16LE(q), data.readUInt16LE(q + 2) === 3 && data.readUInt32LE(q + 4) === 1
          ? data.readUInt16LE(q + 8) : data.readUInt32LE(q + 8));
      }
      expect([facts.get(256), facts.get(257)]).toEqual([W,H]);
      expect(data.readUInt16LE(facts.get(258)!)).toBe(16);
    }
    expect(await photo(), 'Save does not need to add an edit to the catalogue').toEqual({ status: 'none', recipe: false });
  });
}

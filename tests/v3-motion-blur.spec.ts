import { expect, test } from '@playwright/test';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';
import { readFileSync } from 'node:fs';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('Masks: Motion blur changes visible pixels after a keyboard commit and Undo restores them', async ({ page }, info) => {
  await openEdit(page, 2);
  const img = page.getByTestId('v3-edit-image');
  const snapshotOnce = () => img.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    const c = document.createElement('canvas');
    c.width = 60;
    c.height = 120;
    c.getContext('2d')!.drawImage(el, -Math.floor(el.naturalWidth * 0.36), -Math.floor(el.naturalHeight * 0.54));
    return c.toDataURL();
  });
  async function snapshot() {
    // A new exact image retires its previous blob. Sample the replacement instead of failing on the transient decode.
    for (let attempt = 0; ; attempt++) {
      try { return await snapshotOnce(); }
      catch (error) {
        if (attempt === 11 || !String(error).includes('cannot be decoded')) throw error;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    }
  }
  const baseline = await snapshot();
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await page.getByRole('button', { name: 'Whole photo', exact: true }).click();
  await page.getByTestId('v3-mask-motion-blur').locator('summary').click();
  const amount = page.getByRole('slider', { name: /^Motion blur/ });
  const angle = page.getByRole('slider', { name: /^Blur angle/ });
  await expect(angle).toBeDisabled();
  await page.waitForTimeout(800); // separate mask creation and the effect in the history
  await amount.focus();
  await amount.press('End');
  await expect(amount).toHaveValue('100');
  await expect(angle).toBeEnabled();
  await expect(page.getByTestId('v3-mask-overlay')).toHaveCount(0);
  await expect.poll(snapshot, { timeout: 30_000 }).not.toBe(baseline);
  const blurred = await snapshot();
  await amount.blur();
  await page.keyboard.press('Control+z');
  await expect(amount).toHaveValue('0');
  await expect.poll(snapshot, { timeout: 30_000 }).toBe(baseline);
  if (info.project.name !== 'desktop') return;

  await page.keyboard.press('Control+Shift+z');
  await expect.poll(snapshot, { timeout: 30_000 }).toBe(blurred);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click();
  await page.getByRole('radio', { name: 'JPEG', exact: true }).click();
  await closeSaveSettings(page);
  const download = page.waitForEvent('download');
  await page.getByTestId('v3-share-save').click();
  const path = await (await download).path();
  const mae = await page.evaluate(async ({ blurred, jpeg }) => {
    const sample = async (url: string, crop: boolean) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 60;
      canvas.height = 120;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, crop ? -Math.floor(image.naturalWidth * 0.36) : 0, crop ? -Math.floor(image.naturalHeight * 0.54) : 0);
      return ctx.getImageData(0, 0, 60, 120).data;
    };
    const [screen, saved] = await Promise.all([sample(blurred, false), sample(jpeg, true)]);
    return screen.reduce((sum, value, index) => sum + Math.abs(value - saved[index]), 0) / screen.length;
  }, { blurred, jpeg: 'data:image/jpeg;base64,' + readFileSync(path).toString('base64') });
  expect(mae).toBeLessThan(5);
});

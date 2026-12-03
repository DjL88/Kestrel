import { expect, test } from '@playwright/test';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';
import { addEditPhotos } from './v3-edit-helpers';

test('Formats only offers batch Save when photos are ready; This photo can prepare one', async ({ page }) => {
  // Hold real edit work at the worker boundary, so the pending state cannot disappear before we check it.
  await page.addInitScript(() => {
    const w = window as Window & { releasePhotoEdits?: () => void; savedJpeg?: string };
    const real = Worker.prototype.postMessage;
    const held: Array<() => void> = [];
    let paused = true;
    Worker.prototype.postMessage = function (message: { type?: string }, options?: StructuredSerializeOptions | Transferable[]) {
      const send = () => Reflect.apply(real, this, options === undefined ? [message] : [message, options]);
      if (paused && message?.type === 'analyse') held.push(send);
      else send();
    };
    // Observe the real JPEG passed to the download link without writing a test file to disk.
    document.addEventListener('click', (event) => {
      if (!(event.target instanceof HTMLAnchorElement) || !event.target.download || !event.target.href.startsWith('blob:')) return;
      const name = event.target.download;
      event.preventDefault();
      void fetch(event.target.href).then((result) => result.blob()).then(async (blob) => {
        const bytes = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
        if (bytes.join(',') === '255,216,255') w.savedJpeg = name;
      });
    });
    w.releasePhotoEdits = () => {
      paused = false;
      for (const send of held.splice(0)) send();
    };
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 1);
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();

  const save = page.getByTestId('v3-share-save');
  await openSaveSettings(page);
  const batch = page.getByRole('radio', { name: 'No photos ready' });
  const one = page.getByRole('radio', { name: 'This photo' });
  await expect(batch).toBeChecked();
  await expect(save).toBeDisabled();
  await expect(page.getByText('Tick a format to save it.')).toHaveCount(0);
  await one.click();
  await expect(one).toBeChecked();
  await expect(save).toBeEnabled();
  await expect(save).toHaveAccessibleName(/Save 1 file/);
  await batch.click();
  await expect(save).toBeDisabled();

  await one.click();
  await closeSaveSettings(page);
  await save.click();
  await expect(page.getByTestId('v3-share-progress')).toBeVisible();
  await page.evaluate(() => (window as Window & { releasePhotoEdits?: () => void }).releasePhotoEdits?.());
  await expect.poll(() => page.evaluate(() => (window as Window & { savedJpeg?: string }).savedJpeg ?? ''), { timeout: 60_000 }).toMatch(/edit-1.*\.jpg$/);
  await expect(page.getByTestId('v3-share-progress')).toContainText(/Saved 1 file from 1 photo/);
  await openSaveSettings(page);
  const ready = page.getByRole('radio', { name: 'All 1 ready' });
  await ready.click({ timeout: 60_000 });
  await expect(ready).toBeChecked();
  await expect(save).toBeEnabled();
});

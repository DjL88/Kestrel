import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

interface TestWindow extends Window { abortPhotoSaves: boolean; abortPhotoSaveCount: number }

/** A real put request can succeed while the containing transaction later fails. */
test('a failed photo transaction never says Saved; retry saves the newest edit for reopening', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as TestWindow;
    w.abortPhotoSaves = false;
    w.abortPhotoSaveCount = 0;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.transaction.db.name === 'inflight-v3' && this.name === 'photos' && w.abortPhotoSaves) {
        request.addEventListener('success', () => {
          try { this.transaction.abort(); w.abortPhotoSaveCount += 1; } catch { /* another request already aborted this batch */ }
        }, { once: true });
      }
      return request;
    };
  });

  const storedExposure = () => page.evaluate(() => new Promise<number | null>((resolve, reject) => {
    const request = indexedDB.open('inflight-v3', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('photos')) { db.close(); resolve(null); return; }
      const tx = db.transaction('photos', 'readonly');
      const get = tx.objectStore('photos').getAll();
      get.onerror = () => reject(get.error);
      get.onsuccess = () => resolve(get.result[0]?.recipe?.exposure ?? null);
      tx.oncomplete = () => db.close();
    };
  }));

  await openEdit(page, 1);
  const status = page.getByTestId('v3-photo-save-state');
  const retry = page.getByTestId('v3-photo-save-retry');
  await expect(status).toHaveAttribute('data-state', 'saved');
  const previous = await storedExposure();
  expect(previous).not.toBeNull();
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  await page.getByTestId('v3-adj-group-light').click();
  const chips = page.getByTestId('v3-adj-chips');
  if (await chips.count()) await chips.getByRole('button', { name: /^Exposure/ }).click();
  const exposure = page.getByTestId('v3-adj-exposure').locator('input[type=range]');

  await page.evaluate(() => { (window as unknown as TestWindow).abortPhotoSaves = true; });
  await exposure.press('End');
  await expect(exposure).toHaveValue('5');
  await expect(retry).toBeVisible();
  if (test.info().project.name === 'desktop') {
    await expect(page.getByTestId('v3-jobs-bar').getByTestId('v3-photo-save-retry')).toBeVisible();
  }
  await expect(status).toHaveCount(0);
  expect(await storedExposure()).toBe(previous);

  // A newer replacement for the same photo must supersede the first failed value even when it also fails.
  const aborts = await page.evaluate(() => (window as unknown as TestWindow).abortPhotoSaveCount);
  await exposure.press('Home');
  await expect(exposure).toHaveValue('-5');
  await expect.poll(() => page.evaluate(() => (window as unknown as TestWindow).abortPhotoSaveCount)).toBeGreaterThan(aborts);
  await expect(retry).toBeVisible();
  expect(await storedExposure()).toBe(previous);

  await page.evaluate(() => { (window as unknown as TestWindow).abortPhotoSaves = false; });
  await retry.click();
  await expect(status).toHaveAttribute('data-state', 'saved');
  await expect(retry).toHaveCount(0);
  expect(await storedExposure()).toBeLessThan(-1);
  await page.reload();
  expect(await storedExposure()).toBeLessThan(-1);
});

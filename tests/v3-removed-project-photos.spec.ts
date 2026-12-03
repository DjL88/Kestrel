import { expect, test, type Page } from '@playwright/test';
import { expectExportReady } from './v3-share-helpers';

const place = (page: Page, name: RegExp) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name });
const editPicks = (page: Page, n: number) => page.getByRole('button', { name: new RegExp(`^Edit ${n} picks?\\b`) }).click({ timeout: 60_000 });
const exact = (page: Page) => expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });

test('removed photos stay out of a shoot after restart and restore one or all without changing originals', async ({ page }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === 'phone';
  await page.addInitScript(() => {
    const open = () => navigator.storage.getDirectory();
    const w = window as unknown as Record<string, unknown>;
    w.showDirectoryPicker = open;
    w.showOpenFilePicker = async () => {
      const dir = await open();
      return Promise.all(['park-one.jpg', 'park-two.jpg'].map((name) => dir.getFileHandle(name)));
    };
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const entries = ['park-one.jpg', 'park-two.jpg'];
  await page.evaluate(async (names) => {
    const dir = await navigator.storage.getDirectory();
    for (const [i, name] of names.entries()) {
      const c = document.createElement('canvas'); c.width = 480; c.height = 320;
      const g = c.getContext('2d')!;
      g.fillStyle = i ? '#168d45' : '#8148ac'; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = i ? '#e9ec71' : '#27233d'; g.fillRect(i ? 60 : 220, 80, 170, 200);
      const blob = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b!), 'image/jpeg', 1));
      const writer = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await writer.write(blob); await writer.close();
    }
  }, entries);
  const digest = () => page.evaluate(async (names) => {
    const dir = await navigator.storage.getDirectory();
    return Promise.all(names.map(async (name) => {
      const file = await (await dir.getFileHandle(name)).getFile();
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())));
    }));
  }, entries);
  const before = await digest();

  await page.getByTestId('v3-add-photos').click();
  await editPicks(page, 2);
  await exact(page);
  const position = await page.getByTestId('v3-edit-position').textContent();
  const editedName = entries.find((name) => position?.includes(name));
  expect(editedName).toBeDefined();
  const exposureControl = async () => {
    await page.getByRole('tab', { name: /^Adjust/ }).click();
    await page.getByTestId('v3-adj-group-light').click();
    const chips = page.getByTestId('v3-adj-chips');
    if (await chips.count()) await chips.getByRole('button', { name: /^Exposure/ }).click();
    return page.getByTestId('v3-adj-exposure').locator('input[type=range]');
  };
  const exposure = await exposureControl();
  await exposure.press('End');
  await expect(exposure).toHaveValue('5');
  await expect(page.getByTestId('v3-photo-save-state')).toHaveAttribute('data-state', 'saved');
  const remove = async () => {
    const menu = page.getByTestId('v3-edit-menu');
    if (phone) await menu.tap();
    else await menu.press('Enter');
    const action = page.getByRole('menuitem', { name: 'Remove from project' });
    if (phone) await action.tap();
    else {
      await page.getByTestId('v3-make-copy').press('ArrowDown');
      await expect(action).toBeFocused();
      await action.press('Enter');
    }
  };

  // Catalogue refusal must leave both photos in place rather than claiming a remove survived.
  await page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === 'inflight-v3-projects' && JSON.parse(value).projects.some((p: { removedPhotos?: unknown[] }) => p.removedPhotos?.length)) {
        throw new DOMException('Test storage refusal', 'QuotaExceededError');
      }
      orig.call(this, name, value);
    };
    (window as Window & { allowProjectWrite?: () => void }).allowProjectWrite = () => { Storage.prototype.setItem = orig; };
  });
  await remove();
  await expect(page.getByRole('alert').filter({ hasText: 'Nothing was removed or restored' })).toBeVisible();
  await expect(page.getByTestId('v3-edit-position')).toContainText('of 2');
  await page.evaluate(() => (window as Window & { allowProjectWrite?: () => void }).allowProjectWrite?.());

  await remove();
  await expect(page.getByTestId('v3-edit-position')).toContainText('of 1');
  await place(page, /^Export/).click();
  await expectExportReady(page, 1, 60_000);
  await place(page, /^Edit/).click();
  await exact(page);
  await remove(); // Removing the last available photo lands on Add, not a stale Edit canvas.
  await expect(page.getByTestId('v3-project')).toBeVisible();

  const card = page.getByTestId('v3-project');
  const list = page.getByTestId('v3-removed-photos');
  const openRemoved = async () => {
    await card.getByTestId('v3-project-menu').click();
    await page.getByRole('menuitem', { name: 'Removed photos' }).click();
    await expect(list).toBeVisible();
  };
  await page.reload();
  await openRemoved();
  await expect(list.getByRole('button', { name: 'Restore', exact: true })).toHaveCount(2);
  await list.getByRole('listitem').filter({ hasText: editedName! }).getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(list.getByRole('button', { name: 'Restore', exact: true })).toHaveCount(1);
  await list.getByRole('button', { name: 'Close', exact: true }).click();

  await card.locator('.v3-project-open').click();
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await expect(page.getByTestId('v3-tile')).toHaveAccessibleName(new RegExp(editedName!));
  await editPicks(page, 1);
  await exact(page);
  await expect(await exposureControl()).toHaveValue('5');
  await place(page, /^Add/).click();
  await openRemoved();
  await list.getByRole('button', { name: 'Restore all' }).click();
  await expect(list).toHaveCount(0);
  await card.locator('.v3-project-open').click();
  await expect(page.getByTestId('v3-tile')).toHaveCount(2);
  expect(await digest()).toEqual(before);
});

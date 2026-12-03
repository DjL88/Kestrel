import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const addPlace = (page: Page) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Add/ });
const project = (page: Page, restored: boolean) => {
  const cards = page.getByTestId('v3-project');
  return restored ? cards.filter({ hasText: '(restored)' }) : cards.filter({ hasNotText: '(restored)' });
};

async function rate(page: Page, stars: number) {
  await page.getByTestId('v3-tile').first().click();
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press(String(stars));
}
const firstStars = (page: Page, stars: number) => expect(page.getByTestId('v3-tile').first()).toHaveAccessibleName(new RegExp(`${stars} of 5 stars`));

test('back up an open shoot, restore offline, and keep the existing project independent', async ({ page, context }, info) => {
  test.skip(info.project.name === 'phone', 'One full desktop recovery round trip; phone does not have the keyboard used to set rating.');
  await page.addInitScript(() => {
    for (const k of ['showOpenFilePicker', 'showDirectoryPicker']) Object.defineProperty(window, k, { value: undefined, configurable: true });
    const w = window as Window & { backupBytes?: string };
    document.addEventListener('click', (e) => {
      const link = e.target;
      if (!(link instanceof HTMLAnchorElement) || !link.download.endsWith('.inflight.json')) return;
      e.preventDefault();
      void fetch(link.href).then((result) => result.text()).then((text) => { w.backupBytes = text; });
    });
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const file = info.outputPath('edit-1.jpg');
  const jpg = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1000; c.height = 700;
    const g = c.getContext('2d')!;
    g.fillStyle = '#4b7199'; g.fillRect(0, 0, 1000, 700);
    g.fillStyle = '#923e20'; g.fillRect(200, 150, 400, 240);
    return c.toDataURL('image/jpeg').split(',')[1];
  });
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(jpg, 'base64'));
  const addPhoto = () => page.getByTestId('v3-add-input').setInputFiles(file);
  await addPhoto();
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await context.setOffline(true);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Choose/ }).click();
  await rate(page, 5);
  await firstStars(page, 5);
  await addPlace(page).click();
  await project(page, false).getByTestId('v3-project-menu').click();
  await page.getByRole('menuitem', { name: 'Back up project' }).click();
  const bytes = () => page.evaluate(() => (window as Window & { backupBytes?: string }).backupBytes);
  await expect.poll(bytes).toBeTruthy();
  const backup = (await bytes())!;
  expect(JSON.parse(backup).photos[0].edit).toMatchObject({ rating: 5, picked: true, recipe: expect.any(Object) });

  // Change the original shoot after its backup. It must keep the new rating even when the backup is restored.
  await project(page, false).locator('.v3-project-open').click();
  await rate(page, 2);
  await firstStars(page, 2);
  await addPlace(page).click();
  const restore = page.waitForEvent('filechooser');
  await page.getByTestId('v3-project-backup-restore').click();
  await (await restore).setFiles({ name: 'shoot.inflight.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await expect(project(page, true)).toHaveCount(1);
  // The existing card stays open; restore itself does not switch shoots.
  await expect(project(page, false)).toHaveAttribute('data-open', 'true');
  const choose = page.waitForEvent('filechooser');
  await project(page, true).locator('.v3-project-open').click();
  await (await choose).setFiles([]);
  await addPhoto();
  await firstStars(page, 5);
  await expect(page.getByTestId('v3-tile').first()).toHaveAccessibleName(/Ready to edit/);

  await rate(page, 4);
  await firstStars(page, 4);
  await addPlace(page).click();
  const readd = page.waitForEvent('filechooser');
  await project(page, false).locator('.v3-project-open').click();
  await (await readd).setFiles([]);
  await addPhoto();
  await firstStars(page, 2);
});

test('a bad backup leaves an empty library unchanged on desktop and phone', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const pick = page.waitForEvent('filechooser');
  await page.getByTestId('v3-project-backup-restore').click();
  await (await pick).setFiles({ name: 'bad.inflight.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"inflight-project","version":99}') });
  await expect(page.getByTestId('v3-message').filter({ hasText: 'Could not restore this backup. Nothing was replaced.' })).toBeVisible();
  await expect(page.getByTestId('v3-project')).toHaveCount(0);
});

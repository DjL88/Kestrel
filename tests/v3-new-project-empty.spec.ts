import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// The owner's flow (release walkthrough, 1 Dec): "Add a shoot, then New project with a name". From an empty Add there
// was no way to name a project before its first photos: New project… only appeared once photos were open. It is there
// from the start now; naming it opens the photo picker, and naming it again (picker closed) renames the same empty
// shoot rather than making a second one. Drawn photos.

test('Add, empty: New project… names the shoot before its photos; a second name renames it, never duplicates', async ({ page }, testInfo) => {
  // This spec answers the plain file chooser. Chromium's own pickers (which keep handles, tests/v3-projects-remember-
  // files.spec.ts) cannot be driven by Playwright, so they are hidden here and Add falls back to the file input.
  await page.addInitScript(() => {
    for (const name of ['showOpenFilePicker', 'showDirectoryPicker']) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading').first()).toBeVisible({ timeout: 30_000 });
  const start = page.getByTestId('v3-new-project');
  await expect(start).toBeVisible();

  // Name it; the photo picker opens (closed here without choosing).
  await start.click();
  await page.getByTestId('v3-new-project-name').fill('Dipper at the weir draft');
  const picker = page.waitForEvent('filechooser');
  await page.getByTestId('v3-new-project-create').click();
  await picker;
  // Named again before any photos: the same shoot takes the new name.
  await start.click();
  await page.getByTestId('v3-new-project-name').fill('Dipper at the weir');
  const again = page.waitForEvent('filechooser');
  await page.getByTestId('v3-new-project-create').click();
  await again;

  await addEditPhotos(page, 2);
  // A computer's top bar shows the open project's name (a phone's top bar has room only for the place).
  if (testInfo.project.name !== 'phone') await expect(page.getByText('Dipper at the weir', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  const saved = await page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)!;
      if (/project/i.test(key)) { try { const v = JSON.parse(localStorage.getItem(key)!); if (Array.isArray(v?.projects)) return v.projects.map((p: { title: string }) => p.title); } catch { /* not this one */ } }
    }
    return null;
  });
  expect(saved, 'one project, with the second name').toEqual(['Dipper at the weir']);
});

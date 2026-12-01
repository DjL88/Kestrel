import { expect, test, type Page } from '@playwright/test';

// Add: this project or a new one, named; and renaming the open project where its name is shown (owner, V3 test on
// V2Proto, 1 Dec 2026: "what if I want a new project? How do I name it?"). Synthetic pictures are drawn in the page.

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // This spec answers the plain file chooser. Chromium's own pickers (which keep handles, tests/v3-projects-remember-
  // files.spec.ts) cannot be driven by Playwright, so they are hidden here and Add falls back to the file input.
  await page.addInitScript(() => {
    for (const name of ['showOpenFilePicker', 'showDirectoryPicker']) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

/** Settings: on a phone it is in the top bar's ⋯ menu (#2051), on a computer in the rail. */
async function openSettings(page: Page) {
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  } else {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
}

async function addDrawnPhotos(page: Page, count: number, prefix = 'drawn') {
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = 400;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a'][i % 3]; g.fillRect(0, 0, 600, 400);
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(200 + i * 70, 200, 60, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(
    pictures.map((data, i) => ({ name: `${prefix}-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })),
  );
}

const places = (page: Page) => page.getByRole('navigation', { name: 'Places' });
const placeButton = (page: Page, name: string) => places(page).getByRole('button', { name: new RegExp(`^${name}`) });
const currentPlace = (page: Page) => page.locator('.v3-shell').getAttribute('data-place');


test('Add offers this project or a new, named one; the open project is renamed where its name is shown', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  await addDrawnPhotos(page, 2, 'robin');
  await expect.poll(() => currentPlace(page)).toBe('choose');
  await placeButton(page, 'Add').click();
  await expect.poll(() => currentPlace(page)).toBe('add');

  // Add says which project it adds to.
  const add = page.getByTestId('v3-add-photos');
  await expect(add).toHaveText(/^Add to Shoot /);
  const first = (await add.textContent())!.replace(/^Add to /, '').trim();

  // Rename where the name is shown: the header on a computer, the Carry on card everywhere.
  if (!phone) {
    const header = page.getByTestId('v3-header-project');
    await expect(header).toHaveText(first);
    await header.click();
    const field = page.locator('#v3-header-project-field');
    await field.fill('Robins at dawn');
    await field.press('Enter');
    await expect(header).toHaveText('Robins at dawn');
    await expect(header).toBeFocused();
    // Esc cancels, an empty name is never saved.
    await header.click();
    await field.fill('');
    await expect(page.getByTestId('v3-header-project-edit').getByRole('button', { name: 'Save' })).toBeDisabled();
    await field.press('Escape');
    await expect(header).toHaveText('Robins at dawn');
  } else {
    await page.getByTestId('v3-carry-on-rename').click();
    const field = page.locator('#v3-carry-on-rename-field');
    await field.fill('Robins at dawn');
    await field.press('Enter');
  }
  await expect(add).toHaveText('Add to Robins at dawn');

  // New project…: named, the picker opens for it, and the first stays in Projects.
  await page.getByTestId('v3-new-project').click();
  const name = page.getByTestId('v3-new-project-name');
  await expect(name).toHaveValue(/^Shoot /);
  await name.fill('Wrens');
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('v3-new-project-create').click();
  await (await chooser).setFiles([]);
  await expect(page.getByTestId('v3-project').filter({ hasText: 'Robins at dawn' })).toHaveCount(1);
  await expect(page.getByTestId('v3-project').filter({ hasText: 'Wrens' })).toHaveCount(1);
  await addDrawnPhotos(page, 1, 'wren');
  await expect.poll(() => currentPlace(page)).toBe('choose');
  await expect(page.getByTestId('v3-tile')).toHaveCount(1);
  await placeButton(page, 'Add').click();
  await expect(page.getByTestId('v3-add-photos')).toHaveText('Add to Wrens');
  expect(errors).toEqual([]);
});

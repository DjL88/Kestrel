import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openEdit } from './v3-edit-helpers';

// Edit › More › Styles (owner, 30 Nov 2026): looks on top of Auto, one Undo step, Strength, Save as my style, rename,
// delete, export and import, and a community styles pack read from a file. Drawn photos only (v3-edit-helpers.ts).

async function openStyles(page: Page) {
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Tools/ }).click();
  await page.getByTestId('v3-more-styles').click();
  await expect(page.getByTestId('v3-tool-styles')).toBeVisible();
}

/** Undo or Redo with the keys, from outside any field. */
async function undo(page: Page, redo = false) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press(redo ? 'Control+Shift+z' : 'Control+z');
}

test('a style goes on with the keyboard as one Undo step, says "Applied" in words, and Strength or Remove change it', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openStyles(page);
  const styles = page.getByTestId('v3-tool-styles').locator('button[data-style-id]');
  expect(await styles.count()).toBeGreaterThan(20);
  await expect(page.getByTestId('v3-style-applied')).toHaveCount(0);

  const first = styles.first();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('data-applied', 'true');
  await expect(first).not.toHaveAttribute('aria-pressed', /.*/); // pressing again re-applies; it is not a toggle
  await expect(page.getByTestId('v3-style-applied')).toHaveText(/Applied/);
  await expect(page.getByTestId('v3-style-strength')).toBeVisible();

  // One Undo takes the whole style off; Redo puts it back.
  await undo(page);
  await expect(page.getByTestId('v3-style-applied')).toHaveCount(0);
  await undo(page, true);
  await expect(page.getByTestId('v3-style-applied')).toHaveCount(1);

  // Remove puts every slider the style moved back where it was.
  await page.getByTestId('v3-style-remove').click();
  await expect(page.getByTestId('v3-style-applied')).toHaveCount(1); // still the remembered style, at 0 %
  await expect(page.getByTestId('v3-style-strength')).toContainText('0');
  expect(errors).toEqual([]);
});

test('save as my style, rename, export, delete, import it back, and read a community pack', async ({ page }) => {
  test.setTimeout(240_000);
  await openStyles(page);
  // A style on top of Auto is a change beyond Auto, so it can be saved as one of mine.
  await page.getByTestId('v3-tool-styles').locator('button[data-style-id]').first().click();
  await page.getByTestId('v3-style-name').fill('Quiet evening');
  await page.getByTestId('v3-style-save').click();
  await expect(page.getByTestId('v3-style-note')).toHaveText('Saved "Quiet evening".');
  const mine = page.getByTestId('v3-tool-styles').locator('[data-style-id^="mine-"]');
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText('Mine');

  // Rename: Escape cancels and focus goes back to the row's Rename button; saving does the same.
  const renameButton = page.locator('[data-style-rename]');
  await renameButton.click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-tool-styles')).toBeVisible(); // Esc closed only the rename
  await expect(renameButton).toBeFocused();
  await renameButton.click();
  await page.getByRole('textbox', { name: 'Style name' }).first().fill('Calm evening');
  await page.getByRole('button', { name: 'Rename' }).last().click();
  await expect(mine).toContainText('Calm evening');
  await expect(renameButton).toBeFocused();

  const downloadWait = page.waitForEvent('download');
  await page.getByTestId('v3-style-export').click();
  const file = JSON.parse(readFileSync(await (await downloadWait).path(), 'utf8'));
  expect(file.format).toBe('kestrel-styles');
  expect(file.styles[0].name).toBe('Calm evening');
  expect(JSON.stringify(file)).not.toMatch(/masks|framing|heal|"id"/);

  // Delete asks first; Escape closes only the question and focus goes back to Delete.
  const deleteButton = page.locator('[data-style-delete]');
  await deleteButton.click();
  await expect(page.getByTestId('v3-style-delete-ask')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-style-delete-ask')).toHaveCount(0);
  await expect(page.getByTestId('v3-tool-styles')).toBeVisible();
  await expect(deleteButton).toBeFocused();
  await deleteButton.click();
  await page.getByTestId('v3-style-delete-ask').getByRole('button', { name: 'Delete' }).click();
  await expect(mine).toHaveCount(0);
  await expect(page.getByTestId('v3-style-import')).toBeFocused(); // no styles of yours left: focus goes to Import

  await page.getByTestId('v3-style-file').setInputFiles({ name: 'kestrel-styles.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await expect(page.getByTestId('v3-style-note')).toHaveText('1 added, 0 updated, 0 skipped.');
  await expect(mine).toHaveCount(1);

  const pack = {
    format: 'kestrel-styles-pack', version: 1, revision: 1, day: '2026-11-30', privacy: { minPeople: 25, epsilon: 1, delta: 1e-6 },
    styles: [{ id: 'landscape-bright-and-clean', name: 'Bright and clean', genres: ['landscape'], delta: { exposure: 0.3, contrast: -0.1 }, people: 40, photos: 900 }],
  };
  await page.getByTestId('v3-style-file').setInputFiles({ name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(pack)) });
  await expect(page.getByTestId('v3-style-note')).toHaveText('Community styles, revision 1: 1 styles.');
  await expect(page.locator('[data-style-id="community:landscape-bright-and-clean"]')).toContainText('Community, 40 people');

  await page.getByTestId('v3-style-file').setInputFiles({ name: 'pack.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...pack, revision: 2 })) });
  await expect(page.getByTestId('v3-style-note')).toHaveText('Community styles, revision 2: 1 styles. It replaced revision 1.');

  await page.getByTestId('v3-style-file').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(1024 * 1024 + 1, 32) });
  await expect(page.getByTestId('v3-style-note')).toHaveText('That file is too large for a styles file (over 1 MB).');

  await page.getByTestId('v3-style-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') });
  await expect(page.getByTestId('v3-style-note')).toHaveText('That file is not a Kestrel styles file.');
});

test('a .cube LUT is checked, kept on the device, put on with an amount as one Undo step, and a bad file is refused in words', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openStyles(page);
  await page.getByTestId('v3-luts').locator('summary').click();
  await expect(page.getByTestId('v3-lut-amount')).toHaveCount(0);

  // A refused file says why and changes nothing.
  await page.getByTestId('v3-lut-file').setInputFiles({ name: 'broken.cube', mimeType: 'text/plain', buffer: Buffer.from('LUT_3D_SIZE 2\n0 0 0\n') });
  await expect(page.getByTestId('v3-lut-note')).toHaveText('That file is not a usable .cube LUT.');
  await expect(page.getByTestId('v3-lut-amount')).toHaveCount(0);

  // A synthetic 2-point 3D LUT that swaps red and blue.
  const rows: string[] = [];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) rows.push(`${b} ${g} ${r}`);
  await page.getByTestId('v3-lut-file').setInputFiles({ name: 'swap.cube', mimeType: 'text/plain', buffer: Buffer.from(`TITLE "Swap"\nLUT_3D_SIZE 2\n${rows.join('\n')}\n`) });
  await expect(page.getByTestId('v3-lut-note')).toContainText('Added');
  await expect(page.getByTestId('v3-lut')).toHaveCount(1);
  await expect(page.getByTestId('v3-lut-amount')).toBeVisible();

  await undo(page);
  await expect(page.getByTestId('v3-lut-amount')).toHaveCount(0);
  await undo(page, true);
  await expect(page.getByTestId('v3-lut-amount')).toBeVisible();
  await page.getByTestId('v3-lut-remove').click();
  await expect(page.getByTestId('v3-lut-amount')).toHaveCount(0);
  expect(errors).toEqual([]);
});

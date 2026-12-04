import { expect, test, type Download } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addEditPhotos } from './v3-edit-helpers';

test('the downloaded edit summary uses the app language, not the browser language', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kestrel-language', 'fr'));
  await page.goto('/v3.html');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  await addEditPhotos(page, 1);
  await page.getByTestId('v3-edit-best').click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });

  await page.getByRole('button', { name: /^Exporter/ }).first().click();
  await page.getByTestId('v3-share-save-settings').click();
  const sheet = page.getByTestId('v3-share-save-settings-sheet');
  await sheet.getByTestId('v3-share-into-files').click();
  const summary = sheet.getByTestId('v3-share-edit-receipt');
  await expect(summary).not.toBeChecked();
  await summary.check();
  await sheet.getByRole('button', { name: 'Fermer', exact: true }).click();

  const files: Download[] = [];
  page.on('download', (file) => files.push(file));
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => files.length, { timeout: 60_000 }).toBe(2);
  const image = files.find((file) => /\.jpe?g$/i.test(file.suggestedFilename()));
  const receipt = files.find((file) => /\.txt$/i.test(file.suggestedFilename()));
  expect(image?.suggestedFilename()).toBeTruthy();
  expect(receipt?.suggestedFilename()).toBe('edit-1 edit receipt.txt');
  const text = readFileSync(await receipt!.path(), 'utf8');
  expect(text).toMatch(/^InFlight · Résumé des retouches\nPhoto: edit-1\.jpg/);
  expect(text).toContain('Types de fichier: JPEG');
  expect(text).toContain('Source de la photo: Fichier image');
  expect(text).toContain('Aucune retouche générative. Original intact.');
  expect(text).not.toMatch(/Kestrel edit receipt|Developed from:|Recipe:/);
});

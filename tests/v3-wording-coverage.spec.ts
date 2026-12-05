import { expect, test } from '@playwright/test';
import { openSaveSettings } from './v3-share-helpers';

test('V3 uses French for photo details and Export in an English browser', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('kestrel-language', 'fr'));
  await page.goto('/v3.html');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  const jpg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 480;
    const ctx = canvas.getContext('2d')!;
    const colour = ctx.createLinearGradient(0, 0, 720, 480);
    colour.addColorStop(0, '#9cb8cd');
    colour.addColorStop(1, '#3f593b');
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 720, 480);
    for (let x = 330; x < 560; x += 8) {
      ctx.fillStyle = x % 3 ? '#393431' : '#f4efdd';
      ctx.fillRect(x, 205, 6, 130);
    }
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles({ name: 'synthetic.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg, 'base64') });
  await page.getByTestId('v3-tile').first().click({ timeout: 60_000 });
  if (info.project.name === 'phone') {
    // Phones open Large view, not the desktop photo details rail.
    await page.getByRole('button', { name: /^Retoucher \(/ }).click();
  } else {
    const input = page.getByTestId('v3-keywords-input');
    await expect(input).toHaveAttribute('placeholder', 'Ajouter des mots-clés');
    await expect(input).toHaveAttribute('title', /keyword:Oiseaux/);
    await input.fill('Oiseaux > Martin-pêcheur');
    await input.press('Enter');
    await expect(page.getByTestId('v3-keyword-list')).toContainText('Martin-pêcheur');
    await expect(page.getByTestId('v3-evidence')).toContainText('Source : fichier image');
    await page.getByTestId('v3-edit-best').click({ timeout: 120_000 });
  }
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', 'edit');
  await page.getByRole('button', { name: /^Exporter/ }).first().click();
  await openSaveSettings(page);
  const summary = page.getByTestId('v3-share-edit-receipt');
  await expect(summary).toHaveAccessibleName('Enregistrer le résumé des retouches');
  await expect(summary).toHaveAccessibleDescription(/fichier texte/);
  await expect(summary).not.toBeChecked();
  await summary.check();
  await expect(summary).toBeChecked();
});

import { expect, test, type Page } from '@playwright/test';

async function appearance(page: Page) {
  await page.getByTestId('v3-more-menu').click({ timeout: 15_000 });
  await page.getByRole('menuitem', { name: 'Settings' }).click({ timeout: 15_000 });
  await page.getByTestId('v3-settings-tab-appearance').click();
  const option = page.getByTestId('v3-settings').getByRole('switch', { name: 'Main colours', exact: true });
  await expect(option).toBeVisible();
  return option;
}

test('Edit describes the displayed photo in words using the same preference as Appearance', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900; canvas.height = 600;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#ac1824'; g.fillRect(0, 0, 540, 600);
    g.fillStyle = '#269b2c'; g.fillRect(540, 0, 270, 600);
    g.fillStyle = '#757575'; g.fillRect(810, 0, 90, 600);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles({
    name: 'colour-bands.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes, 'base64'),
  });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  if (phone) await page.getByTestId('v3-edit-sheet').getByRole('tab', { name: /^Auto/ }).click();
  const edit = page.getByTestId('v3-checks').getByRole('switch', { name: 'Main colours', exact: true });
  const palette = page.getByRole('list', { name: 'Main colours', exact: true });
  await expect(edit).not.toBeChecked();
  await expect(palette).toHaveCount(0);
  if (phone) await edit.tap();
  else {
    await edit.focus();
    await expect(edit).toBeFocused();
    await edit.press('Space');
  }
  await expect(edit).toBeChecked();
  await expect(palette.getByRole('listitem').first()).toContainText(/^red/);
  await expect(palette).toContainText(/green/);
  const setting = await appearance(page);
  await expect(setting).toBeChecked();
  await setting.click();
  await expect(setting).not.toBeChecked();
  await page.getByTestId('v3-settings').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(edit).not.toBeChecked();
  await expect(palette).toHaveCount(0);

  // A change from Edit is kept after restarting the app, and Appearance still sees the same setting.
  await edit.click();
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(await appearance(page)).toBeChecked();
});

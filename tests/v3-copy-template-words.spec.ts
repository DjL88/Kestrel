import { expect, test } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';

test('Copy to explains an invalid folder pattern in the app language, not the browser language', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Copy to is a desktop-app setting.');
  await page.addInitScript(() => {
    localStorage.setItem('kestrel-language', 'fr');
    localStorage.setItem('kestrel.copyTo.v1', JSON.stringify({ on: true, originals: 'auto', root: 'D:\\Photos' }));
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async () => { throw new Error('No native operations are available in this test'); },
      transformCallback: () => 0,
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    };
  });
  await page.goto('/v3.html');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await openV3SettingsTab(page, 'files');
  const section = page.getByTestId('v3-copy-to');
  const field = section.locator('input[spellcheck="false"]');
  await field.fill('{bogus}');
  await expect(section.getByText('Élément inconnu {bogus}. Utilisez les éléments indiqués ci-dessus.')).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(/Élément inconnu/);
  await expect(section.getByText(/For example:|Unknown part/)).toHaveCount(0);

  await field.fill('2026/../test');
  await expect(section.getByText('Vérifiez le modèle de dossier et utilisez les éléments indiqués ci-dessus.')).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'true');

  await field.fill('{projectName}');
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(section.getByText(/Par exemple :.*Puffins/)).toBeVisible();
  await expect(section.getByText(/Élément inconnu|Vérifiez le modèle/)).toHaveCount(0);
});

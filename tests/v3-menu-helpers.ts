import type { Page } from '@playwright/test';

/**
 * Settings is a plain item at the rail's foot (a labelled "Settings" button in the top bar on a phone); Keyboard shortcuts
 * is a Settings tab. The account menu is retired, so both helpers go straight to Settings.
 */
export async function openV3Settings(page: Page) {
  await page.getByTestId('v3-settings-button').first().click();
}

export async function openV3Keys(page: Page) {
  await openV3Settings(page);
  const back = page.getByTestId('v3-sheet-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId('v3-settings-tab-shortcuts').click();
}

/**
 * Settings is a page of tabs (Account, Look and layout, Files, Learning, Shortcuts, Devices, Your own AI, About and help).
 * On a phone the tabs are a list you tap into, with back; elsewhere they run down the left. This opens Settings if
 * needed, then the tab.
 */
export async function openV3SettingsTab(page: Page, tab: 'account' | 'appearance' | 'files' | 'shortcuts' | 'peripherals' | 'own' | 'learning' | 'about') {
  if (!(await page.getByTestId('v3-settings').isVisible())) await openV3Settings(page);
  const back = page.getByTestId('v3-sheet-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId(`v3-settings-tab-${tab}`).click();
}

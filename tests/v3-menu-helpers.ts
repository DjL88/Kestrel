import type { Page } from '@playwright/test';

/**
 * Settings and Keyboard shortcuts live in the account menu: the button at the rail's foot on a computer or tablet, the
 * ⋯ in the top bar on a phone (AccountMenu.tsx). Both carry the same test id, so one helper serves every layout.
 */
async function openMenu(page: Page) {
  const menu = page.getByTestId('v3-more-menu').first();
  if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
}

export async function openV3Settings(page: Page) {
  await openMenu(page);
  await page.getByTestId('v3-more-menu-list').getByTestId('v3-settings-button').click();
}

export async function openV3Keys(page: Page) {
  await openMenu(page);
  await page.getByTestId('v3-more-menu-list').getByTestId('v3-keys-button').click();
}

/**
 * Settings is a page of tabs (Account, Appearance, Shortcuts, Peripherals, Bring your own). On a phone the tabs are a
 * list you tap into, with ‹ back; elsewhere they run down the left. This opens Settings if needed, then the tab.
 */
export async function openV3SettingsTab(page: Page, tab: 'account' | 'appearance' | 'files' | 'shortcuts' | 'peripherals' | 'own' | 'autoCorrect') {
  if (!(await page.getByTestId('v3-settings').isVisible())) await openV3Settings(page);
  const back = page.getByTestId('v3-sheet-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId(`v3-settings-tab-${tab}`).click();
}

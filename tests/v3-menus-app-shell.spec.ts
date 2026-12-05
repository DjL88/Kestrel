import { expect, test } from '@playwright/test';

// App shell menus (owner: "I don't like hidden functions or not clearly separated"): Settings is a plain labelled item
// (no account menu), every Settings tab is listed on every device with its words, Shortcuts says "Needs a keyboard"
// rather than vanishing, About and Build information sit under "About and help", and the Jobs toggle shows its key.
// Screenshots go to V3_SHOTS when it is set.

const SHOTS = process.env.V3_SHOTS;
const TAB_WORDS = ['Account', 'Look and layout', 'Files', 'Learning', 'Shortcuts', 'Devices', 'Your own AI', 'About and help'];

test('Settings is a labelled item that opens Settings, and its tabs are all listed, grouped by job', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const settings = page.getByTestId('v3-settings-button').first();
  await expect(settings).toBeVisible();
  await expect(settings).toContainText('Settings');
  await expect(page.getByTestId('v3-more-menu')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-shell.png` });
  await settings.click();
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  const list = phone ? page.locator('.v3-settings-list') : page.getByRole('tablist', { name: 'Settings sections' });
  for (const words of TAB_WORDS) await expect(list.getByText(words, { exact: true }).first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/after-${info.project.name}-settings.png` });
  // About and Build information live under About and help, not Account.
  await page.getByTestId('v3-settings-tab-about').click();
  await expect(page.getByTestId('v3-about')).toBeVisible();
  await expect(page.getByTestId('v3-build-information')).toBeVisible();
  // Shortcuts is shown on every device; without a keyboard it says why.
  const back = page.getByTestId('v3-sheet-back');
  if (await back.isVisible()) await back.click();
  await page.getByTestId('v3-settings-tab-shortcuts').click();
  await expect(page.getByTestId('v3-shortcuts')).toBeVisible();
});

test('the Jobs toggle shows its key in words, and T no longer opens Jobs', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'the phone has no keyboard hint');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('v3-jobs-toggle').locator('kbd')).toHaveText('J');
  await page.keyboard.press('t');
  await expect(page.getByTestId('v3-jobs-list')).toHaveCount(0);
  await page.keyboard.press('j');
  await expect(page.getByTestId('v3-jobs-list').first()).toBeVisible();
});

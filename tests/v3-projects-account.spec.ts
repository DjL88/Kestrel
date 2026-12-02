import { expect, test, type Page } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';

// InFlight V3 Projects home and the optional account, brought across from V2 (owner wireframe: "maintain this flow from
// V2 into the new version. Sign in / Sign up, Pro TBC"). The signed-out path must work end to end and offline; sign-in
// must be reachable but never required; the Pro screens (Choose a plan, Cloud credit, Check and pay) stay switched off.
// Synthetic pictures are drawn in the page; nothing comes from a camera or a person.

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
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

test('signed out and offline: add, choose, edit, share and Projects all work; no sign-in wall', async ({ page, context }, testInfo) => {
  const errors = await open(page);
  // At most one dismissible line about accounts on first run, and it says none is needed.
  await expect(page.getByTestId('v3-account-hint')).toHaveCount(1);
  await expect(page.getByTestId('v3-account-hint')).toContainText('No account needed.');

  // The web preview fetches V3's decode worker on first use (an installed app has it locally), so the first photo is
  // read online; everything after that, including the rest of the import, runs with the network off.
  await addDrawnPhotos(page, 1);
  await expect.poll(() => currentPlace(page)).toBe('choose');
  await expect(page.getByText('All 1 measured', { exact: true })).toHaveCount(1, { timeout: 60_000 });
  // The shell must have taken control before simulating a network drop, and the Add transition must
  // have finished updating the place before injecting files into an input that exists on every screen.
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 30_000 }).toBe(true);
  await context.setOffline(true);
  await placeButton(page, 'Add').click();
  await expect.poll(() => currentPlace(page)).toBe('add');
  await addDrawnPhotos(page, 2, 'offline');
  await expect.poll(() => currentPlace(page)).toBe('choose');
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit \d+ picks?\b/ }).click({ timeout: 60_000 });
  await expect.poll(() => currentPlace(page)).toBe('edit');
  await placeButton(page, 'Export').click();
  await expect.poll(() => currentPlace(page)).toBe('share');
  // No account sheet ever opened by itself.
  await expect(page.getByTestId('v3-account-sheet')).toBeHidden();

  // Projects home: the session is one shoot, with counts and when it was edited.
  await placeButton(page, 'Add').click();
  const card = page.getByTestId('v3-project');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('3 photos');
  await expect(card).toContainText('Edited today');
  await expect(card).toContainText('Open now'); // the open shoot says so in words, not only by its outline
  // Opening the open shoot goes to Choose.
  await card.getByRole('button', { name: /^Shoot / }).first().click();
  await expect.poll(() => currentPlace(page)).toBe('choose');

  // ⋯ menu: rename by keyboard.
  await placeButton(page, 'Add').click();
  const menu = card.getByTestId('v3-project-menu');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const name = card.getByRole('textbox', { name: 'Name' });
  await name.fill('Kestrels at dusk');
  await name.press('Enter');
  await expect(card).toContainText('Kestrels at dusk');

  // Kept between visits (offline is fine: nothing is fetched).
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByTestId('v3-project')).toContainText('Kestrels at dusk');
  await expect(page.getByTestId('v3-project')).toContainText('3 photos');
  // Not open in this window any more: Carry on offers it, and opening it asks for its photos again.
  await expect(page.getByTestId('v3-projects-carry-on')).toBeVisible();

  if (testInfo.project.name === 'phone') {
    for (const button of [page.getByTestId('v3-projects-carry-on'), page.getByTestId('v3-projects-new'), page.getByTestId('v3-project-menu')]) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways).toBe(0);
    // The main action stays in thumb reach.
    const primary = (await page.getByTestId('v3-add-photos').boundingBox())!;
    expect(primary.y).toBeGreaterThan(page.viewportSize()!.height * 0.66);
  }
  expect(errors).toEqual([]);
});

test('sign in or create an account is reachable from Settings › Account and the first-run line, and closes', async ({ page, context }) => {
  const errors = await open(page);
  await openSettings(page);
  await openV3SettingsTab(page, 'account');
  const account = page.getByTestId('v3-account-section');
  await expect(account).toContainText('Not signed in.');
  await expect(account).toContainText('Optional. Everything works without one.');
  await account.getByTestId('v3-account-sign-in').click();
  const sheet = page.getByTestId('v3-account-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Sign in or create an account' })).toBeVisible();
  // V2's own sign-in panel, restyled: email is always offered.
  await expect(sheet.getByTestId('welcome-sign-in')).toBeVisible();
  await sheet.getByRole('button', { name: /email/i }).first().click();
  await expect(sheet.getByLabel('Email', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Offline, the panel says it needs a connection instead of failing.
  await context.setOffline(true);
  await page.getByTestId('v3-account-hint').getByRole('button', { name: 'Sign in' }).click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('welcome-offline-sign-in')).toBeVisible();
  await page.keyboard.press('Escape');
  await context.setOffline(false);

  // Dismissed once, it stays dismissed.
  await page.getByTestId('v3-account-hint').getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByTestId('v3-account-hint')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('v3-account-hint')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Pro screens are not reachable while the Pro flag is off (the default)', async ({ page }) => {
  const paymentRequests: string[] = [];
  page.on('request', (request) => { if (/paddle|checkout|pricing/i.test(request.url())) paymentRequests.push(request.url()); });
  const errors = await open(page);
  await openSettings(page);
  await openV3SettingsTab(page, 'account');
  await expect(page.getByTestId('v3-account-section')).toBeVisible();
  await expect(page.getByTestId('v3-pro-plans')).toHaveCount(0);
  await expect(page.getByTestId('v3-pro-sheet')).toHaveCount(0);
  for (const words of ['Choose a plan', 'Cloud credit', 'Check and pay', 'Subscribe to InFlight Pro']) {
    await expect(page.getByText(words)).toHaveCount(0);
  }
  await page.keyboard.press('Escape');
  await page.getByTestId('v3-account-hint').getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('v3-account-sheet')).toBeVisible();
  await expect(page.getByText('Choose a plan')).toHaveCount(0);
  expect(paymentRequests).toEqual([]);
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';

// V3 Settings › Account once signed in (V2's Account settings brought across): who is signed in, the plan on this
// device, and Download my data / Delete my account, which say plainly when this build has no account service.
//
// Mocked sign-in: the test build has no Firebase project, so "signed in" is the launch profile the shared sign-in writes
// (`providers/launchMemory`), set before the page loads. The provider-specific rows (email, verified, ways to sign in)
// need a real Firebase session and are covered by unit tests (src/v3/ui/accountFacts.test.ts, core/signInOptions);
// a real Google, Apple or Microsoft sign-in is not run here. No payment page is ever requested.

const PROFILE = JSON.stringify({ signedIn: true, displayName: 'Sam Example', initial: 'S' });

async function open(page: Page, signedIn: boolean) {
  const errors: string[] = [];
  const payments: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (/paddle|checkout/i.test(request.url())) payments.push(request.url()); });
  if (signedIn) await page.addInitScript((profile) => { try { localStorage.setItem('inflight.launch.profile', profile); } catch { /* none */ } }, PROFILE);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return { errors, payments };
}

/** Settings: on a phone it is in the top bar's ⋯ menu, on a computer in the rail. */
async function openSettings(page: Page) {
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  } else {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
}

test('signed in: name, plan on this device, data and deletion say when they are not in this build; sign out keeps everything', async ({ page }, testInfo) => {
  const { errors, payments } = await open(page, true);
  await openSettings(page);
  const account = page.getByTestId('v3-account-section');
  await expect(account).toContainText('Signed in as Sam Example');
  await expect(account).toContainText('Optional. Everything works without one.');
  const details = account.getByTestId('v3-account-details');
  await expect(details).toBeVisible();
  // The plan is read from this device: no licence held, so Basic, said in words.
  await expect(details.getByTestId('v3-account-plan')).toHaveAttribute('data-plan', 'basic');
  await expect(details.getByTestId('v3-account-plan')).toContainText('Plan: Basic');
  // No account service in this build: said plainly, never a dead button.
  await expect(details.getByTestId('v3-account-data-unavailable')).toContainText('Download my data and Delete my account are not available in this version yet.');
  await expect(details).toContainText('Signing in uploads nothing');
  // Pro stays switched off.
  await expect(page.getByTestId('v3-pro-plans')).toHaveCount(0);

  if (testInfo.project.name === 'phone') {
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways).toBe(0);
    const signOut = account.getByRole('button', { name: 'Sign out', exact: true });
    expect((await signOut.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }

  await account.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(account).toContainText('Not signed in.');
  await expect(account.getByTestId('v3-account-details')).toHaveCount(0);
  await expect(account.getByTestId('v3-account-sign-in')).toBeVisible();
  expect(payments).toEqual([]);
  expect(errors).toEqual([]);
});

test('signed in and offline: the account says it waits, the plan still shows, local work is not touched', async ({ page, context }) => {
  const { errors } = await open(page, true);
  await context.setOffline(true);
  await openSettings(page);
  const account = page.getByTestId('v3-account-section');
  // Opened offline on the web, the account screen's code may not be here yet: it says so, and nothing breaks.
  await expect(account).toContainText('Offline. Changes to your account wait until you are back online.');
  await expect(account).toContainText('Signed in as Sam Example');
  await expect(account.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await expect(page.getByText('Something went wrong')).toHaveCount(0);
  // Back online it loads by itself, with the plan read from this device.
  await context.setOffline(false);
  const details = account.getByTestId('v3-account-details');
  await expect(details.getByTestId('v3-account-plan')).toContainText('Plan: Basic', { timeout: 15_000 });
  await expect(account.getByTestId('v3-account-offline')).toHaveCount(0);
  await expect(account.getByTestId('v3-account-details-waiting')).toHaveCount(0);
  // Offline again with the screen loaded: it says it waits and still shows the plan.
  await context.setOffline(true);
  await expect(details.getByTestId('v3-account-offline')).toBeVisible();
  await expect(details.getByTestId('v3-account-plan')).toContainText('Plan: Basic');
  await context.setOffline(false);
  expect(errors).toEqual([]);
});

test('signed out: no account details load, and sign-in offers email and password', async ({ page }) => {
  const { errors } = await open(page, false);
  await openSettings(page);
  const account = page.getByTestId('v3-account-section');
  await expect(account).toContainText('Not signed in.');
  await expect(account.getByTestId('v3-account-details')).toHaveCount(0);
  await account.getByTestId('v3-account-sign-in').click();
  const sheet = page.getByTestId('v3-account-sheet');
  await expect(sheet.getByTestId('welcome-sign-in')).toBeVisible();
  // Email and password is always a way in.
  await sheet.getByRole('button', { name: /email/i }).first().click();
  await expect(sheet.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(sheet.getByLabel('Password', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  expect(errors).toEqual([]);
});

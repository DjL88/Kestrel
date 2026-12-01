import { expect, test, type Download, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { toShare } from './v3-share-helpers';

// Basic and Pro, cloud credits and the Basic watermark (owner, 1 Dec 2026; src/core/credits.ts, src/v3/ui/plans.ts).
// The plans switch is off by default; these tests turn it on for this browser only (the preview key). Accounts and
// Paddle are not reached: signed out is the real state, and "signed in" is a kept profile plus a kept /v1/me/credits
// answer, read offline, exactly as the app keeps them. Synthetic pictures are drawn in the page.

const PLANS_ON = 'inflight-v3-plans-preview';
const DAY = 86_400_000;

async function switchOn(page: Page, extra: Record<string, string> = {}) {
  await page.addInitScript(({ key, more }) => {
    localStorage.setItem(key, '1');
    for (const [k, v] of Object.entries(more)) localStorage.setItem(k, v);
  }, { key: PLANS_ON, more: extra });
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

/** The phone keeps the finishing panel in a sheet; open it when it is not already showing. */
async function openWatermark(page: Page) {
  const tabs = page.getByRole('tab', { name: 'Overlay' });
  if (!(await tabs.isVisible())) await page.getByRole('button', { name: /^Finishing/ }).first().click();
  await page.getByRole('tab', { name: 'Watermark' }).click();
}

/** A kept "signed in" account and its last credits answer (what usePlanSync stores after /v1/me/credits). */
function signedInWith(plan: 'basic' | 'pro', checkedAtMs: number) {
  const now = new Date(checkedAtMs);
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const body = {
    plan,
    rules: { monthly: { basic: 50, pro: 2000, plus: 2000 } },
    wallet: plan === 'pro'
      ? { monthlyIncluded: 2000, monthlyLeft: 1800, graceLeft: 300, graceEndsAtMs: monthStart + 7 * DAY, topUpLeft: 5000, resetsAtMs: Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1), needsVerifiedSignIn: false }
      : { monthlyIncluded: 50, monthlyLeft: 50, graceLeft: 0, graceEndsAtMs: null, topUpLeft: 0, resetsAtMs: Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1), needsVerifiedSignIn: false },
  };
  return {
    'inflight.launch.profile': JSON.stringify({ signedIn: true, displayName: 'Sam', initial: 'S' }),
    'inflight-v3-credits': JSON.stringify({ body, checkedAtMs }),
  };
}

/** Mean brightness of the bottom-right corner (where the kite sits by default) of a saved JPEG, read in the page. */
async function cornerBrightness(page: Page, download: Download, path: string): Promise<number> {
  await download.saveAs(path);
  const data = readFileSync(path).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
    const w = Math.round(c.width * 0.12), h = Math.round(c.height * 0.12);
    const px = g.getImageData(c.width - w, c.height - h, w, h).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += (px[i] + px[i + 1] + px[i + 2]) / 3;
    return sum / (px.length / 4);
  }, data);
}

test('switch off (the default): no plan lines and no lock', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openSettings(page);
  await expect(page.getByTestId('v3-account-section')).toBeVisible();
  await expect(page.getByTestId('v3-plan-section')).toHaveCount(0);
});

test('Basic, signed out: says so calmly, Upgrade opens Pro, the kite stays on and is in the saved file; text overlays still work', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await switchOn(page);
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));
  const errors = await toShare(page, 1);

  await openWatermark(page);
  const library = page.getByTestId('v3-share-mark-library');
  await expect(library.getByRole('radio', { name: /InFlight kite/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('v3-share-mark-none')).toBeDisabled();
  await expect(page.getByTestId('v3-share-mark-none')).toContainText('None (Pro)');
  await expect(page.getByTestId('v3-share-mark-locked')).toContainText('Pro lets you change or remove it.');
  // Size still changes (and the overlay tab is untouched).
  await expect(page.getByRole('tab', { name: 'Overlay' })).toBeEnabled();

  // Save: the clean file and the copy with the kite (the With overlay copy exists because the kite is on it).
  await page.getByTestId('v3-share-save').click();
  await expect.poll(() => downloads.length, { timeout: 120_000 }).toBe(2);
  const corners = await Promise.all(downloads.map((d, i) => cornerBrightness(page, d, testInfo.outputPath(`plan-${i}.jpg`))));
  // The drawn ground in that corner is dark green; the light kite makes one file's corner clearly brighter.
  expect(Math.max(...corners) - Math.min(...corners)).toBeGreaterThan(8);

  // Settings › Account › Plan and credits.
  await page.keyboard.press('Escape');
  await openSettings(page);
  const plan = page.getByTestId('v3-plan-section');
  await expect(plan).toHaveAttribute('data-plan', 'basic');
  await expect(page.getByTestId('v3-plan-name')).toHaveText('Plan: Basic');
  await expect(plan).toContainText('50 cloud credits a month once you sign in');
  await expect(page.getByTestId('v3-credits-unknown')).toHaveText('Sign in to get your monthly cloud credits. Nothing on this device needs an account.');
  await page.getByTestId('v3-plan-upgrade').click();
  // Paddle is never reached signed out: the Pro sheet asks for an account first.
  await expect(page.getByTestId('v3-pro-sheet')).toBeVisible();
  await expect(page.getByTestId('v3-pro-sheet')).toContainText('Sign in first.');
  expect(errors).toEqual([]);
});

test('Pro, signed in and offline: last answer used, credits in three lines, watermark free to change', async ({ page, context }) => {
  test.setTimeout(300_000);
  const now = Date.now();
  await switchOn(page, signedInWith('pro', now - 2 * 60_000));
  const errors = await toShare(page, 1);
  await context.setOffline(true);

  await openWatermark(page);
  await expect(page.getByTestId('v3-share-mark-none')).toBeEnabled();
  await expect(page.getByTestId('v3-share-mark-locked')).toHaveCount(0);
  await page.getByTestId('v3-share-mark-none').click();
  await expect(page.getByTestId('v3-share-mark-none')).toHaveAttribute('aria-checked', 'true');

  await page.keyboard.press('Escape');
  await openSettings(page);
  await expect(page.getByTestId('v3-plan-name')).toHaveText('Plan: Pro');
  await expect(page.getByTestId('v3-credits-monthly')).toContainText('This month: 1,800 of 2,000 credits left');
  const graceEnds = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1) + 7 * DAY;
  if (Date.now() < graceEnds) await expect(page.getByTestId('v3-credits-grace')).toContainText('From last month: 300 credits, used first');
  else await expect(page.getByTestId('v3-credits-grace')).toHaveCount(0);
  await expect(page.getByTestId('v3-credits-topup')).toHaveText('Top-up credits: 5,000. They never expire.');
  await expect(page.getByTestId('v3-credits-offline')).toContainText('Offline. Last checked');
  await expect(page.getByTestId('v3-plan-upgrade')).toHaveCount(0);
  await expect(page.getByTestId('v3-plan-topup')).toBeVisible();
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// InFlight V3 place names from GPS, offline (owner, 1 Dec 2026: "yes please include the placenames"), desktop and phone.
// The two synthetic GPS photos are drawn shapes with a GPS position written in (tests/fixtures/make_gps_fixtures.py:
// Westminster and Caracas); the third is drawn in the page with no EXIF. Nothing comes from a camera or a person. The
// place table is one of the app's own files: the page never asks any other host for a place.

const fixture = (name: string) => ({ name, mimeType: 'image/jpeg', buffer: readFileSync(new URL(`./fixtures/${name}`, import.meta.url)) });

async function open(page: Page) {
  const errors: string[] = [];
  const outside: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (!/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(request.url())) outside.push(request.url()); });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return { errors, outside };
}

async function drawnNoGps(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = 400;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#2b4a6f'; g.fillRect(0, 0, 600, 400);
    g.fillStyle = '#e0c040'; g.fillRect(80, 120, 200, 160);
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  });
  return Buffer.from(data, 'base64');
}

test('Group by Place: "Near …" groups from GPS, worked out on the device; a photo with no GPS is "Place not known"', async ({ page }, testInfo) => {
  const { errors, outside } = await open(page);
  await page.getByTestId('v3-add-input').setInputFiles([
    fixture('gps-london.jpg'), fixture('gps-caracas.jpg'), { name: 'no-gps.jpg', mimeType: 'image/jpeg', buffer: await drawnNoGps(page) },
  ]);
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All 3 measured/, { timeout: 90_000 });
  await page.getByLabel('Stack bursts').uncheck(); // the two GPS pictures are the same drawing
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 60_000 });

  await page.getByTestId('v3-choose-more').click();
  const item = page.getByTestId('v3-choose-more-menu').locator('[data-group-by="place"]');
  await expect(item).toHaveText(/Place/);
  await item.click();
  await expect(page.locator('.v3-segmented [data-group-by="place"]')).toHaveAttribute('aria-pressed', 'true');
  const heads = page.locator('.v3-group-head');
  await expect(heads.filter({ hasText: /^Near .*England/ })).toHaveCount(1, { timeout: 30_000 });
  await expect(heads.filter({ hasText: /^Near .*Caracas|^Near .*Capital/ })).toHaveCount(1);
  await expect(heads.filter({ hasText: /^Place not known/ })).toHaveCount(1);
  await expect(heads.first()).not.toHaveText(/^At /);

  if (testInfo.project.name !== 'phone') {
    // This photo says where it was taken near, or why that is not known.
    await page.locator('[data-testid="v3-tile"][aria-label^="gps-london.jpg,"]').click();
    await expect(page.getByTestId('v3-place-line')).toHaveText(/^Place: Near .+, England$/);
    await page.locator('[data-testid="v3-tile"][aria-label^="no-gps.jpg,"]').click();
    await expect(page.getByTestId('v3-place-line')).toHaveText('Place: Not known: the file has no GPS position');
  }
  await page.locator('.v3-segmented [data-group-by="parts"]').click();
  expect(outside, 'no request leaves the device for a place name').toEqual([]);
  expect(errors).toEqual([]);
});

test('Share overlay {Place}: the GPS place is offered, the person\'s words win, and the place shows in Edit', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const { errors, outside } = await open(page);
  await page.getByTestId('v3-add-input').setInputFiles([fixture('gps-london.jpg')]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 1 pick\b/ }).click({ timeout: 120_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  if (!phone) await expect(page.getByTestId('v3-edit-place')).toHaveText(/^ · Near .+, England$/, { timeout: 30_000 });
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Share/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  await expect(page.locator('.v3-share-canvas-img').first()).toBeVisible({ timeout: 180_000 });

  const tabs = page.getByRole('tab', { name: 'Overlay' });
  if (!(await tabs.isVisible())) await page.getByRole('button', { name: /^Finishing/ }).first().click();
  await tabs.click();
  await page.getByTestId('v3-share-text-on').check();
  const input = page.getByTestId('v3-share-place-input');
  await expect(input).toHaveAttribute('placeholder', /^Near .+, England$/);
  await expect(page.getByTestId('v3-share-place')).toContainText('From its GPS position');
  // A row with {Place} shows the GPS place...
  await page.getByTestId('v3-share-add-row').click();
  const rows = page.locator('.v3-share-row');
  const last = rows.last().locator('input.v3-share-input').first();
  await last.fill('{Place}');
  await last.press('Enter');
  await expect(rows.last()).toContainText(/Near .+, England/);
  // ...and the person's own words win, for this photo.
  await input.fill('Westminster Bridge');
  await input.press('Enter');
  await expect(rows.last()).toContainText('Westminster Bridge');
  await expect(page.getByTestId('v3-share-place')).toContainText('Your words are used');
  await page.getByTestId('v3-share-place-reset').click();
  await expect(rows.last()).toContainText(/Near .+, England/);
  expect(outside, 'no request leaves the device for a place name').toEqual([]);
  expect(errors).toEqual([]);
});

test('Settings › Place names: putting the place in saved files is off until turned on', async ({ page }) => {
  const { errors } = await open(page);
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  } else {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
  const sw = page.getByTestId('v3-place-in-files');
  await sw.scrollIntoViewIfNeeded();
  await expect(sw).not.toBeChecked();
  await expect(page.getByTestId('v3-settings')).toContainText('The GPS position itself is never written.');
  await sw.check();
  await expect(sw).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('inflight.v3.placeInFiles.v1'))).toBe('on');
  expect(errors).toEqual([]);
});

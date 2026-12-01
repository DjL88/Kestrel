import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { makeTestDng } from '../scripts/processing/make-test-dng.mjs';

// The calm cloud suggestion in Jobs (owner, 1 Dec 2026: the browser is where cloud processing suits). A browser with a
// processing address set but cloud processing off, editing several RAW photos, is told in words about the estimates,
// with a way to Settings and "Not now"; nothing is switched on and the service is never contacted. A phone or tablet
// app keeps quiet for a few photos; with no address set nothing appears. Synthetic RAWs only (make-test-dng.mjs).

// A service on this computer: estimates need no measured connection. Nothing listens there, and nothing may ask.
const ADDRESS = 'http://127.0.0.1:9';
// 16 MP mosaics: big enough that editing five takes a while in a browser. Written to files (too big as buffers).
const raws = (info: TestInfo) => {
  const folder = info.outputPath('raws');
  mkdirSync(folder, { recursive: true });
  return Array.from({ length: 5 }, (_, i) => {
    const path = `${folder}/OFFER_${i + 1}.dng`;
    writeFileSync(path, makeTestDng({ width: 4896, height: 3264, seed: i + 1 }) as Buffer);
    return path;
  });
};

async function open(page: Page, address: string | null, info: TestInfo) {
  const contacted: string[] = [];
  page.on('request', (request) => { if (request.url().startsWith(ADDRESS)) contacted.push(request.url()); });
  await page.addInitScript((value) => {
    if (value) localStorage.setItem('inflight.processing.v1', JSON.stringify({ cloudEnabled: false, endpoint: value }));
  }, address);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles(raws(info));
  await expect(page.getByTestId('v3-tile')).toHaveCount(5, { timeout: 120_000 });
  // Pick them all (Select all, then Add to picks): a few RAWs being edited together.
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Control+a');
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: /pick/i }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Edit 5 picks\b/ }).first().click({ timeout: 180_000 });
  return contacted;
}

test('a browser editing several RAWs is offered cloud processing calmly; Not now hides it; Settings explains the app', async ({ page }, info) => {
  test.setTimeout(300_000);
  const contacted = await open(page, ADDRESS, info);
  const offer = page.getByTestId('v3-cloud-offer');
  await expect(offer).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-cloud-offer-text')).toHaveText(/^About \d+ min here, about \d+ min with cloud processing \(estimates\)\. A browser develops one photo at a time\.$/);
  await expect(offer).toContainText('Nothing is sent unless you switch it on and confirm the photos.');

  // The way to Settings: the web note says the installed app is faster, with a link to it; cloud is still off.
  await page.getByTestId('v3-cloud-offer-settings').click();
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await expect(page.getByTestId('v3-cloud-web-note')).toContainText('The installed InFlight app develops and saves on this computer using every core');
  await expect(page.getByTestId('v3-cloud-get-app')).toHaveAttribute('href', 'https://inflight.studio/install');
  await expect(page.getByTestId('v3-cloud-switch')).not.toBeChecked();
  await page.keyboard.press('Escape');

  await page.getByTestId('v3-cloud-offer-not-now').click();
  await expect(offer).toBeHidden();
  expect(contacted, 'with cloud processing off, the service is never contacted').toEqual([]);
});

test('no processing address: no suggestion at all', async ({ page }, info) => {
  test.setTimeout(300_000);
  await open(page, null, info);
  await expect(page.getByTestId('v3-running-job').or(page.getByTestId('v3-job')).or(page.getByTestId('v3-jobs-line')).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-cloud-offer')).toHaveCount(0);
});

test.describe('a phone or tablet', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  test('keeps quiet for a few RAW photos (only a big batch is worth the battery)', async ({ page }, info) => {
    test.setTimeout(300_000);
    const contacted = await open(page, ADDRESS, info);
    await expect(page.getByTestId('v3-jobs-line').or(page.getByTestId('v3-job')).first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId('v3-cloud-offer')).toHaveCount(0);
    // Settings on a phone says nothing about a desktop app being faster.
    expect(contacted).toEqual([]);
  });
});

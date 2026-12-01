import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * Settings › Auto Correct (owner, 1 Dec 2026): camera and lens names tidied for display ("NIKON Z 8" → "Nikon Z8").
 * The tab lists only names from the person's own photos (never the whole shared list), with Cameras / Lenses, "Only my
 * changes", search, + Add, Edit and ↺. Changes stay on this device and survive a reload; the shared list is only ever
 * downloaded (this test build has no list address, so "Check for updates" says so and makes no request). The fixture
 * is a synthetic JPEG whose EXIF says NIKON CORPORATION / NIKON Z 8 / NIKKOR Z 400mm f/4.5 VR S.
 */

/** Settings: on a phone it is in the top bar's ⋯ menu, on a computer in the rail. */
async function openSettings(page: Page) {
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  } else {
    await page.getByTestId('v3-settings-button').click();
  }
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  const section = page.getByTestId('v3-auto-correct');
  await section.scrollIntoViewIfNeeded();
  return section;
}

async function closeSettings(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-settings')).toBeHidden();
}

// An earlier download of the shared list, kept on this device: one name in the person's photos, one not.
const KEPT_LIST = {
  fetchedAtMs: 0,
  list: { schema: 1, version: 2, updatedAt: Date.UTC(2026, 11, 1, 9), names: [
    { kind: 'camera', file: 'MYCAM-X1', shown: 'MyCam X1' },
    { kind: 'camera', file: 'Canon EOS R1', shown: 'Canon EOS R1' },
  ] },
};

test('Auto Correct: only my names, edit and put back, add, search, lenses; kept on this device; nothing sent', async ({ page }, testInfo) => {
  const outside: string[] = [];
  page.on('request', (request) => { if (/firestore|nameLists/i.test(request.url())) outside.push(request.url()); });
  await page.addInitScript((kept) => {
    try {
      if (!sessionStorage.getItem('ac-seeded')) {
        sessionStorage.setItem('ac-seeded', '1');
        localStorage.setItem('inflight.nameList.shared.v1', JSON.stringify({ ...kept, fetchedAtMs: Date.now() }));
        localStorage.setItem('inflight.nameList.seen.v1', JSON.stringify([{ kind: 'camera', file: 'MYCAM-X1' }, { kind: 'camera', file: 'SONY ILCE-1M2' }]));
      }
    } catch { /* fails soft */ }
  }, KEPT_LIST);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'DSC_0001.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/fixtures/exif-photo.jpg') }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });

  // The camera in the photo's own metadata is remembered on this device (after a short pause).
  await expect.poll(() => page.evaluate(() => localStorage.getItem('inflight.nameList.seen.v1') ?? ''), { timeout: 15_000 }).toContain('NIKON Z 8');

  const section = await openSettings(page);
  await expect(section.getByTestId('v3-ac-list')).toHaveText('Shared list updated 1 Dec 2026 · 2 names');
  const rows = section.getByTestId('v3-ac-row');
  // Names from this person's photos only: the shared list's Canon EOS R1 is not in them, so it is not listed.
  await expect(rows).toHaveCount(3);
  await expect(section).toContainText('Nikon Z8');
  await expect(section).toContainText('Sony α1 II');
  await expect(section).toContainText('MyCam X1');
  await expect(section).not.toContainText('Canon EOS R1');

  // Edit a name: kept as the person's own, marked in words (never colour alone), counted in "Only my changes".
  const nikon = rows.filter({ hasText: 'NIKON Z 8' });
  await nikon.getByRole('button', { name: 'Edit NIKON Z 8' }).click();
  await nikon.getByRole('textbox').fill('My Z8');
  await nikon.getByRole('button', { name: 'Save' }).click();
  await expect(nikon).toContainText('My Z8');
  await expect(nikon).toContainText('Your change');
  await expect(nikon).toHaveAttribute('data-mine', 'yes');
  await expect(section.getByText('Only my changes (1)')).toBeVisible();
  await section.getByTestId('v3-ac-only-mine').check();
  await expect(rows).toHaveCount(1);
  await section.getByTestId('v3-ac-only-mine').uncheck();

  // Search matches either side.
  await section.getByRole('searchbox', { name: 'Search names' }).fill('sony');
  await expect(rows).toHaveCount(1);
  await section.getByRole('searchbox', { name: 'Search names' }).fill('');

  // Lenses: the photo's lens, tidied.
  await section.getByRole('button', { name: /Lenses/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Nikkor Z 400mm f/4.5 VR S');
  await section.getByRole('button', { name: /Cameras/ }).click();

  // + Add a name of the person's own.
  await section.getByTestId('v3-ac-add').click();
  const form = section.getByRole('form', { name: 'Add a name to correct' });
  await form.getByLabel('In the file').fill('ODDCAM 7');
  await form.getByLabel('Shown as').fill('Odd Cam 7');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(rows.filter({ hasText: 'ODDCAM 7' })).toContainText('Odd Cam 7');
  await expect(section.getByText('Only my changes (2)')).toBeVisible();

  // Check for updates: this build has no list address, so it says so and asks nothing of any server.
  await section.getByTestId('v3-ac-check').click();
  await expect(section.getByTestId('v3-ac-result')).toHaveText('This copy of InFlight has no shared list. The built-in names are used.');

  // The person's changes stay after a reload (kept on this device).
  await closeSettings(page);
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const again = await openSettings(page);
  const nikonAgain = again.getByTestId('v3-ac-row').filter({ hasText: 'NIKON Z 8' });
  await expect(nikonAgain).toContainText('My Z8');

  // ↺ puts the tidy name back.
  await nikonAgain.getByRole('button', { name: 'Put back the shared name for NIKON Z 8' }).click();
  await expect(nikonAgain).toContainText('Nikon Z8');
  await expect(nikonAgain).toHaveAttribute('data-mine', 'no');
  await expect(again.getByText('Only my changes (1)')).toBeVisible();

  expect(outside, 'no request for the name list in a build without its address').toEqual([]);
  testInfo.annotations.push({ type: 'project', description: testInfo.project.name });
});

test('Auto Correct names show on the photo\'s info line, and the switch shows the camera\'s own words', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the info line is in "This photo" beside the grid on a computer');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'DSC_0001.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/fixtures/exif-photo.jpg') }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.getByTestId('v3-tile').first().click();
  const info = page.getByTestId('v3-this-photo').locator('.v3-exif');
  await expect(info).toContainText('Nikon Z8', { timeout: 30_000 });
  await expect(info).not.toContainText('NIKON');

  // Switched off: exactly as the camera wrote it.
  const section = await openSettings(page);
  const cards = section.getByTestId('v3-ac-cards');
  await expect(cards).toBeChecked();
  await cards.uncheck();
  await closeSettings(page);
  await expect(info).toContainText('NIKON Z 8');

  // On again, with the person's own name for it.
  const back = await openSettings(page);
  await back.getByTestId('v3-ac-cards').check();
  await expect.poll(() => back.getByTestId('v3-ac-row').count(), { timeout: 15_000 }).toBeGreaterThan(0);
  const row = back.getByTestId('v3-ac-row').filter({ hasText: 'NIKON Z 8' });
  await row.getByRole('button', { name: 'Edit NIKON Z 8' }).click();
  await row.getByRole('textbox').fill('Dave’s Z8');
  await row.getByRole('button', { name: 'Save' }).click();
  await closeSettings(page);
  await expect(info).toContainText('Dave’s Z8');
});

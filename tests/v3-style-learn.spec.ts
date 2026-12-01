import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';
import { cropResize, noisy, rendered, syntheticScene } from '../src/core/styleCalibration.fixtures';
import { pairSamples } from '../src/core/styleAlign';
import { STYLE_SAMPLES_SCHEMA } from '../src/core/styleCalibration';

// Settings › "Learn my style from my library" (src/v3/ui/StyleLearnSection.tsx). Synthetic data only: a drawn scene
// rendered with a known recipe through Kestrel's own maths and sampled as the desktop tool would, and stand-in files
// for the folder pairing. Nothing comes from a camera or a person, and nothing runs before Start.

async function openSettings(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  if (await page.getByTestId('v3-more-menu').count()) await page.getByTestId('v3-more-menu').click(); // phone: the ⋯ menu
  await page.getByTestId('v3-settings-button').first().click();
  await openV3SettingsTab(page, 'account');
  await expect(page.getByTestId('v3-style-learn')).toBeVisible();
  return errors;
}

/** A desktop-tool scan: 8 pairs from a "Nikon Z 8" whose person brightens by 0.8 and warms by 0.15, plus one B&W. */
function scanFile(): Buffer {
  // Under-exposed, so InFlight's Auto suggests a lift the person's edits can be compared with.
  const scene = rendered(syntheticScene(360, 240, 11), { exposure: -2, warmth: 0, colour: 0 });
  const meta = (i: number) => ({ id: `${i}abcdef0`.slice(0, 8), camera: { make: 'NIKON CORPORATION', model: 'NIKON Z 8' }, iso: 800, editor: 'lightroom', pairedBy: 'same-folder' as const });
  const pairs = Array.from({ length: 8 }, (_, i) => pairSamples(scene, noisy(cropResize(rendered(scene, { exposure: 0.8, warmth: 0.15, colour: 0 }), { x: 0, y: 0, w: 1, h: 1 }, 360), 1.5, i + 1), meta(i)));
  pairs.push(pairSamples(scene, rendered(scene, { exposure: 0, warmth: 0, colour: -2 }), meta(9)));
  return Buffer.from(JSON.stringify({ schema: STYLE_SAMPLES_SCHEMA, pairs }));
}

test('a desktop-tool scan is counted first, learnt as a Jobs item, summarised, applied and removed', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await openSettings(page);
  const section = page.getByTestId('v3-style-learn');
  await page.getByTestId('v3-style-scan').setInputFiles({ name: 'style-samples.json', mimeType: 'application/json', buffer: scanFile() });
  await expect(page.getByTestId('v3-style-found')).toContainText('Found 9 RAW files with a finished JPEG');
  await expect(page.getByTestId('v3-style-found')).toContainText('Nothing has run yet.');
  await page.getByTestId('v3-style-start').click();
  const summary = page.getByTestId('v3-style-summary');
  await expect(summary).toBeVisible({ timeout: 90_000 });
  await expect(summary).toContainText('Learned from 8 of 9 photos, from 1 cameras.');
  await expect(summary).toContainText('Nikon Z 8: 8 photos');
  await expect(summary.getByRole('listitem').filter({ hasText: /^Exposure: you usually go \+0\.[789]/ })).toHaveCount(1);
  await expect(summary).toContainText('Black and white: 1');
  await page.getByTestId('v3-style-apply').click();
  await expect(section.getByTestId('v3-style-applied')).toContainText('Your starting style uses 8 photos from your library.');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('kestrel.edit-style.v1') ?? '{"samples":[]}').samples as { prior?: boolean }[]);
  expect(stored.length).toBeGreaterThan(0);
  expect(stored.every((sample) => sample.prior === true)).toBe(true);
  await page.getByTestId('v3-style-remove').click();
  await expect(section).toContainText('Starting style removed.');
  const after = await page.evaluate(() => JSON.parse(localStorage.getItem('kestrel.edit-style.v1') ?? '{"samples":[]}').samples.length);
  expect(after).toBe(0);
  expect(errors).toEqual([]);
});

/** A folder of stand-in files (not real photos: only their names are paired before anything runs). */
function folder(dir: string, names: string[]): string {
  mkdirSync(dir, { recursive: true });
  for (const name of names) writeFileSync(join(dir, name), `stand-in ${name}`);
  return dir;
}

test('choosing folders shows the pairs found before anything runs, and says plainly when there are none', async ({ page }, testInfo) => {
  // Phones have no folder picker (and Playwright's phone emulation delivers no directory upload): folders are a desktop
  // and desktop-browser route; on a phone the desktop tool's scan file is the way in (the test above runs on phone).
  test.skip(testInfo.project.name === 'phone', 'no folder picker on phones');
  const errors = await openSettings(page);
  await page.getByTestId('v3-style-folders').setInputFiles(folder(testInfo.outputPath('trip'), ['DSC_0001.NEF', 'DSC_0001.jpg', 'DSC_0002.NEF']));
  await expect(page.getByTestId('v3-style-found')).toContainText('Found 1 RAW files with a finished JPEG');
  await expect(page.getByTestId('v3-style-found')).toContainText('1 RAW files have no JPEG');
  await expect(page.getByTestId('v3-style-start')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).last().click();
  await page.getByTestId('v3-style-folders').setInputFiles(folder(testInfo.outputPath('none'), ['only.jpg', 'lonely.NEF']));
  await expect(page.getByTestId('v3-style-found')).toContainText('No RAW file here has a finished JPEG');
  await expect(page.getByTestId('v3-style-start')).toHaveCount(0);
  expect(errors).toEqual([]);
});

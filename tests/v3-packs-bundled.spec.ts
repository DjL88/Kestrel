/**
 * Bundled first (owner, 1 Dec 2026): a V3 pack the app carries in its own files is ready with no download, no consent
 * line and nothing to remove, and Settings says so; a pack it does not carry is said plainly to be a separate download
 * (or, with no address in this build, the built-in method does the job). Run with playwright.v3-bundled.config.ts.
 */
import { expect, test } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const CARRIED = [
  { role: 'subjectLabels', file: 'siglip2-base-p16-224-vision-int8.onnx', bytes: 94553333 },
  { role: 'subjectBoxes', file: 'rfdetr-nano-fp16.onnx', bytes: 54560489 },
  { role: 'subjectOutline', file: 'sam21-hiera-tiny-encoder-int8.onnx_data', bytes: 52573088 },
];

test('built-in packs need no download; a pack this copy does not carry is not shown as built in', async ({ page }) => {
  const modelRequests: string[] = [];
  page.on('request', (request) => { if (/\.onnx(_data)?$|bioclip2-.*\.json$/.test(new URL(request.url()).pathname)) modelRequests.push(request.url()); });
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 60_000 });
  await openV3SettingsTab(page, 'own'); // Settings › Bring your own › Models
  await expect(page.getByTestId('v3-packs')).toBeVisible();

  for (const { role } of CARRIED) {
    const row = page.getByTestId(`v3-pack-${role}`);
    await expect(row.getByTestId(`v3-pack-builtin-${role}`)).toHaveText('Built into InFlight. Runs on this device, with no download.', { timeout: 30_000 });
    await expect(row.getByTestId(`v3-pack-download-${role}`)).toHaveCount(0);
    await expect(row.getByRole('button', { name: /Remove/ })).toHaveCount(0);
    await expect(row.getByTestId(`v3-pack-use-${role}`)).toBeChecked();
  }
  // BioCLIP 2 is not carried here and this build has no download address: the built-in method, never "built in".
  const species = page.getByTestId('v3-pack-speciesBestPicks');
  await expect(species).toContainText('Using the built-in method instead.');
  await expect(species.getByTestId('v3-pack-builtin-speciesBestPicks')).toHaveCount(0);
  // Turning a built-in pack off is the person's choice; nothing is removed, and it comes back on.
  await page.getByTestId('v3-pack-use-subjectLabels').uncheck();
  await expect(page.getByTestId('v3-pack-subjectLabels')).toContainText('Using the built-in method instead.');
  await page.getByTestId('v3-pack-use-subjectLabels').check();
  await expect(page.getByTestId('v3-pack-builtin-subjectLabels')).toBeVisible();
  expect(modelRequests, 'opening Settings fetches no model').toEqual([]);

  // The carried files are served from the app's own /models/ folder at their pinned size (when fetched for this run).
  for (const { file, bytes } of CARRIED) {
    if (!existsSync(join('public', 'models', file))) continue;
    const length = await page.evaluate(async (path) => { const r = await fetch(path); return r.ok ? (await r.arrayBuffer()).byteLength : -1; }, `/models/${file}`);
    expect(length, file).toBe(bytes);
  }
});

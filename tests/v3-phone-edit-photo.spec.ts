import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Phone Edit: the photo comes first (owner's wireframe "Phone · Edit (resting)"), and Jobs stays one tap away. Jobs is
// the line along the bottom on every phone place (owner, 30 Nov: no Jobs tab; #2077), so it stays in Edit too: #2156
// had hidden it there while the tab bar still had a Jobs tab, and once #2077 removed that tab Jobs could not be reached
// from phone Edit. A message lies above the sheet and never blocks a tap on its tabs. Drawn photos.

test('Phone Edit: the photo is the biggest thing, and the Jobs line is there and opens Jobs', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the phone layout');
  await openEdit(page, 2, { rest: true });
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-layout', 'phone');
  const save = page.getByTestId('v3-photo-save-state');
  await expect(save).toHaveAttribute('data-state', 'saved');
  await expect(save).toBeVisible();
  const share = await page.evaluate(() => {
    const f = document.querySelector('.v3-edit-place .v3-frame')!.getBoundingClientRect();
    return (f.width * f.height) / (innerWidth * innerHeight);
  });
  test.info().annotations.push({ type: 'phone edit', description: `photo ${(share * 100).toFixed(1)}% of the screen` });
  // Owner, 1 Dec: about 68% once Undo, Redo and Share moved up into the top bar (55% before, with a thumb row).
  expect(share).toBeGreaterThanOrEqual(0.66);
  await page.getByTestId('v3-edit-sheet').getByRole('tab', { name: /^Auto/ }).click({ timeout: 5_000 });
  await expect(page.getByTestId('v3-edit-sheet')).toHaveAttribute('data-sheet', 'half');
  const line = page.getByTestId('v3-jobs-line');
  await expect(line).toBeVisible();
  const jobsBox = (await line.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  expect(jobsBox.width).toBeGreaterThanOrEqual(44);
  expect(jobsBox.height).toBeGreaterThanOrEqual(44);
  expect(saveBox.y).toBeGreaterThanOrEqual(jobsBox.y);
  expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(jobsBox.y + jobsBox.height);
  expect(saveBox.x).toBeGreaterThanOrEqual(jobsBox.x + jobsBox.width);
  await line.click();
  await expect(page.getByTestId('v3-jobs-list')).toBeVisible();
});

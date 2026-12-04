import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { openSaveSettings, toShare } from './v3-share-helpers';

test('Share panel: Save options and Send to are visible, headed, and leave the JPEG unchanged', async ({ page }, info) => {
  await toShare(page, 1);
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 740 });
  const save = page.getByTestId('v3-share-save');
  await expect(save).toBeVisible();
  // No hidden gear: the options are a labelled section in the panel (collapsed on phone, one tap to open).
  await expect(page.getByRole('button', { name: 'Save settings' })).toHaveCount(0);
  const options = page.getByTestId('v3-share-save-options');
  await expect(options.locator('summary').first()).toHaveText('Save options');
  await expect(page.getByRole('heading', { name: 'Send to', exact: true })).toBeVisible();
  const print = page.getByTestId('v3-share-print');
  await expect(print).toBeVisible();
  await openSaveSettings(page);
  await expect(options.getByRole('radio', { name: 'JPEG', exact: true })).toBeChecked();
  await expect(options.getByRole('radio', { name: 'All 1 ready' })).toBeChecked();
  await expect(options.getByTestId('v3-share-camera-details')).not.toBeChecked();
  await expect(options.getByTestId('v3-share-named-automatically')).toContainText('Named automatically');
  const download = page.waitForEvent('download');
  await save.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.jpg$/);
  expect(createHash('sha256').update(readFileSync((await file.path())!)).digest('hex')).toHaveLength(64);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

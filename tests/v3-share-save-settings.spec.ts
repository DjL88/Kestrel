import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { toShare } from './v3-share-helpers';

test('Formats Save settings are separate from finishing and leave the JPEG unchanged', async ({ page }, info) => {
  await toShare(page, 1);
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 740 });
  const slot = page.getByTestId('v3-primary-slot');
  const settings = slot.getByRole('button', { name: 'Save settings' });
  const save = slot.getByTestId('v3-share-save');
  const dialog = page.getByRole('dialog', { name: 'Save settings' });
  await expect(settings).toBeVisible();
  await expect(save).toBeVisible();
  await expect(page.getByRole('radio', { name: 'JPEG', exact: true })).toHaveCount(0);
  const hash = async () => {
    const download = page.waitForEvent('download');
    await save.click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.jpg$/);
    const path = await file.path();
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  };
  const baseline = await hash();
  await settings.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'JPEG', exact: true })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'All 1 ready' })).toBeChecked();
  await expect(dialog.getByTestId('v3-share-camera-details')).not.toBeChecked();
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(settings).toBeFocused();
  await expect(save).toBeEnabled();
  expect(await hash()).toBe(baseline);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

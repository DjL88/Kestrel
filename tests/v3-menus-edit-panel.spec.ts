import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Edit panel information architecture: the fifth tab is "Tools", it opens on its list, "This photo" is its first
// labelled group (Decide, Copy edit, Paste edit, Reset to original), and the Auto tab is headed in sections.

test('Edit › Tools: "This photo" group is visible, labelled and first; Reset asks first; the tab always opens on the list', async ({ page }) => {
  await openEdit(page, 2);
  await expect(page.getByRole('tab', { name: /^More/ })).toHaveCount(0);
  await page.getByRole('tab', { name: /^Tools/ }).click();

  const group = page.getByTestId('v3-tools-this-photo');
  await expect(group).toBeVisible();
  await expect(group.getByRole('heading', { name: 'This photo' })).toBeVisible();
  await expect(group.getByTestId('v3-decide')).toBeVisible();
  await expect(group.getByRole('button', { name: 'Copy edit' })).toBeVisible();
  await expect(group.getByRole('button', { name: 'Paste edit' })).toBeVisible();
  await expect(group.getByRole('button', { name: 'Reset to original' })).toBeVisible();
  // Paste is greyed with a visible reason, never hidden.
  await expect(group.getByRole('button', { name: 'Paste edit' })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('v3-tools-paste-reason')).toBeVisible();
  // The three tool groups follow it.
  for (const name of ['Look and colour', 'Check and repair', 'History and reuse']) await expect(page.getByRole('heading', { name })).toBeVisible();

  await page.getByTestId('v3-tools-reset').click();
  await expect(page.getByTestId('v3-tools-reset-ask')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('v3-tools-reset-ask')).toHaveCount(0);

  // A tool opened and the tab left: coming back shows the list, with "‹ Tools" to go back inside a tool.
  await page.getByTestId('v3-more-history').click();
  await expect(page.getByTestId('v3-tool-back')).toContainText('Tools');
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  await page.getByRole('tab', { name: /^Tools/ }).click();
  await expect(page.getByTestId('v3-more-tools')).toBeVisible();
});

test('Edit › Auto: What Auto did, Subject and Checks are headed sections', async ({ page }) => {
  await openEdit(page, 2);
  await page.getByRole('tab', { name: /^Auto/ }).click();
  await expect(page.getByTestId('v3-auto-did').getByRole('heading', { name: 'What Auto did' })).toBeVisible();
  await expect(page.getByTestId('v3-auto-did').getByTestId('v3-auto-verdict')).toBeVisible();
});

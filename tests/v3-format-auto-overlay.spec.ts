import { expect, test, type Page } from '@playwright/test';
import { closeSaveSettings, openSaveSettings, toShare } from './v3-share-helpers';

const card = (page: Page, id: string) => page.locator(`[data-testid="v3-share-shape"][data-shape="${id}"]`);
const shown = (page: Page, id: string) => card(page, id).getByRole('radio', { name: 'With overlay', exact: true });
const finish = (page: Page) => page.getByTestId('v3-share-apply');
async function openFinishing(page: Page) {
  if (!(await finish(page).isVisible())) await page.getByRole('button', { name: /^Finishing/ }).first().click();
  await expect(finish(page)).toBeVisible();
}

test('a newly placed watermark becomes visible and is saved as shown without switching versions', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 667 });
  await toShare(page, 1);
  await openFinishing(page);
  await page.getByRole('tab', { name: 'Watermark', exact: true }).click();
  await expect(shown(page, 'frame')).not.toBeChecked();
  await page.getByTestId('v3-share-mark-kite').click();
  await expect(shown(page, 'frame')).toBeChecked();

  // Picking the watermark on the actual rendered card requires a drawable watermark, not just a selected radio.
  const photo = card(page, 'frame').getByTestId('v3-share-photo');
  await photo.focus();
  await page.keyboard.press('w');
  await expect(card(page, 'frame').getByTestId('v3-share-picked')).toBeVisible();
  await page.keyboard.press('Escape');

  if (info.project.name === 'desktop') {
    await openSaveSettings(page);
    await page.getByTestId('v3-share-save-advanced').locator('summary').click();
    await page.getByTestId('v3-share-overlay-copy').uncheck();
    await closeSaveSettings(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('v3-share-save').click()]);
    expect(download.suggestedFilename()).toMatch(/overlay/i);
    await expect(page.getByTestId('v3-share-progress').first()).toContainText(/Saved 1 file/);
  }
});

test('selected targets show newly applied text together, with one Undo and unchanged export ticks', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Simultaneous three-frame preview on the existing desktop board');
  await toShare(page, 1);
  for (const id of ['ig45', 'ig11']) {
    await page.getByTestId('v3-share-add').first().click();
    await page.getByTestId('v3-share-add-sheet').getByTestId(`v3-share-preset-${id}`).click();
  }
  for (const id of ['ig45', 'ig11']) await card(page, id).getByTestId('v3-share-edit-target').click();
  const unticked = card(page, 'ig45').getByRole('checkbox');
  await unticked.uncheck();
  await expect(finish(page).getByRole('radio', { name: 'Selected formats (2)' })).toBeChecked();
  await page.getByTestId('v3-share-text-on').check();
  await expect(shown(page, 'ig45')).toBeChecked();
  await expect(shown(page, 'ig11')).toBeChecked();
  await expect(shown(page, 'frame')).not.toBeChecked();
  const row = page.getByRole('textbox', { name: 'Row 1', exact: true });
  await row.fill('On the coast');
  await row.press('Enter');
  for (const id of ['ig45', 'ig11']) {
    await card(page, id).getByTestId('v3-share-photo').focus();
    await page.keyboard.press('t');
    await expect(card(page, id).getByTestId('v3-share-picked')).toBeVisible();
    await page.keyboard.press('Escape');
  }
  // Undo the typed words and then the activation. Both frames return together; the separate Save tick stays off.
  const undo = page.getByRole('button', { name: 'Undo', exact: true }).first();
  await undo.click();
  await expect(shown(page, 'ig45')).toBeChecked();
  await undo.click();
  await expect(shown(page, 'ig45')).not.toBeChecked();
  await expect(shown(page, 'ig11')).not.toBeChecked();
  await expect(unticked).not.toBeChecked();
});

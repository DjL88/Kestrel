import { expect, test, type Locator, type Page } from '@playwright/test';
import { toShare } from './v3-share-helpers';

const card = (page: Page, id: string) => page.locator(`[data-testid="v3-share-shape"][data-shape="${id}"]`);
const target = (page: Page, id: string) => card(page, id).getByTestId('v3-share-edit-target');
const saveTick = (page: Page, id: string) => card(page, id).getByRole('checkbox');
const scopeCount = (page: Page, n: number) => page.getByTestId('v3-share-apply').getByRole('radio', { name: `Selected formats (${n})` });
const photoInside = (c: Locator) => c.getByText(/photo [\d,]+ × [\d,]+ inside/);
const ink = (c: Locator) => c.locator('canvas').evaluate((canvas: HTMLCanvasElement) => Array.from(canvas.getContext('2d')!.getImageData(
  Math.round(canvas.width * 0.06), Math.round(canvas.height / 2), 1, 1,
).data));

async function addFormats(page: Page, all = false) {
  for (const id of ['ig45', 'ig11']) {
    const sheet = page.getByTestId('v3-share-add-sheet');
    await page.getByTestId('v3-share-add').click();
    if (all) await sheet.getByRole('radio', { name: 'All photos' }).click();
    await sheet.getByTestId(`v3-share-preset-${id}`).click();
    await expect(sheet).toBeHidden();
  }
}

test('Formats finishing selection does not change Save ticks and frames the same preview before and after release', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Checks three previews together; touch selection has a separate test.');
  await toShare(page, 2);
  await addFormats(page, true);
  await target(page, 'ig45').click();
  await target(page, 'ig11').press('Space');
  await saveTick(page, 'ig45').uncheck();
  await expect(target(page, 'ig45')).toHaveAttribute('aria-pressed', 'true');
  await expect(scopeCount(page, 2)).toBeChecked();

  await page.getByRole('tab', { name: 'Border' }).click();
  await page.getByTestId('v3-share-border-kind').getByRole('radio', { name: 'Black' }).click();
  await expect(photoInside(card(page, 'ig45'))).toBeVisible();
  await expect(photoInside(card(page, 'ig11'))).toBeVisible();
  await expect(photoInside(card(page, 'frame'))).toHaveCount(0);

  const black = [0, 0, 0, 255];
  await expect.poll(() => ink(card(page, 'ig45'))).not.toEqual(black);
  const width = page.getByRole('slider', { name: 'Width', exact: true });
  await width.focus();
  await page.keyboard.down('End');
  await expect.poll(() => ink(card(page, 'ig45'))).toEqual(black);
  await expect.poll(() => ink(card(page, 'ig11'))).toEqual(black);
  await expect.poll(() => ink(card(page, 'frame'))).not.toEqual(black);
  await page.keyboard.up('End');
  await expect(width).toHaveValue('15');
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect(width).toHaveValue('4');
  await expect.poll(() => ink(card(page, 'ig45'))).not.toEqual(black);
  await expect.poll(() => ink(card(page, 'ig11'))).not.toEqual(black);
  await expect(saveTick(page, 'ig45')).not.toBeChecked();
  await expect(saveTick(page, 'ig11')).toBeChecked();
  await expect(saveTick(page, 'frame')).toBeChecked();

  await page.getByRole('button', { name: 'Next photo' }).click();
  await expect(scopeCount(page, 1)).toBeChecked();
  await expect(target(page, 'ig45')).toHaveAttribute('aria-pressed', 'false');
  await expect(target(page, 'ig11')).toHaveAttribute('aria-pressed', 'false');
  await expect(photoInside(card(page, 'ig45'))).toHaveCount(0);
  await page.getByRole('button', { name: 'Previous photo' }).click();
  await expect(scopeCount(page, 2)).toBeChecked();
  await expect(target(page, 'ig45')).toHaveAttribute('aria-pressed', 'true');

  // Copy one source and paste to the same two targets without changing which one saves.
  await target(page, 'ig45').click();
  await target(page, 'ig11').click();
  await card(page, 'frame').getByTestId('v3-share-photo').focus();
  await page.getByRole('tab', { name: 'Overlay' }).click();
  await page.getByTestId('v3-share-type-on-photo').click();
  const words = card(page, 'frame').getByTestId('v3-share-overtype');
  await words.fill('On the hill');
  await words.press('Enter');
  await page.getByTestId('v3-share-copy').click();
  await target(page, 'ig45').click();
  await target(page, 'ig11').click();
  await expect(page.getByTestId('v3-share-text-on')).not.toBeChecked();
  await page.getByTestId('v3-share-paste').click();
  for (const id of ['ig11', 'ig45']) {
    await card(page, id).getByTestId('v3-share-photo').focus();
    await expect(page.getByTestId('v3-share-text-on')).toBeChecked();
    await expect.poll(() => page.getByRole('textbox', { name: /^Row \d+$/ }).evaluateAll((rows) => rows.map((row) => (row as HTMLInputElement).value))).toContain('On the hill');
  }
  await expect(saveTick(page, 'ig45')).not.toBeChecked();
});

test('Formats editing targets are reachable by touch and stay separate from Save', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Checks the one-card phone layout.');
  await toShare(page, 1);
  await addFormats(page);
  await page.getByRole('tab', { name: /Instagram Portrait/ }).tap();
  await target(page, 'ig45').tap();
  await saveTick(page, 'ig45').uncheck();
  await page.getByRole('tab', { name: /Instagram Square/ }).tap();
  await target(page, 'ig11').tap();
  await expect(scopeCount(page, 2)).toBeChecked();
  await page.getByRole('tab', { name: /Instagram Portrait/ }).tap();
  await expect(target(page, 'ig45')).toHaveAttribute('aria-pressed', 'true');
  await expect(saveTick(page, 'ig45')).not.toBeChecked();
  await target(page, 'ig45').tap();
  await expect(scopeCount(page, 1)).toBeChecked();
  await expect(target(page, 'ig45')).toHaveAttribute('aria-pressed', 'false');
});

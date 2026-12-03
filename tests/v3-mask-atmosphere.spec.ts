import { expect, test, type Page } from '@playwright/test';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';
import { readFileSync } from 'node:fs';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

const points = [[0.48, 0.48], [0.86, 0.37], [0.94, 0.9]];
const measureOnce = (page: Page, exported?: string, sample = points) => page.evaluate(async ({ points, exported }) => {
  const image = exported ? new Image() : document.querySelector<HTMLImageElement>('[data-testid=v3-edit-image]')!;
  if (exported) image.src = 'data:image/jpeg;base64,' + exported;
  await image.decode();
  const target = document.createElement('canvas');
  target.width = image.naturalWidth;
  target.height = image.naturalHeight;
  const draw = target.getContext('2d')!;
  draw.drawImage(image, 0, 0);
  return points.map(([x, y]) => {
    const [r, g, b] = draw.getImageData(Math.floor(x * target.width), Math.floor(y * target.height), 1, 1).data;
    return Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  });
}, { points: sample, exported });
async function measure(page: Page, exported?: string, sample = points) {
  // Exact replacement revokes the previous blob URL. Retry on that transient image swap.
  for (let attempt = 0; ; attempt++) {
    try { return await measureOnce(page, exported, sample); }
    catch (error) {
      if (exported || attempt === 11 || !String(error).includes('cannot be decoded')) throw error;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  }
}


test('Soft light and Haze are editable masks with visible pixels, history and JPEG parity', async ({ page }, info) => {
  await openEdit(page, 1);
  const original = await measure(page);
  await page.getByRole('tab', { name: /^Masks/ }).click();

  await openMaskAdd(page);
  await page.getByTestId('v3-mask-atmosphere-light').click();
  await expect(page.getByTestId('v3-mask-row')).toContainText('Soft light');
  const amount = page.getByTestId('v3-mask-atmosphere-amount').getByRole('slider');
  await expect(amount).toHaveValue('38');
  await expect.poll(async () => (await measure(page))[0]).toBeGreaterThan(original[0] + 3);
  expect((await measure(page))[2]).toEqual(original[2]);
  await page.waitForTimeout(850);
  await amount.press('Home');
  await expect(amount).toHaveValue('0');
  await expect.poll(async () => (await measure(page))[0]).toEqual(original[0]);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('Control+z');
  await expect(amount).toHaveValue('38');
  await expect.poll(async () => (await measure(page))[0]).toBeGreaterThan(original[0] + 3);

  await openMaskAdd(page);
  await page.getByTestId('v3-mask-atmosphere-haze').click();
  await expect(page.getByTestId('v3-mask-row').last()).toContainText('Haze');
  await expect(amount).toHaveValue('38');
  await expect.poll(async () => Math.abs((await measure(page))[1] - original[1])).toBeGreaterThan(3);
  const hazy = await measure(page);
  expect(hazy[2]).toEqual(original[2]);

  // Browser full-size JPEG at the public entry point, not just the mask form. Mobile UI is covered above.
  if (info.project.name === 'desktop') {
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
    await openSaveSettings(page);
    await page.getByRole('radio', { name: 'This photo' }).click();
    await page.getByRole('radio', { name: 'JPEG', exact: true }).click();
    await closeSaveSettings(page);
    const download = page.waitForEvent('download');
    await page.getByTestId('v3-share-save').click();
    const path = await (await download).path();
    const jpg = await measure(page, readFileSync(path).toString('base64'));
    for (const [index, value] of jpg.entries()) expect(Math.abs(value - hazy[index])).toBeLessThanOrEqual(5);
  }
});

test('Side light brightens one side, is reversible, and follows the drawn direction into JPEG', async ({ page }, info) => {
  await openEdit(page, 1);
  const sides = [[0.1, 0.84], [0.9, 0.84]];
  const now = () => measure(page, undefined, sides);
  const original = await now();
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await expect(page.getByTestId('v3-mask-atmosphere-side')).toBeVisible();
  await page.getByTestId('v3-mask-atmosphere-side').click();
  await expect(page.getByTestId('v3-mask-row')).toContainText('Side light');
  const amount = page.getByRole('slider', { name: 'Side light' });
  await expect(amount).toHaveValue('38');
  await expect.poll(async () => (await now())[0]).toBeGreaterThan(original[0] + 3);
  expect((await now())[1]).toEqual(original[1]);

  await page.waitForTimeout(850);
  await amount.press('Home');
  await expect(amount).toHaveValue('0');
  await expect.poll(now).toEqual(original);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('Control+z');
  await expect(amount).toHaveValue('38');
  await expect.poll(async () => (await now())[0]).toBeGreaterThan(original[0] + 3);

  if (info.project.name === 'desktop') {
    // Point the real gradient from right to left. The full-power end is where the drag begins.
    const canvas = page.getByTestId('v3-edit-canvas').locator('.v3-canvas-content[role="img"]');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await now())[1]).toBeGreaterThan(original[1] + 3);
    const lit = await now();
    expect(lit[0]).toEqual(original[0]);

    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
    await openSaveSettings(page);
    await page.getByRole('radio', { name: 'This photo' }).click();
    await page.getByRole('radio', { name: 'JPEG', exact: true }).click();
    await closeSaveSettings(page);
    const download = page.waitForEvent('download');
    await page.getByTestId('v3-share-save').click();
    const path = await (await download).path();
    const jpg = await measure(page, readFileSync(path).toString('base64'), sides);
    for (const [index, value] of jpg.entries()) expect(Math.abs(value - lit[index])).toBeLessThanOrEqual(5);
  }
});

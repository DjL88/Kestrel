import { expect, test, type Download } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { decode } from 'jpeg-js';
import { openEdit } from './v3-edit-helpers';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';

test('Formats actions add and duplicate independently, with one Undo and distinct JPEGs', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  if (phone) await page.setViewportSize({ width: 320, height: 667 });
  await openEdit(page, 1);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  const actions = page.getByTestId('v3-format-actions');
  const add = actions.getByRole('button', { name: 'Add a format' });
  const duplicate = actions.getByRole('button', { name: /^Duplicate format/ });
  await expect(add).toBeVisible();
  await expect(duplicate).toBeVisible();
  if (phone) {
    const viewport = page.viewportSize()!;
    for (const button of [add, duplicate]) {
      const bounds = (await button.boundingBox())!;
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
    }
  }
  await add.press('Enter');
  await expect(page.getByTestId('v3-share-add-sheet')).toBeVisible();
  await page.getByTestId('v3-share-add-sheet').getByTestId('v3-share-preset-ig45').click();
  await expect(page.getByTestId('v3-share-add-sheet')).toBeHidden();

  const card = (id: string) => page.locator(`[data-testid="v3-share-shape"][data-shape="${id}"]`);
  await expect(duplicate).toHaveAccessibleName(/Your frame/);
  await duplicate.press('Enter');
  await expect(card('frame-2')).toBeVisible();
  await expect(card('frame-2')).toHaveClass(/is-focus/);
  await expect(card('frame-2').getByRole('checkbox')).toHaveAccessibleName(/Your frame.*2/);
  await card('frame-2').getByTestId('v3-share-shape-zoom-in').click();
  await expect(card('frame-2').getByTestId('v3-share-shape-zoom')).toHaveText('125%');
  if (!phone) await expect(card('frame').getByTestId('v3-share-shape-zoom')).toHaveText('100%');
  else {
    await page.getByRole('tab', { name: /^✓ Your frame$/ }).click();
    await expect(card('frame').getByTestId('v3-share-shape-zoom')).toHaveText('100%');
    await page.getByRole('tab', { name: /^✓ Your frame.*2/ }).click();
  }
  // One Undo for reframing, then one for duplication.
  const undo = page.getByRole('button', { name: 'Undo', exact: true }).first();
  await undo.click();
  await expect(card('frame-2').getByTestId('v3-share-shape-zoom')).toHaveText('100%');
  await undo.click();
  await expect(card('frame-2')).toHaveCount(0);
  await expect(duplicate).toHaveAccessibleName(/Your frame/);
  await duplicate.click();

  if (!phone) {
    await card('frame-2').getByTestId('v3-share-shape-zoom-in').click();
    await card('ig45').getByRole('checkbox').uncheck();
    await openSaveSettings(page);
    await page.getByRole('radio', { name: 'This photo' }).click();
    await page.getByRole('radio', { name: 'JPEG', exact: true }).click();
    await page.getByTestId('v3-share-save-advanced').locator('summary').click();
    await page.getByTestId('v3-share-overlay-copy').uncheck();
    await closeSaveSettings(page);
    const saved: Download[] = [];
    page.on('download', (file) => saved.push(file));
    await page.getByTestId('v3-share-save').click();
    await expect.poll(() => saved.length, { timeout: 30_000 }).toBe(2);
    const names = saved.map((file) => file.suggestedFilename());
    expect(new Set(names).size).toBe(2);
    expect(names.some((name) => name.endsWith('-frame-2.jpg'))).toBe(true);
    const original = saved.find((file) => !file.suggestedFilename().endsWith('-frame-2.jpg'))!;
    const copy = saved.find((file) => file.suggestedFilename().endsWith('-frame-2.jpg'))!;
    const [full, reframed] = await Promise.all([original, copy].map(async (file) => decode(readFileSync(await file.path()))));
    expect(reframed.width).toBeLessThan(full.width);
    expect(reframed.height).toBeLessThan(full.height);
  }
});

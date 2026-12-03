import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('Masks returns the canvas to the selected tool when Tap an area ends', async ({ page }, info) => {
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  const hint = page.getByTestId('v3-mask-hint');
  const tap = page.getByTestId('v3-mask-add-tap');
  const done = page.getByTestId('v3-tap-done');
  const layers = page.getByTestId('v3-mask-row');
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  await expect(hint).toContainText('Drag across the photo to draw an oval.');

  await openMaskAdd(page);
  await tap.click();
  await expect(done).toBeVisible();
  await layers.first().click();
  await expect(tap).toHaveAttribute('aria-pressed', 'false');
  await expect(layers.first()).toHaveAttribute('aria-pressed', 'true');
  await expect(hint).toContainText('Drag across the photo to draw an oval.');

  if (info.project.name === 'desktop') {
    const centre = page.getByTestId('v3-oval-centreX');
    const before = await centre.inputValue();
    const box = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.36, box.y + box.height * 0.44);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.59, box.y + box.height * 0.61, { steps: 5 });
    await page.mouse.up();
    await expect(centre).not.toHaveValue(before);
    await expect(layers).toHaveCount(1);
  }

  await openMaskAdd(page);
  await tap.click();
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-brush').click();
  await expect(tap).toHaveAttribute('aria-pressed', 'false');
  await expect(layers).toHaveCount(2);
  await expect(layers.last()).toContainText('Brush');
  await expect(hint).toContainText('Paint on the photo');

  await openMaskAdd(page);
  await tap.click();
  await done.click();
  await expect(hint).toContainText('Paint on the photo');
  await openMaskAdd(page);
  await tap.click();
  await page.keyboard.press('Escape');
  await expect(tap).toHaveAttribute('aria-pressed', 'false');
  await expect(hint).toContainText('Paint on the photo');
  await expect(layers).toHaveCount(2);
});

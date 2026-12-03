import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('Masks draw an interpolated contour at Fit and 100%, while Grey remains coverage only', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'compares desktop Fit with full-pixel zoom');
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  const vector = page.getByTestId('v3-mask-contour');
  const style = page.getByTestId('v3-mask-style');
  const raster = page.getByTestId('v3-mask-overlay');
  await expect(style).toHaveValue('tint');
  await expect(vector).toBeVisible();
  await expect(raster).toHaveAttribute('data-style', 'tint');
  // One sample-derived vector, not a zoomed-up opaque guide bitmap; stroke width stays a screen-space cue.
  const half = vector.locator('path').last();
  await expect(half).toHaveAttribute('vector-effect', 'non-scaling-stroke');
  const contour = await half.getAttribute('d');
  expect(contour).toMatch(/M[\d.]+ [\d.]+L[\d.]+ [\d.]+/);

  await style.selectOption('outline');
  await expect(vector).toHaveAttribute('data-style', 'outline');
  await expect(page.locator('canvas[data-testid=v3-mask-overlay]')).toHaveCount(0);
  await expect(half).toHaveAttribute('d', contour!);
  // A click moves a selected Oval. Use the real keyboard zoom command without moving its geometry.
  await style.blur();
  await page.keyboard.press('1');
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  await expect(half).toHaveAttribute('d', contour!);

  await style.selectOption('grey');
  await expect(vector).toHaveCount(0);
  await expect(raster).toHaveAttribute('data-style', 'grey');
  await page.getByTestId('v3-mask-show-overlay').uncheck();
  await expect(raster).toHaveCount(0);
});

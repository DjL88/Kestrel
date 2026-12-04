import { expect, test, type Page } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

// V2's Edit controls back in V3, simpler (owner, 1 Dec 2026): More › Colour grading, More › Effects (dehaze, vignette,
// grain) and every V2 mask slider (13 in all, Grain noise too) on each mask. Desktop and phone projects, drawn photos (v3-edit-helpers.ts, synthetic).

/** The engine merges two changes of the same control made within 0.7 s into one Undo step. */
const APART = 800;

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openEdit(page, 2);
  return errors;
}

async function tab(page: Page, name: string) {
  await page.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('tab', { name: new RegExp(`^${name}`) })).toHaveAttribute('aria-selected', 'true');
}

async function undo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+z');
}

test('Colour grading: choose a range by name, the hue is said in words, a hue starts at strength 25, one Undo step', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  await tab(page, 'Tools');
  await page.getByTestId('v3-more-grade').click();
  await expect(page.getByTestId('v3-tool-grade')).toBeVisible();
  const ranges = page.getByTestId('v3-grade-range');
  await expect(ranges).toHaveCount(3);
  await expect(ranges.nth(0)).toHaveAttribute('aria-checked', 'true');
  // Arrows choose a range (never the photo).
  await ranges.nth(0).focus();
  await page.keyboard.press('End');
  await expect(ranges.nth(2)).toHaveAttribute('aria-checked', 'true');
  await expect(ranges.nth(2)).toHaveAccessibleName('Highlights');

  const hue = page.getByTestId('v3-grade-hue');
  const amount = page.getByTestId('v3-grade-amount');
  await expect(amount).toHaveValue('0');
  await hue.focus();
  await page.keyboard.press('PageUp');
  await expect(hue).toHaveAttribute('aria-valuetext', /^\d+° · about (orange|yellow)$/);
  // Choosing a colour for a range with no strength gives it a gentle starting strength, so the choice shows.
  await expect(amount).toHaveValue('25');
  await expect(ranges.nth(2)).toHaveAccessibleName('Highlights, changed');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await expect(page.getByRole('tab', { name: /^Tools/ })).toContainText('Changed');

  await page.waitForTimeout(APART);
  await undo(page);
  await expect(amount).toHaveValue('0');
  await expect(ranges.nth(2)).toHaveAccessibleName('Highlights');

  // Esc goes back to the list, focus on the row.
  await page.getByTestId('v3-tool-back').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-more-grade')).toBeFocused();
  expect(errors).toEqual([]);
});

test('Effects: dehaze, vignette and grain; shape sliders wait for something to shape; Reset vignette is one step', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  await tab(page, 'Tools');
  await page.getByTestId('v3-more-effects').click();
  await expect(page.getByTestId('v3-tool-effects')).toBeVisible();
  // The GPU draft cannot draw these, so the tool says the photo updates on release and never shows a draft.
  await expect(page.getByTestId('v3-fx-on-release')).toHaveText('The photo updates when you let go.');

  const vignette = page.getByTestId('v3-fx-vignette');
  const size = page.getByTestId('v3-fx-vignetteSize');
  await expect(size).toBeDisabled();
  await vignette.focus();
  await page.keyboard.press('Home');
  await expect(vignette).toHaveAttribute('aria-valuetext', '−100');
  await expect(size).toBeEnabled();
  await expect(size).toHaveValue('50');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });

  await page.waitForTimeout(APART);
  await page.getByTestId('v3-fx-vignette-reset').click();
  await expect(vignette).toHaveValue('0');
  await expect(size).toBeDisabled();

  const grain = page.getByTestId('v3-fx-grain');
  const roughness = page.getByTestId('v3-fx-grainRoughness');
  await expect(roughness).toBeDisabled();
  await page.waitForTimeout(APART);
  await grain.focus();
  await page.keyboard.press('End');
  await expect(grain).toHaveAttribute('aria-valuetext', '100');
  await expect(roughness).toBeEnabled();

  await page.getByTestId('v3-tool-back').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-more-effects')).toContainText('Changed');

  // Undo takes back the grain (nothing left, so no "Changed"), then the reset, which brings the vignette back.
  await page.waitForTimeout(APART);
  await undo(page);
  await expect(page.getByTestId('v3-more-effects')).not.toContainText('Changed');
  await undo(page);
  await expect(page.getByTestId('v3-more-effects')).toContainText('Changed');
  await page.getByTestId('v3-more-effects').click();
  await expect(page.getByTestId('v3-fx-grain')).toHaveValue('0');
  await expect(page.getByTestId('v3-fx-vignette')).toHaveValue('-100');
  expect(errors).toEqual([]);
});

test('Masks: each area has 13 sliders (all of V2\'s, Grain noise too), in Light, Colour and Detail; Saturation stops short of black and white', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = await open(page);
  await tab(page, 'Masks');
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  await expect(page.getByTestId('v3-mask-row')).toHaveCount(1);
  for (const [group, count] of [['light', 6], ['colour', 2], ['detail', 5]] as const) {
    await expect(page.getByTestId(`v3-mask-group-${group}`).locator('input[type="range"]')).toHaveCount(count);
  }
  const saturation = page.getByTestId('v3-mask-colour').locator('input[type="range"]');
  await expect(saturation).toHaveAttribute('min', '-1.5');
  await expect(page.getByTestId('v3-mask-denoise')).toContainText('Colour noise');
  const grainNoise = page.getByTestId('v3-mask-denoiseLuminance').locator('input[type="range"]');
  await expect(grainNoise).toHaveAttribute('min', '0');
  await expect(page.getByTestId('v3-mask-denoiseLuminance')).toContainText('Grain noise');
  const highlights = page.getByTestId('v3-mask-highlights').locator('input[type="range"]');
  await highlights.focus();
  await page.keyboard.press('Home');
  await expect(highlights).toHaveValue('-2');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  expect(errors).toEqual([]);
});

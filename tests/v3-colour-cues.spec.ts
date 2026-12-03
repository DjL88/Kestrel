import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// No colour-only cues (owner's Colour-vision support audit) and calm motion (Neurodivergent review), checked in V3.
// The histogram's three channel lines differ by dash as well as colour, and a key under it draws each dash with its
// name. With the system's "reduce motion", nothing in the shell transitions or animates. Drawn photos.

test('Histogram: each line has its own dash, and a key names each dash in words', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the histogram is open at rest on a computer');
  await openEdit(page, 2);
  const histogram = page.getByTestId('v3-histogram');
  // Always shown on a computer, fixed at the panel's foot (owner's vision board, 1 Dec): no Hide.
  await expect(histogram.locator('svg[role="img"]')).toBeVisible();
  await expect(histogram.getByRole('button')).toHaveCount(0);
  const dashes = await histogram.locator('svg[role="img"] polyline').evaluateAll((lines) => lines.map((l) => l.getAttribute('stroke-dasharray')));
  expect(new Set(dashes).size, 'three different dashes').toBe(3);
  const key = page.getByTestId('v3-histogram-key');
  await expect(key.getByRole('listitem')).toHaveText(['Brightness', 'Red', 'Green', 'Blue']);
  const keyDashes = await key.locator('line').evaluateAll((lines) => lines.map((l) => l.getAttribute('stroke-dasharray')));
  expect(keyDashes, 'the key draws the same dash as each line').toEqual(dashes);
  await expect(page.getByTestId('v3-histogram-words')).toContainText(/Shadows: .* clipped/);
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('with the system set to reduce motion, the shell neither transitions nor animates', async ({ page }) => {
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.v3-shell')).toHaveAttribute('data-calm-motion', 'true');
    const moving = await page.evaluate(() => Array.from(document.querySelectorAll('.v3-shell *')).filter((el) => {
      const s = getComputedStyle(el);
      const t = s.transitionDuration.split(',').some((d) => parseFloat(d) > 0);
      const a = s.animationName !== 'none' && s.animationDuration.split(',').some((d) => parseFloat(d) > 0);
      return t || a;
    }).map((el) => `${el.tagName.toLowerCase()}.${(el as HTMLElement).className}`).slice(0, 10));
    expect(moving, 'elements still transitioning or animating').toEqual([]);
  });
});

test('Before shows its own histogram, not the darker After histogram', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'fixed desktop histogram');
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  const exposure = page.getByTestId('v3-adj-exposure').locator('input[type="range"]');
  await exposure.press('Home');
  await expect(exposure).toHaveValue('-5');
  const readout = page.getByTestId('v3-histogram-words');
  await expect(readout).toContainText('Highlights: 0% clipped');
  const r = page.getByTestId('v3-histogram').locator('svg[role="img"] .v3-histogram-line').first();
  const after = await r.getAttribute('points');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down('Backslash');
  await expect(page.getByTestId('v3-view-label')).toHaveText('Before');
  await expect(readout).toContainText(/Highlights: [1-9][\d.]*% clipped/);
  await expect(r).not.toHaveAttribute('points', after!);
  const before = await r.getAttribute('points');
  await page.keyboard.up('Backslash');
  await expect(readout).toContainText('Highlights: 0% clipped');
  await expect(r).not.toHaveAttribute('points', before!);
});

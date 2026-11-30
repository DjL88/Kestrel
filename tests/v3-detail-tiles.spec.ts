import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// The Edit canvas asks for exact detail tiles once the screen's device pixels outrun the ~2560 px review picture.
// On a 2x screen that happens sooner than on a 1x one (src/v3/ui/canvasView.ts needsDetail, dpr). The photo is drawn
// here (synthetic): 6400 px wide, so 25% on a 2x screen is 0.5 original pixels per device pixel, past the review
// picture's 2560 / 6400 = 0.4.

test.use({ deviceScaleFactor: 2 });

test('Edit canvas on a 2x screen: exact detail tiles at 25% of a 6400 px photo', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the density is checked on the computer');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2);
  await addEditPhotos(page, 1, { width: 6400, height: 4266 });
  await page.getByRole('button', { name: /^Edit my best 1\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });

  const level = page.getByTestId('v3-zoom-level');
  await expect(level).toHaveText(/^Zoom \d+%$/);
  const fit = Number((await level.textContent())!.replace(/\D/g, ''));
  expect(fit).toBeLessThan(25);
  await expect(page.getByTestId('v3-detail-tiles')).toHaveCount(0);

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('+');
  await expect(level).toHaveText('Zoom 25%');
  await expect(page.getByTestId('v3-detail-tiles')).toHaveCount(1);
});

import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// A 5K display is 2560 x 1440 CSS pixels at 2x. A 3:2 photograph needs a 4320 px Fit
// preview. The old 4096 px ceiling undersupplied it even when the source contained enough detail.
test.use({ viewport: { width: 2400, height: 1300 }, screen: { width: 2560, height: 1440 }, deviceScaleFactor: 2 });
test('a 5K screen receives enough real preview pixels without opening the full-detail tile lane at Fit', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'large display coverage is a desktop check');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  await addEditPhotos(page, 1, { width: 6000, height: 4000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const picture = page.locator('[data-testid="v3-edit-canvas"] [data-source]').first();
  await expect(picture).toHaveAttribute('data-source', /^(afterJpeg|exactBitmap)$/);
  await expect(picture).toHaveAttribute('data-source-px', '4320x2880');
  await expect.poll(async () => Number(await picture.getAttribute('data-upscale'))).toBeLessThanOrEqual(1);
  await expect(page.getByTestId('v3-detail-tiles')).toHaveCount(0);
});

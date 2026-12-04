import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

test('Masks uses the current photo’s automatic contour when two grids have the same size', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const outlineAt = (x: number) => ({
      labels: [{ label: 'seabird', score: 0.2 }],
      boxes: [{ box: { x, y: 0.38, w: 0.24, h: 0.32 }, score: 0.9, label: 'bird' }],
      outline: true,
    });
    (window as unknown as { __inflightV3ModelStubs: unknown }).__inflightV3ModelStubs = {
      photos: { 'edit-1.jpg': outlineAt(0.14), 'edit-2.jpg': outlineAt(0.62) },
    };
  });
  await page.goto('/v3.html?v3stubs=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  await addEditPhotos(page, 2);
  await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 60_000 });
  await page.getByRole('tab', { name: /^Masks/ }).click();
  const contour = page.getByTestId('v3-mask-contour').locator('path').first();
  const centre = () => contour.evaluate((p: SVGGraphicsElement) => {
    const bounds = p.getBBox();
    return bounds.x + bounds.width / 2;
  });
  await expect(contour).toBeVisible({ timeout: 30_000 });
  const first = await centre();
  const navigate = async (direction: 'prev' | 'next') => {
    if (testInfo.project.name !== 'phone') {
      await page.getByTestId(`v3-edit-${direction}`).click();
      return;
    }
    await page.getByTestId('v3-picks-open').click();
    const pick = page.getByTestId('v3-picks-grid').getByRole('button', { name: /edit-\d\.jpg/ });
    await expect(pick).toHaveCount(2);
    await pick.nth(direction === 'next' ? 1 : 0).click();
  };
  await navigate('next');
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 2');
  await expect(contour).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Math.abs(await centre() - first)).toBeGreaterThan(200);
  await navigate('prev');
  await expect.poll(centre).toBeCloseTo(first, 1);
});

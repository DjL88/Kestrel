import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Synthetic 3000 × 1500 photo; browser scale factors emulate device pixels, not installed Windows testing.
async function geometry(page: Page) {
  return page.evaluate(() => {
    const frame = document.querySelector('[data-testid="v3-edit-canvas"]')!.getBoundingClientRect();
    const photo = document.querySelector('.v3-canvas-content')!.getBoundingClientRect();
    return { frame: frame.width, width: photo.width, height: photo.height,
      scale: photo.width * devicePixelRatio / 3000,
      fx: (frame.x + frame.width / 2 - photo.x) / photo.width,
      fy: (frame.y + frame.height / 2 - photo.y) / photo.height };
  });
}
for (const dpr of [1, 1.5, 2]) test.describe(`display DPR ${dpr}`, () => {
  test.use({ deviceScaleFactor: dpr, viewport: { width: 1280, height: 800 } });
  test('Focus fills the freed canvas; 100% and a panned anchor survive Focus and a narrow window', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop Focus: phone sheet has separate coverage');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible();
    await addEditPhotos(page, 1, { width: 3000, height: 1500 });
    await page.getByRole('button', { name: /^Edit 1 pick/ }).click({ timeout: 60000 });
    await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90000 });
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.keyboard.press('0');
    const fitted = await geometry(page);
    await page.keyboard.press('Shift+F');
    await expect(page.getByTestId('v3-dock-panel')).toBeHidden();
    await expect.poll(async () => (await geometry(page)).frame).toBeGreaterThan(fitted.frame + 200);
    await expect.poll(async () => (await geometry(page)).width).toBeGreaterThan(fitted.width + 100);
    await page.keyboard.press('Shift+F');
    await expect.poll(async () => (await geometry(page)).width).toBeCloseTo(fitted.width, 0);

    await page.keyboard.press('1');
    await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
    await expect.poll(async () => (await geometry(page)).scale).toBeCloseTo(1, 3);
    const frame = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width / 2 - 60, frame.y + frame.height / 2 - 20, { steps: 6 });
    await page.mouse.up();
    const anchor = await geometry(page);
    expect(anchor.fx).toBeGreaterThan(0.51);
    await page.keyboard.press('Shift+F');
    await expect.poll(async () => (await geometry(page)).frame).toBeGreaterThan(fitted.frame + 200);
    for (const size of [{ width: 1100, height: 760 }, { width: 1280, height: 800 }]) {
      await page.setViewportSize(size);
      await expect.poll(async () => (await geometry(page)).scale).toBeCloseTo(1, 3);
      await expect.poll(async () => (await geometry(page)).fx).toBeCloseTo(anchor.fx, 3);
      await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
    }
    await page.keyboard.press('Shift+F');
    await expect.poll(async () => (await geometry(page)).scale).toBeCloseTo(1, 3);
    await expect.poll(async () => (await geometry(page)).fx).toBeCloseTo(anchor.fx, 3);
    // Selecting Fit discards a prior explicit percentage; subsequent Focus uses the room again.
    await page.keyboard.press('0');
    await expect.poll(async () => (await geometry(page)).width).toBeCloseTo(fitted.width, 0);
    await page.keyboard.press('Shift+F');
    await expect.poll(async () => (await geometry(page)).width).toBeGreaterThan(fitted.width + 100);
    expect(errors).toEqual([]);
  });
});

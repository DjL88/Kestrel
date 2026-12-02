import { expect, test, type Locator } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

async function expectInsideViewport(control: Locator, width: number) {
  await expect(control).toBeVisible();
  const rect = (await control.boundingBox())!;
  expect(rect.x, 'left edge').toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width, 'right edge').toBeLessThanOrEqual(width);
  expect(rect.height, 'tap target height').toBeGreaterThanOrEqual(44);
  // A visible rectangle can still be clipped by an overflow:hidden ancestor.
  const accessibleAtEdges = await control.evaluate((element) => {
    const r = element.getBoundingClientRect();
    return [r.left + 3, r.right - 3].every((x) =>
      element.contains(document.elementFromPoint(x, r.top + r.height / 2)));
  });
  expect(accessibleAtEdges, 'both sides of the control are hit-testable').toBe(true);
}

for (const { width, height, layout } of [
  { width: 320, height: 667, layout: 'phone' },
  { width: 390, height: 844, layout: 'phone' },
  { width: 820, height: 1180, layout: 'tablet' },
] as const) {
  test(`Choose pick controls are reachable at ${width}×${height}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'Tests phone and tablet touch layouts.');
    await page.setViewportSize({ width, height });
    await page.goto('/v3.html');
    await expect(page.locator('.v3-shell')).toHaveAttribute('data-layout', layout);
    await addEditPhotos(page, 6, { width: 320, height: 240 });
    const bar = page.getByTestId(layout === 'phone' ? 'v3-pick-thumb' : 'v3-pickbar');
    const edit = bar.getByTestId('v3-edit-best');
    const toggle = bar.locator('label:has([data-testid="v3-auto-edit-all"])');
    const steps = bar.locator('.v3-stepper-button');
    await expect(edit).toBeEnabled();
    for (const control of [steps.first(), steps.last(), toggle, edit]) await expectInsideViewport(control, width);
    const count = bar.locator('.v3-count');
    const enabled = bar.locator('.v3-stepper-button:enabled');
    await expect(enabled).toHaveCount(1);
    const initial = await count.innerText();
    await enabled.click();
    await expect(count).not.toHaveText(initial);
    const auto = bar.getByTestId('v3-auto-edit-all');
    await auto.setChecked(false);
    await expect(auto).not.toBeChecked();
    await edit.click();
    await expect(page.getByTestId('v3-edit')).toBeVisible();
  });
}

test('Choose keeps the pick bar compact on a wide desktop', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Tests the desktop toolbar.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/v3.html');
  await addEditPhotos(page, 2, { width: 320, height: 240 });
  const bar = page.getByTestId('v3-pickbar');
  await expect(bar.getByTestId('v3-edit-best')).toBeEnabled();
  expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(56);
  await expect(bar.getByTestId('v3-edit-best')).toBeInViewport({ ratio: 1 });
});

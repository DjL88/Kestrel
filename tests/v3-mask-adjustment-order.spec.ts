import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

for (const width of [390, 320]) {
  test(`Masks puts the selected adjustments first (${width}px phone or desktop)`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(!phone && width === 320, 'desktop runs the same flow once');
    if (phone) await page.setViewportSize({ width, height: width === 320 ? 667 : 844 });
    await openEdit(page, 1);
    await page.getByRole('tab', { name: /^Masks/ }).click();

    const overlay = page.getByTestId('v3-mask-show-overlay');
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId('v3-mask-detail')).toHaveCount(0);

    await openMaskAdd(page);
    await page.getByTestId('v3-mask-add-oval').click();
    const primary = ['v3-mask-detail', 'v3-mask-group-light', 'v3-mask-group-colour', 'v3-mask-group-detail'];
    const secondary = ['v3-mask-show-overlay', 'v3-mask-style', 'v3-mask-colour-pop', 'v3-mask-motion-blur'];
    const primaryComesFirst = await page.getByTestId('v3-masks').evaluate((panel, { primary, secondary }) => {
      const find = (id: string) => panel.querySelector(`[data-testid="${id}"]`)!;
      return primary.every((first) => secondary.every((later) =>
        Boolean(find(first).compareDocumentPosition(find(later)) & Node.DOCUMENT_POSITION_FOLLOWING)));
    }, { primary, secondary });
    expect(primaryComesFirst).toBe(true);

    const exposure = page.getByTestId('v3-mask-exposure').getByRole('slider');
    await exposure.press('ArrowRight');
    await expect(exposure).toHaveValue('0.05');
    await page.getByTestId('v3-mask-style').selectOption('outline');
    await expect(page.getByTestId('v3-mask-legend')).toContainText('Outline');
    await overlay.uncheck();
    await expect(page.getByTestId('v3-mask-legend')).toHaveCount(0);
    await expect(exposure).toHaveValue('0.05');
  });
}

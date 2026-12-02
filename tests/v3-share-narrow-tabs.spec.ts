import { expect, test } from '@playwright/test';
import { expectThumbReach, toShare } from './v3-share-helpers';

for (const width of [320, 390]) {
  test(`Export keeps all four modes on-screen at ${width}px`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'Checks the touch layout.');
    await page.setViewportSize({ width, height: width === 320 ? 667 : 844 });
    await toShare(page, 1, { width: 420, height: 280 });
    // Ignore the brief import message; this check is for the Export controls themselves.
    await expect(page.getByTestId('v3-message')).toHaveCount(0);
    const modeIds = ['formats', 'carousel', 'collage', 'video'] as const;
    async function expectTabsReachable() {
      const modes = page.locator('.v3-share-modes');
      await modes.scrollIntoViewIfNeeded();
      const tabs = modes.getByRole('tab');
      await expect(tabs).toHaveCount(4);
      for (const mode of modeIds) {
        const tab = page.getByTestId(`v3-share-mode-${mode}`);
        await expect(tab).toBeVisible();
        const rect = (await tab.boundingBox())!;
        expect(rect.x, `${mode} left edge`).toBeGreaterThanOrEqual(0);
        expect(rect.x + rect.width, `${mode} right edge`).toBeLessThanOrEqual(width);
        expect(rect.height, `${mode} tap height`).toBeGreaterThanOrEqual(44);
        expect(rect.width, `${mode} tap width`).toBeGreaterThanOrEqual(44);
        expect(await tab.evaluate((button) => {
          const r = button.getBoundingClientRect();
          return [r.left + 3, r.right - 3].every((x) =>
            button.contains(document.elementFromPoint(x, r.top + r.height / 2)));
        }), `${mode} can be tapped across the button`).toBe(true);
      }
    }
    await expectTabsReachable();
    for (const mode of ['carousel', 'collage', 'video', 'formats'] as const) {
      const tab = page.getByTestId(`v3-share-mode-${mode}`);
      await tab.tap();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.v3-share')).toHaveAttribute('data-mode', mode);
      await expectTabsReachable();
    }
    await expectThumbReach(page);
  });
}

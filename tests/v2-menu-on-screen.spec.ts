import { expect, test, type Locator, type Page } from '@playwright/test';

/** Right-click menus measure themselves and stay inside the window (the filmstrip menu used to hang off the bottom). */
async function expectOnScreen(page: Page, menu: Locator) {
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.x, 'left edge').toBeGreaterThanOrEqual(0);
  expect(box.y, 'top edge').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box.y + box.height, 'bottom edge').toBeLessThanOrEqual(viewport.height + 0.5);
}

test('the filmstrip right-click menu is fully on screen, for the first and the last photo', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'A phone opens this menu by press-and-hold, which follows Settings › Gestures.');
  await page.goto('/?v2');
  const studio = page.locator('.inflight-v2');
  await studio.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill('Menu on screen');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  await studio.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
  await studio.evaluate((target) => {
    const files = new DataTransfer();
    for (let i = 0; i < 6; i += 1) {
      const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 200;
      const ctx = canvas.getContext('2d')!; ctx.fillStyle = `hsl(${i * 50}, 50%, 50%)`; ctx.fillRect(0, 0, 300, 200);
      const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (c) => c.charCodeAt(0));
      files.items.add(new File([bytes], `p${i}.png`, { type: 'image/png' }));
    }
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files }));
  });
  const tiles = studio.getByRole('listbox', { name: 'Project photographs' }).getByRole('option');
  await expect(tiles).toHaveCount(6);
  for (const index of [0, 5]) {
    const tile = tiles.nth(index);
    const box = (await tile.boundingBox())!;
    // Right-click near the tile's bottom edge, the worst case for a menu that opens downwards.
    await tile.click({ button: 'right', position: { x: box.width / 2, y: box.height - 4 } });
    await expectOnScreen(page, page.getByRole('menu').first());
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  }
});

import { expect, test, type Locator, type Page } from '@playwright/test';

// Culling on a phone without opening each photo: press and hold a photo in the grid for a menu with Flag, Set aside (or
// Put back) and Stars. Shift+F10 or the menu key opens the same menu from a keyboard. The phone grid is behind the
// device preview switch in a browser (always on in the phone app).
async function phoneGrid(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('kestrel.preview.phone-two-pages.v1', '1'));
  await page.goto('/?v2&stub=1');
  const studio = page.locator('.inflight-v2');
  await studio.getByRole('button', { name: 'Cairngorms Pinewood Stags', exact: true }).click();
  const grid = studio.getByTestId('phone-grid-page');
  await expect(grid).toBeVisible();
  return { studio, grid };
}

/**
 * A finger held still on the photo until its menu opens, then lifted, as on a phone. (Lifting after a fixed wait lost the
 * race on a busy CI runner: the lift could be handled before the long-press timer, which then counts as a tap.)
 */
async function holdTile(page: Page, tile: Locator) {
  const photo = tile.getByRole('button').first();
  const box = (await photo.boundingBox())!;
  const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, pointerType: 'touch', isPrimary: true, bubbles: true, pointerId: 7 };
  await photo.dispatchEvent('pointerdown', at);
  await expect(page.getByTestId('phone-tile-menu')).toBeVisible();
  await photo.dispatchEvent('pointerup', at);
}

test('phone: press and hold a photo to set it aside, give it stars and put it back, without opening it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone layout only.');
  const { grid } = await phoneGrid(page);
  await expect(grid.getByTestId('phone-grid-hold-hint')).toContainText('Press and hold a photo');
  const tile = grid.getByTestId('phone-grid-tile').nth(1);
  const name = await tile.getAttribute('data-thumb-id');

  await holdTile(page, tile);
  const menu = page.getByTestId('phone-tile-menu');
  await expect(menu).toBeVisible();
  // The hold opened the menu and did not also open the photo.
  await expect(grid).toBeVisible();
  // Every choice is a labelled, finger-sized target.
  for (const item of await menu.locator('[role^="menuitem"]').all()) {
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await item.getAttribute('aria-label')) ?? (await item.textContent())).toBeTruthy();
  }
  // The hint has done its job once the menu has been found.
  await expect(grid.getByTestId('phone-grid-hold-hint')).toHaveCount(0);

  await menu.getByTestId('phone-tile-set-aside').tap();
  await expect(menu).toHaveCount(0);
  // Set aside is said in words on the photo, not only by dimming it.
  await expect(grid.locator(`[data-thumb-id="${name}"]`).getByTestId('phone-grid-set-aside')).toHaveText('Set aside');

  await holdTile(page, grid.locator(`[data-thumb-id="${name}"]`));
  await page.getByTestId('phone-tile-stars-4').tap();
  await expect(grid.locator(`[data-thumb-id="${name}"]`).getByLabel('Rating 4 of 5')).toBeVisible();

  await holdTile(page, grid.locator(`[data-thumb-id="${name}"]`));
  await expect(page.getByTestId('phone-tile-stars-4')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('phone-tile-set-aside')).toHaveText('Put back to review');
  await page.getByTestId('phone-tile-set-aside').tap();
  await expect(grid.locator(`[data-thumb-id="${name}"]`).getByTestId('phone-grid-set-aside')).toHaveCount(0);

  // A tap still opens the photo.
  await grid.locator(`[data-thumb-id="${name}"]`).getByRole('button').first().tap();
  await expect(page.getByTestId('phone-grid-page')).toHaveCount(0);
});

test('phone: the same menu opens from a keyboard, flags the photo, and Escape returns focus to it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone layout only.');
  const { grid } = await phoneGrid(page);
  const tile = grid.getByTestId('phone-grid-tile').first();
  const photo = tile.getByRole('button').first();
  await photo.focus();
  await page.keyboard.press('Shift+F10');
  const menu = page.getByTestId('phone-tile-menu');
  await expect(menu).toBeVisible();
  const flag = menu.getByTestId('phone-tile-flag');
  await expect(flag).toBeFocused();
  const wasFlagged = (await flag.getAttribute('aria-checked')) === 'true';
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(tile.getByRole('button').nth(1)).toHaveAttribute('aria-pressed', String(!wasFlagged));
  await expect(photo).toBeFocused();

  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  // Arrow keys move through the choices; focus stays inside the menu.
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByTestId('phone-tile-set-aside')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(photo).toBeFocused();
});

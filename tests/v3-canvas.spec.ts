import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// V2's canvas craft in V3's Edit place (owner, 30 Nov): the dark canvas with its dot grid and the frame label, a toolbar
// whose buttons never move, the grid cycle, full screen in and out, steady tabs, the photo kept across places, a copy to
// edit differently, and Bright parts on the Auto tab. Synthetic photos only (tests/v3-edit-helpers.ts).

/** Where every button of the row under the photo is, by its test id or name. */
async function toolPositions(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('.v3-photo-row .v3-picture-tools button, .v3-photo-row .v3-picture-tools select')]
    .filter((el) => (el as HTMLElement).offsetParent !== null)
    .map((el) => {
      const b = el.getBoundingClientRect();
      return { id: el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? '', x: Math.round(b.x), w: Math.round(b.width), y: Math.round(b.y) };
    }));
}

async function tabBoxes(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll('.v3-edit-tabs [role="tab"]')].map((el) => {
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.x), w: Math.round(b.width) };
  }));
}

test('the canvas: dark with a dot grid, the frame label, the photo with a shadow; buttons that never move', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the full toolbar is the computer one; the phone row is checked below');
  await openEdit(page, 2);
  const canvas = page.getByTestId('v3-edit-canvas');
  const look = await canvas.evaluate((el) => {
    const style = getComputedStyle(el);
    const content = el.querySelector('.v3-canvas-content')!;
    return { image: style.backgroundImage, size: style.backgroundSize, shadow: getComputedStyle(content).boxShadow };
  });
  expect(look.image).toContain('radial-gradient');
  expect(look.size).toBe('22px 22px');
  expect(look.shadow).not.toBe('none');
  await expect(page.getByTestId('v3-frame-label')).toHaveText(/^(Original|Edited) · 1200×800$/);

  // Every state change keeps every button where it was, at the same width.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  const start = await toolPositions(page);
  // The simplified bar (vision board, 1 Dec): After | Before, Compare, − level +, Grid, View.
  expect(start.length).toBeGreaterThanOrEqual(7);
  const same = async (why: string) => expect(await toolPositions(page), why).toEqual(start);
  await page.getByTestId('v3-grid-toggle').click();
  await same('grid on');
  await page.keyboard.press('1');
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  await same('zoomed to 100%');
  await page.getByTestId('v3-zoom-in').click();
  await same('zoomed in');
  await page.getByTestId('v3-zoom-percent').click();
  await page.getByTestId('v3-zoom-fit').click();
  await page.getByTestId('v3-compare').click();
  await expect(page.getByTestId('v3-compare-range')).toBeVisible();
  await same('compare line on');
  await page.getByTestId('v3-compare').click();
  await page.getByTestId('v3-view-menu').click();
  await page.getByTestId('v3-shapes').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-view-panel')).toBeHidden();
  await same('shapes shown (Marks off now enabled)');
  await page.keyboard.press('m');
  // Shift+F in Edit is the one shell focus mode (X12): the same switch as ` and the View menu's Focus.
  await page.keyboard.press('Shift+F');
  await expect(page.getByTestId('v3-dock-panel')).toBeHidden();
  await expect(page.getByTestId('v3-focus-exit')).toBeVisible();
  const focused = await toolPositions(page);
  expect(focused.map((t) => t.id)).toEqual(start.map((t) => t.id));
  expect(focused.map((t) => t.w), 'no button changed width in Focus').toEqual(start.map((t) => t.w));
  await page.keyboard.press('Shift+F');
  await expect(page.getByTestId('v3-dock-panel')).toBeVisible();
  await same('panels back');
});

test('the grid cycles off → thirds → 3×3 → 4×4 → off, by button and by O, and moves with the photo', async ({ page }, testInfo) => {
  await openEdit(page, 2, { rest: true });
  const button = page.getByTestId('v3-grid-toggle');
  const grid = page.getByTestId('v3-composition-grid');
  await expect(grid).toHaveCount(0);
  await button.click();
  await expect(grid).toHaveAttribute('data-grid', 'thirds');
  await expect(page.locator('.v3-grid-point')).toHaveCount(4);
  await expect(button).toHaveAttribute('aria-label', 'Grid: Thirds');
  await expect(button).toHaveAttribute('title', /off, thirds, 3×3, 4×4 \(O\)/);
  await button.click();
  await expect(grid).toHaveAttribute('data-grid', '3x3');
  if (testInfo.project.name !== 'phone') {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('o');
  } else await button.click();
  await expect(grid).toHaveAttribute('data-grid', '4x4');
  // Inside the zoomed layer, so it moves with the photo.
  expect(await grid.evaluate((el) => Boolean(el.closest('.v3-zoom-layer')))).toBe(true);
  await button.click();
  await expect(grid).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('full screen: the photo fills the screen, and the same button or Esc leaves', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the Fullscreen API is driven on the computer project');
  await openEdit(page, 2);
  const button = page.getByTestId('v3-full-screen');
  await button.click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.classList.contains('v3-edit-centre') ?? false)).toBe(true);
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(button).toHaveAttribute('title', 'Leave full screen (F or Esc)');
  const canvas = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
  const view = page.viewportSize()!;
  expect(canvas.width).toBeGreaterThanOrEqual(view.width - 2);
  await button.click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  // F enters, Esc (Back) leaves.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await expect(page.getByTestId('v3-picks-grid'), 'Esc left full screen and did nothing else').toHaveCount(0);
});

test('tabs: a change shows a dot (and "Changed" for screen readers) without any tab changing width', async ({ page }, testInfo) => {
  await openEdit(page, 2);
  const before = await tabBoxes(page);
  const auto = page.getByRole('tab', { name: /^Auto/ });
  await auto.click();
  const strength = page.getByRole('slider', { name: /Strength/ });
  await strength.focus();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('v3-tab-changed-auto')).toHaveAttribute('data-on', 'true', { timeout: 30_000 });
  await expect(auto).toContainText('Changed');
  expect(await tabBoxes(page)).toEqual(before);
  if (testInfo.project.name === 'phone') return;
  await expect(page.getByTestId('v3-tab-changed-auto').locator('.v3-sr-only')).toHaveText('Changed');
});

test('the photo you are on is kept when you go to Share or Choose and back', async ({ page }, testInfo) => {
  await openEdit(page, 3);
  // A phone's top bar has no arrows (the up/down swipe and the ▦ Picks grid move between picks).
  if (testInfo.project.name === 'phone') {
    await page.getByTestId('v3-picks-open').click();
    await page.getByTestId('v3-picks-grid').locator('.v3-pick').nth(1).click();
  } else await page.getByTestId('v3-edit-next').click();
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 3');
  const name = (await page.getByTestId('v3-edit-position').textContent())!;
  const placeButton = (label: RegExp) => page.locator('.v3-rail, .v3-tabbar').getByRole('button', { name: label }).first();
  await placeButton(/^Export/).click();
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', 'share');
  await placeButton(/^Edit/).click();
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 3');
  await placeButton(/^Choose/).click();
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', 'choose');
  await placeButton(/^Edit/).click();
  await expect(page.getByTestId('v3-edit-position')).toHaveText(name);
  testInfo.annotations.push({ type: 'kept', description: name });
});

test('make a copy to edit differently: from the ⋯ menu, beside the original as "Copy 2", with Versions in History', async ({ page }, testInfo) => {
  await openEdit(page, 2);
  await page.getByTestId('v3-edit-menu').click();
  await page.getByTestId('v3-make-copy').click();
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 3');
  if (testInfo.project.name !== 'phone') await expect(page.getByTestId('v3-edit-position')).toContainText('Copy 2');
  await expect(page.getByText(/Copy 2 is beside the original/)).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  // Beside the original in the picks grid.
  await page.getByTestId('v3-picks-open').click();
  const grid = page.getByTestId('v3-picks-grid');
  const names = await grid.locator('.v3-pick').allTextContents();
  const copyAt = names.findIndex((text) => text.includes('Copy 2'));
  expect(copyAt).toBeGreaterThan(0);
  expect(names[copyAt]).toContain(names[copyAt - 1].match(/edit-\d\.jpg/)![0]);
  await page.keyboard.press('Escape');
  // History shows the versions simply, and opens the original.
  await page.getByRole('tab', { name: /^Tools/ }).click();
  await page.getByRole('button', { name: /History/ }).first().click();
  const versions = page.getByTestId('v3-versions');
  await expect(versions.getByTestId('v3-version')).toHaveCount(2);
  await expect(versions.getByTestId('v3-version').nth(1)).toHaveAttribute('aria-current', 'step');
  await versions.getByTestId('v3-version').first().click();
  await expect(page.getByTestId('v3-edit-position')).toContainText('1 of 3');
});

test('Bright parts on the Auto tab: Highlights and Whites, each one Undo step', async ({ page }) => {
  await openEdit(page, 2);
  const bright = page.getByTestId('v3-auto-bright');
  await expect(bright).toBeVisible();
  const highlights = bright.getByRole('slider', { name: /^Highlights/ });
  await expect(bright.getByRole('slider', { name: /^Whites/ })).toBeVisible();
  await highlights.focus();
  await page.keyboard.press('Home');
  await expect(highlights).toHaveValue('-2');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await expect(page.getByTestId('v3-tab-changed-adjust')).toHaveAttribute('data-on', 'true');
});

test('right-click on the photo: a menu at the pointer with its keys; Esc closes it; Zoom to 100% works from it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'right-click is a mouse action; a long press keeps its own meaning (hold for Before)');
  await openEdit(page, 2);
  const canvas = page.getByTestId('v3-edit-canvas');
  await canvas.click({ button: 'right' });
  const menu = page.getByTestId('v3-photo-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveCount(9); // includes Apply Lightroom preset
  await expect(page.getByTestId('v3-ctx-before')).toBeFocused(); // the first item takes focus, so the keys work at once
  await expect(page.getByTestId('v3-ctx-copyEdit')).toContainText(/Ctrl\+Shift\+C|Cmd\+Shift\+C/);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('v3-edit')).toBeVisible(); // Esc closed only the menu
  await canvas.click({ button: 'right' });
  await page.getByTestId('v3-ctx-zoom100').click();
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  await expect(menu).toHaveCount(0);
});

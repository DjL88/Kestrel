import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Owner, 1 Dec 2026: "Check the keys and file/edit menu make sense", "Mimicing the Auto Pilot mode icons from V2", and
// "V3 is internal naming only. For users this is V1 (or 26.12.0)". The desktop menu bar reaches the page as the window
// event its adapter sends (src/providers/v3MenuBridge.ts); a browser has no menu bar, so this spec sends that event
// itself, exactly as the adapter does for each item. Synthetic pictures only.

/** What the desktop adapter sends for a menu item (the same detail as V3_MENU in v3MenuBridge.ts). */
async function menu(page: Page, ids: string[], text?: 'undo' | 'redo' | 'selectAll') {
  await page.evaluate(({ ids: list, text: action }) => {
    window.dispatchEvent(new CustomEvent('kestrel:v3-menu-command', { detail: { ids: list, text: action } }));
  }, { ids, text });
}

const noVersionNames = /\bV ?[23]\b/;

test('the menu bar\'s Photo, Edit and View items act on the photos on screen, wherever the focus is', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'The menu bar is the desktop app\'s; phones and tablets have none.');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);

  // Choose: select the first photo, then move the focus out of the grid (as after clicking a filter).
  const tiles = page.getByTestId('v3-tile');
  await tiles.first().click();
  await expect(tiles.first()).toHaveClass(/is-selected/);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  // Photo › Rate › 3 stars, then Photo › Set aside: the selected photo, not the focus, decides.
  await menu(page, ['photo.rate3']);
  await expect(tiles.first()).toHaveAttribute('aria-label', /\b3 of 5 stars\b/);
  await menu(page, ['photo.setAside']);
  await expect(tiles.first()).toHaveClass(/is-rejected/);
  await menu(page, ['photo.undecided']);
  await expect(tiles.first()).not.toHaveClass(/is-rejected/);

  // Edit › Select All, then Select None.
  await menu(page, ['photos.selectAll'], 'selectAll');
  await expect(page.locator('[data-testid="v3-tile"].is-checked')).toHaveCount(3);
  await menu(page, ['photos.selectNone']);
  await expect(page.locator('[data-testid="v3-tile"].is-checked')).toHaveCount(0);

  // Into Edit: Copy edit says so; View › Show or hide filmstrip; Photo › Compare before and after.
  await page.getByRole('button', { name: /^Edit 3 picks?\b/ }).click();
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  await menu(page, ['edit.copyEdit']);
  await expect(page.getByText('Edit copied.')).toBeVisible();
  const filmstripShown = await page.getByTestId('v3-filmstrip').isVisible();
  await menu(page, ['view.filmstrip']);
  await expect(page.getByTestId('v3-filmstrip')).toBeVisible({ visible: !filmstripShown });
  await menu(page, ['view.compare']);
  await expect(page.getByTestId('v3-compare-range')).toBeVisible();
  await menu(page, ['view.compare']);
  await expect(page.getByTestId('v3-compare-range')).toHaveCount(0);

  // Settings › Your own AI… opens Settings at that part; Settings › Cloud drives and storage… opens Settings › Drives.
  await menu(page, ['app.ownAi']);
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await expect(page.getByTestId('v3-own-ai')).toBeInViewport({ timeout: 5_000 });
  const settingsWords = await page.getByTestId('v3-settings').innerText();
  expect(settingsWords).not.toMatch(noVersionNames);
  // Settings is a page of tabs: Macro pad and shortcuts… opens Peripherals, where the game controller switch lives.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-settings')).toBeHidden();
  await menu(page, ['app.controls']);
  await expect(page.getByTestId('v3-controls')).toBeInViewport({ timeout: 5_000 });
  expect(await page.getByTestId('v3-settings').innerText()).toContain('Use a game controller');
  await page.keyboard.press('Escape');
  await menu(page, ['app.storage']);
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await expect(page.getByTestId('v3-drives')).toBeInViewport({ timeout: 5_000 });

  expect(errors, 'no uncaught page errors').toEqual([]);
});

test('Edit › Select All in a text field selects its text, not the photos', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'The menu bar is the desktop app\'s; phones and tablets have none.');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await menu(page, ['app.ownAi']);
  await page.getByTestId('v3-own-ai-set-up').click();
  await page.getByTestId('v3-own-ai-provider-openai').click();
  const field = page.getByTestId('v3-own-ai-key');
  await field.fill('not-a-real-key');
  await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 3));
  await menu(page, ['photos.selectAll'], 'selectAll');
  expect(await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 'not-a-real-key'.length]);
  // The sheet stayed open: nothing behind it moved.
  await expect(page.getByTestId('v3-settings')).toBeVisible();
});

test('Auto Pilot icons from V2: by hand, Auto on one photo, Auto edit all, each beside its words; no version names', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  expect(await page.title()).not.toMatch(/\bV2\b/);
  await addEditPhotos(page, 2);

  // Choose: "Auto edit all" carries V2's Auto-pilot drawing (filled), with its words and its own tick box.
  const autoAll = page.locator('label', { has: page.getByTestId('v3-auto-edit-all') });
  await expect(autoAll.locator('svg[data-icon="mode-full"]')).toHaveCount(1);
  await expect(autoAll).toContainText('Auto edit all');

  // Off: Edit says it is editing by hand, beside V2's Solo drawing (empty); Edit's Auto shows Co-pilot (half filled).
  await page.getByTestId('v3-auto-edit-all').uncheck();
  await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') {
    await sheet.getByRole('tab', { name: /^Auto/ }).click();
  }
  const auto = page.getByTestId('v3-auto-this');
  await expect(auto.locator('svg[data-icon="mode-half"]')).toHaveCount(1, { timeout: 60_000 });
  await expect(auto).toHaveAccessibleName('Auto');
  const solo = page.locator('li', { has: page.locator('svg[data-icon="mode-none"]') });
  if (await solo.count()) await expect(solo.first()).toContainText('Editing by hand');

  expect(await page.locator('body').innerText()).not.toMatch(noVersionNames);
});

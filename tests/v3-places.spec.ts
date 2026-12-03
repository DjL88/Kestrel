import { expect, test, type Page } from '@playwright/test';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';

// InFlight V3 "Places" shell (package P3): the rail and the phone tab bar, place keys, the thumb row, Jobs and receipts,
// messages that wait, the key sheet, Settings and Controls, docking panels, tablets and pencils. Synthetic pictures are
// drawn in the page; nothing comes from a camera or a person. Screenshots go to V3_SHOTS when it is set.

const SHOTS = process.env.V3_SHOTS;

async function open(page: Page, query = '') {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`/v3.html${query}`);
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

async function addDrawnPhotos(page: Page, count: number, extra: { name: string; mimeType: string; buffer: Buffer }[] = []) {
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = 400;
    const g = canvas.getContext('2d')!;
    const gradient = g.createLinearGradient(0, 0, 600, 400);
    gradient.addColorStop(0, ['#2b4a6f', '#1f3b2a', '#5a3a2a', '#3a2a40'][i % 4]); gradient.addColorStop(1, '#d9b37a');
    g.fillStyle = gradient; g.fillRect(0, 0, 600, 400);
    g.fillStyle = '#111'; g.fillRect(60 + i * 110, 60 + (i % 2) * 140, 180, 140);
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(200 + i * 70, 200, 40, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles([
    ...pictures.map((data, i) => ({ name: `drawn-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })),
    ...extra,
  ]);
}

const places = (page: Page) => page.getByRole('navigation', { name: 'Places' });
const placeButton = (page: Page, name: string) => places(page).getByRole('button', { name: new RegExp(`^${name}`) });
const currentPlace = (page: Page) => page.locator('.v3-shell').getAttribute('data-place');

test('every place is reachable by the rail or tab bar and by keys; a closed place says why', async ({ page }, testInfo) => {
  const errors = await open(page);
  const phone = testInfo.project.name === 'phone';
  await expect(places(page)).toHaveCount(1);
  await expect(placeButton(page, 'Add')).toHaveAttribute('aria-current', 'page');

  // Closed places stay in view and say why, in words, when pressed.
  await expect(placeButton(page, 'Choose')).toHaveAttribute('aria-disabled', 'true');
  await placeButton(page, 'Choose').click({ force: true }); // aria-disabled: still pressable, so it can say why
  await expect(page.getByTestId('v3-message').filter({ hasText: 'Add photos first' })).toBeVisible();
  expect(await currentPlace(page)).toBe('add');

  await addDrawnPhotos(page, 2);
  // The only automatic change of place, and it says so.
  await expect(placeButton(page, 'Choose')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('v3-message').filter({ hasText: 'Choose has opened' })).toBeVisible();
  await expect(page.getByTestId('v3-tile')).toHaveCount(2, { timeout: 60_000 });

  // Keys: A to Add, G to Choose (focus on the page, not in a field).
  await page.locator('body').click({ position: { x: 2, y: 2 } }).catch(() => {});
  await page.keyboard.press('a');
  await expect.poll(() => currentPlace(page)).toBe('add');
  await page.keyboard.press('g');
  await expect.poll(() => currentPlace(page)).toBe('choose');

  // Edit and Share open once there are picks.
  await page.getByRole('button', { name: /^Edit \d+ picks?\b/ }).click({ timeout: 60_000 });
  await expect.poll(() => currentPlace(page)).toBe('edit');
  await expect(placeButton(page, 'Edit')).toHaveAttribute('aria-current', 'page');
  await placeButton(page, 'Export').click();
  await expect.poll(() => currentPlace(page)).toBe('share');
  await page.keyboard.press('e');
  await expect.poll(() => currentPlace(page)).toBe('edit');
  await page.keyboard.press('s');
  await expect.poll(() => currentPlace(page)).toBe('share');
  await placeButton(page, 'Add').click();
  await expect.poll(() => currentPlace(page)).toBe('add');
  await expect(page.getByTestId('v3-carry-on-name')).toHaveText(/^Carry on with .+/);
  await expect(page.getByTestId('v3-carry-on')).toContainText('2 photos');

  if (phone) {
    // Settings and Keys are in the top bar's ⋯ menu on every place (the phone has no rail foot).
    // The fourth place is called Export (owner, 1 Dec 2026); its internal name stays 'share'.
    for (const [name, id] of [['Add', 'add'], ['Choose', 'choose'], ['Edit', 'edit'], ['Export', 'share']] as const) {
      await placeButton(page, name).click();
      await expect.poll(() => currentPlace(page)).toBe(id);
      await page.getByTestId('v3-more-menu').click();
      await page.getByRole('menuitem', { name: 'Settings' }).click();
      await expect(page.getByTestId('v3-settings')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('v3-settings')).toBeHidden();
    }
    await page.getByTestId('v3-more-menu').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('v3-more-menu-list')).toHaveCount(0);
    await expect(page.getByTestId('v3-more-menu')).toBeFocused();
    // Back on a phone goes one place towards Add.
    await placeButton(page, 'Export').click();
    await page.getByTestId('v3-back').click();
    await expect.poll(() => currentPlace(page)).toBe('edit');
    // Back in Edit opens the picks grid, never Choose (section 9).
    await page.getByTestId('v3-back').click();
    await expect.poll(() => currentPlace(page)).toBe('edit');
    await expect(page.getByTestId('v3-picks-grid')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('phone: exactly one bottom bar, the primary button in thumb reach, Back and the title only on top, no sideways scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout');
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page);
  const viewport = page.viewportSize()!;
  const tabbar = page.getByTestId('v3-tabbar');
  const box = (await tabbar.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(viewport.height - 2);
  await expect(page.locator('.v3-rail')).toHaveCount(0);
  await expect(page.getByTestId('v3-jobs-bar')).toHaveCount(0);
  for (const button of await tabbar.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);

  const primary = page.getByTestId('v3-add-photos');
  const primaryBox = (await primary.boundingBox())!;
  expect(primaryBox.y, 'the primary button sits in the bottom third').toBeGreaterThan(viewport.height * 0.66);
  expect(primaryBox.height).toBeGreaterThanOrEqual(48);

  const scroll = () => page.evaluate(() => {
    const main = document.getElementById('v3-main')!;
    return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main.scrollWidth - main.clientWidth };
  });
  expect(await scroll()).toEqual({ page: 0, main: 0 });
  await addDrawnPhotos(page, 3);
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 60_000 });
  expect((await scroll()).page).toBe(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-choose-shell.png` });
});

test('Settings › Shortcuts: from the menu and ?, traps focus, Esc gives focus back; a taken key asks before swapping', async ({ page }) => {
  await open(page);
  // A key pressed outside a field means a real keyboard (a phone only offers Shortcuts then).
  await page.keyboard.press('Shift');
  const menu = page.getByTestId('v3-more-menu');
  await menu.click();
  const opener = page.getByRole('menuitem', { name: 'Keyboard shortcuts' });
  await opener.focus();
  await opener.press('Enter');
  const settings = page.getByTestId('v3-settings');
  const shortcuts = page.getByTestId('v3-shortcuts');
  await expect(shortcuts).toBeVisible();
  await expect(shortcuts.getByText('Go to Add')).toBeVisible();
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="v3-settings"]')))).toBe(true);
  }
  // Place keys do nothing while Settings is open.
  await page.keyboard.press('g');
  expect(await currentPlace(page)).toBe('add');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(menu).toBeFocused();
  // ? opens Shortcuts from the keyboard too.
  await page.keyboard.press('?');
  await expect(shortcuts).toBeVisible();
  // A quick Esc then ? (CI's phone run): the browser hides the dialog and gives focus back at once, but its close event
  // comes a task later. A ? in that gap must still open Settings, and the late close event must not shut it again.
  await page.evaluate(() => {
    const dialog = document.querySelector<HTMLDialogElement>('[data-testid="v3-settings"]')!;
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '?', code: 'Slash', bubbles: true, cancelable: true }));
  });
  await expect(shortcuts).toBeVisible();
  await page.waitForTimeout(300);
  await expect(shortcuts).toBeVisible();

  // Keys on buttons are off by default.
  await expect(page.getByTestId('v3-key-hints')).not.toBeChecked();
  // Keep takes X: X is Set aside's, so it asks first, then swaps (Set aside gets P).
  await shortcuts.getByRole('button', { name: 'Change the key for Keep' }).click();
  await page.keyboard.press('x');
  await expect(shortcuts.getByText('X already does Set aside. Swap them?')).toBeVisible();
  await page.getByTestId('v3-shortcut-swap').click();
  await expect(page.getByTestId('v3-shortcut-photo.keep')).toContainText('X');
  await expect(page.getByTestId('v3-shortcut-photo.keep')).toContainText('Changed');
  await expect(page.getByTestId('v3-shortcut-photo.setAside')).toContainText('P');
  // Search narrows the list; Reset all puts every key back.
  await page.getByTestId('v3-shortcuts-search').fill('set aside');
  await expect(page.getByTestId('v3-shortcut-photo.keep')).toHaveCount(0);
  await page.getByTestId('v3-shortcuts-search').fill('');
  await page.getByTestId('v3-shortcuts-reset').click();
  await expect(page.getByTestId('v3-shortcut-photo.keep')).not.toContainText('Changed');
  await expect(page.getByTestId('v3-shortcut-photo.keep')).toContainText('P');
});

// Owner, 2 Dec 2026: "toast messages should self-hide after 3-5 seconds" (messageQueue.ts: 3 s at least, 5 s at most,
// errors the full 5 s; hovering or focusing a message holds it).
test('messages hide by themselves: information after 3 to 5 s, an error after 5 s, and Dismiss still closes one at once', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page);
  await placeButton(page, 'Edit').click({ force: true });
  const info = page.getByTestId('v3-message').filter({ hasText: 'Add photos first' });
  await expect(info).toBeVisible();
  await page.waitForTimeout(2_000);
  await expect(info).toBeVisible();
  await expect(info).toBeHidden({ timeout: 4_500 });

  await addDrawnPhotos(page, 1, [{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('this is not a picture') }]);
  const error = page.getByTestId('v3-message').filter({ hasText: 'could not be opened' });
  await expect(error).toBeVisible({ timeout: 60_000 });
  await expect(error).toHaveAttribute('data-kind', 'error');
  await expect(error.getByRole('button', { name: /^Dismiss/ })).toBeVisible();
  await page.waitForTimeout(3_000);
  await expect(error).toBeVisible();
  await expect(error).toBeHidden({ timeout: 4_500 });
});

test('Jobs: the list shows Running, then Done (folded); Done names the file that could not be opened; the mark stays until seen', async ({ page }, testInfo) => {
  await open(page);
  await addDrawnPhotos(page, 2, [{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a picture') }]);
  await expect(page.getByTestId('v3-tile').first()).toBeVisible({ timeout: 60_000 });
  // No Jobs tab: the Jobs line (phone) or the Jobs list button in the Jobs bar (computer) carries the Failed mark.
  const phone = testInfo.project.name === 'phone';
  const jobsButton = page.getByTestId(phone ? 'v3-jobs-line' : 'v3-jobs-toggle');
  await expect(jobsButton).toContainText('Failed', { timeout: 60_000 });
  if (phone) {
    await jobsButton.click();
    const sheet = page.getByTestId('v3-jobs-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('v3-jobs-list')).toContainText('Running');
    await expect(sheet.getByTestId('v3-receipt').first()).toBeHidden(); // Done starts folded
    await sheet.getByTestId('v3-jobs-done').locator(':scope > summary').click();
    await expect(sheet.getByTestId('v3-receipt').first()).toContainText('2 read · originals untouched · 1 could not be opened');
    await sheet.getByText(/^\d+ photos$/).first().click();
    await expect(sheet).toContainText('broken.jpg');
    await page.keyboard.press('Escape');
  } else {
    await expect(page.getByTestId('v3-jobs-bar')).toContainText('Import done · 2 read');
    await page.getByTestId('v3-jobs-toggle').click();
    const receipts = page.getByTestId('v3-jobs-list');
    await expect(receipts).toContainText('Running');
    await expect(receipts).not.toContainText('Receipts');
    await expect(receipts.getByTestId('v3-receipt').first()).toBeHidden(); // Done starts folded
    await receipts.getByTestId('v3-jobs-done').locator(':scope > summary').click();
    await expect(receipts.getByTestId('v3-receipt').first()).toContainText('could not be opened');
    await receipts.getByText(/^\d+ photos$/).first().click();
    await expect(receipts).toContainText('broken.jpg');
    await expect(receipts).toContainText('Recent messages');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-jobs-receipts.png` });
  }
  await expect(jobsButton).not.toContainText('Failed');
});

test('reduced motion and calm motion: nothing in the shell has a transition or animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const longest = () => page.evaluate(() => {
    let most = 0;
    for (const element of document.querySelectorAll('.v3-shell, .v3-shell *')) {
      const style = getComputedStyle(element);
      for (const part of `${style.transitionDuration},${style.animationDuration}`.split(',')) most = Math.max(most, parseFloat(part) || 0);
    }
    return most;
  });
  expect(await longest()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (await page.getByTestId('v3-more-menu').count()) await page.getByTestId('v3-more-menu').click(); // phone: the ⋯ menu
  await page.getByTestId('v3-settings-button').first().click();
  await openV3SettingsTab(page, 'appearance');
  await page.getByTestId('v3-calm-motion').check();
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-calm-motion', 'true');
  await page.keyboard.press('Escape');
  expect(await longest()).toBe(0);
});

/** Two drawn photos, every one measured, then Edit my best: the Edit place with its panel. */
async function openEditPlace(page: Page) {
  const errors = await open(page);
  await addDrawnPhotos(page, 2);
  await expect(page.getByTestId('v3-tile')).toHaveCount(2, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 2 picks\b/ }).click({ timeout: 60_000 });
  await expect.poll(() => currentPlace(page)).toBe('edit');
  await expect(page.getByTestId('v3-edit-canvas')).toBeVisible({ timeout: 60_000 });
  return errors;
}

/** Ctrl+Shift+D from outside any field. */
async function cycleDock(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+Shift+D');
}

test('docking (V2 behaviour): the Edit panel docks right, left, floats and collapses with Ctrl+Shift+D, remembered per screen size', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'phones never float: the panel is the sheet');
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await openEditPlace(page);
  const panel = page.getByTestId('v3-dock-panel');
  const photo = page.getByTestId('v3-edit-canvas');
  await expect(panel).toHaveAttribute('data-dock', 'right');
  expect((await panel.boundingBox())!.x).toBeGreaterThan((await photo.boundingBox())!.x);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-dock-right.png` });

  await cycleDock(page);
  await expect(panel).toHaveAttribute('data-dock', 'left');
  expect((await panel.boundingBox())!.x).toBeLessThan((await photo.boundingBox())!.x);
  // No message for docking (owner, 3 Dec 2026): the panel moving is the answer.
  await expect(page.getByTestId('v3-message').filter({ hasText: /^Panel (docked|floating|collapsed)/ })).toHaveCount(0);

  // V2: a docked panel's header is not a drag handle; dragging it leaves the panel docked.
  const dockedHead = (await panel.locator('.v3-dock-title').boundingBox())!;
  await page.mouse.move(dockedHead.x + 10, dockedHead.y + 10);
  await page.mouse.down();
  await page.mouse.move(dockedHead.x + 300, dockedHead.y + 120, { steps: 6 });
  await page.mouse.up();
  await expect(panel).toHaveAttribute('data-dock', 'left');

  // Float: placed where V2 places it (12 px into the work area, right of the 72 px rail, and 88 px down).
  await cycleDock(page);
  await expect(panel).toHaveAttribute('data-dock', 'float');
  const placed = (await panel.boundingBox())!;
  expect(Math.round(placed.x)).toBe(64 + 12); // the 64 px rail with a mouse (density round 2)
  expect(Math.round(placed.y)).toBe(88);
  // The grip's arrow keys move it (16 px, 64 px with Shift).
  await page.getByTestId('v3-dock-grip').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowDown');
  const after = (await panel.boundingBox())!;
  expect(Math.round(after.x)).toBe(Math.round(placed.x) + 16);
  expect(Math.round(after.y)).toBe(Math.round(placed.y) + 64);
  // Dragged by the header, it stays inside the window (V2: 12 px from the side, 58 px from the top).
  const head = panel.locator('.v3-dock-title');
  const headBox = (await head.boundingBox())!;
  await page.mouse.move(headBox.x + 10, headBox.y + 10);
  await page.mouse.down();
  await page.mouse.move(-400, -400, { steps: 4 });
  await page.mouse.up();
  const dragged = (await panel.boundingBox())!;
  expect(Math.round(dragged.x)).toBe(12);
  expect(Math.round(dragged.y)).toBe(58);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-dock-float.png` });

  // Collapsed: the photo gets the whole width, one button brings the panel back.
  await cycleDock(page);
  await expect(page.getByTestId('v3-dock-show')).toBeVisible();
  await expect(panel).toHaveCount(0);
  // Remembered: leaving Edit and coming back keeps it collapsed; a wide screen keeps its own choice (docked right).
  await places(page).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => currentPlace(page)).toBe('share');
  await places(page).getByRole('button', { name: /^Edit/ }).click();
  await expect(page.getByTestId('v3-dock-show')).toBeVisible();
  await page.setViewportSize({ width: 1800, height: 1000 });
  await expect(panel).toHaveAttribute('data-dock', 'right');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId('v3-dock-show')).toBeVisible();
  await page.getByTestId('v3-dock-show').click();
  await expect(panel).toHaveAttribute('data-dock', 'right');

  // The same places from the panel's "…" menu, as ticked menu items; Esc closes it and gives focus back.
  await page.getByTestId('v3-dock-menu').click();
  await expect(page.getByTestId('v3-dock-right')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-dock-menu-list')).toHaveCount(0);
  await expect(page.getByTestId('v3-dock-menu')).toBeFocused();
  await page.getByTestId('v3-dock-menu').click();
  await page.getByTestId('v3-dock-left').click();
  await expect(panel).toHaveAttribute('data-dock', 'left');
  expect(errors).toEqual([]);
});

test('docking on a phone: the Edit panel is the sheet under the photo and never floats', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout');
  await openEditPlace(page);
  await expect(page.locator('.v3-dock')).toHaveAttribute('data-dock', 'sheet');
  await cycleDock(page);
  await expect(page.locator('.v3-dock')).toHaveAttribute('data-dock', 'sheet');
  await expect(page.getByTestId('v3-dock-menu')).toHaveCount(0);
});

test('Controls: a dial turns the slider in use (one Undo step per turn) and its press goes back to Auto; a button can be learnt', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'macro pads and dials are checked on the computer layout');
  await openEditPlace(page);
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  const slider = page.getByTestId('v3-adj-exposure').locator('input[type="range"]');
  const auto = Number(await slider.getAttribute('data-auto-value'));
  await slider.focus();
  // The default dial keys: F19 turned left, F20 turned right, F21 pressed (Settings › Controls). Pads send these keys
  // through the system keyboard; Playwright's keyboard has no F13 to F24, so they are sent through Chromium's input.
  const cdp = await page.context().newCDPSession(page);
  const padKey = async (n: number) => {
    for (const type of ['rawKeyDown', 'keyUp'] as const) {
      await cdp.send('Input.dispatchKeyEvent', { type, key: `F${n}`, code: `F${n}`, windowsVirtualKeyCode: 111 + n, nativeVirtualKeyCode: 111 + n });
    }
  };
  // A turn of a real dial is clicks that arrive one after another, queued by the system: the dial never waits for the
  // app. So the three clicks are sent together, without waiting for each to be handled. Awaiting each one (as before)
  // let a busy test machine space them 0.6 to 1.4 s apart, longer than the dial's rest (DIAL_COMMIT_MS, 450 ms), so
  // the turn became two Undo steps and the second Undo below stopped one step short (1.95 against 1.9).
  const turnDial = (n: number, clicks: number) => Promise.all(Array.from({ length: clicks }, () => ['rawKeyDown', 'keyUp'] as const)
    .flat().map((type) => cdp.send('Input.dispatchKeyEvent', { type, key: `F${n}`, code: `F${n}`, windowsVirtualKeyCode: 111 + n, nativeVirtualKeyCode: 111 + n })));
  const value = async () => Number(await slider.inputValue());
  const turn = 3 * Number(await slider.getAttribute('step'));
  const render = page.getByTestId('v3-render-state');
  const beforeTurn = await render.getAttribute('data-seq');
  await turnDial(20, 3);
  await expect.poll(value).toBeCloseTo(auto + turn, 2);
  // The slider moves immediately as a draft. Separate the reset from the committed turn, not its first draft input.
  await expect(render).not.toHaveAttribute('data-seq', beforeTurn!);
  await expect(render).toHaveAttribute('data-render', 'exact');
  await page.waitForTimeout(800); // the engine joins committed changes to one control within 0.7 s
  await padKey(21);
  await expect.poll(value).toBeCloseTo(auto, 2);
  // One Undo step per turn: Undo takes back the press, then the whole turn.
  await page.waitForTimeout(800);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+z');
  await expect.poll(value).toBeCloseTo(auto + turn, 2);
  await page.keyboard.press('Control+z');
  await expect.poll(value).toBeCloseTo(auto, 2);

  await openV3SettingsTab(page, 'peripherals');
  const controls = page.getByTestId('v3-controls');
  await controls.getByRole('button', { name: 'Learn: Button 1' }).click();
  await expect(controls.getByText('Press the button on your device now')).toBeVisible();
  await page.keyboard.press('F2');
  await cdp.detach();
  await expect(controls.getByRole('row', { name: /Button 1/ })).toContainText('F2');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-settings-controls.png` });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-message').filter({ hasText: 'Button 1 now sends F2.' })).toBeVisible();
});

test('pencil: a pen press is recognised, the shell switches to 48 px targets, and Settings says what was last used', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the pen is driven through the desktop browser');
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  for (const type of ['mousePressed', 'mouseReleased'] as const) {
    await cdp.send('Input.dispatchMouseEvent', { type, x: 600, y: 400, button: 'left', clickCount: 1, pointerType: 'pen', force: 0.6 });
  }
  await cdp.detach();
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-input', 'pen');
  const settings = page.getByTestId('v3-more-menu');
  expect((await settings.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await page.keyboard.press('Control+Comma'); // a mouse click would make the mouse the last input
  await page.getByTestId('v3-settings-tab-account').focus();
  // Down the tab list by keys to Peripherals: which tabs come between depends on the device (Files, Auto Correct).
  const peripherals = page.getByTestId('v3-settings-tab-peripherals');
  for (let i = 0; i < 8 && (await peripherals.getAttribute('aria-selected')) !== 'true'; i += 1) await page.keyboard.press('ArrowDown');
  await expect(peripherals).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('v3-controls')).toContainText('Last input: pencil or stylus');
});

test('Settings: left-handed puts the places on the right; theme and text size apply at once', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the rail is the computer layout');
  await open(page);
  await openV3SettingsTab(page, 'appearance');
  await page.getByTestId('v3-left-handed').check();
  await page.getByRole('radio', { name: 'Dark' }).check();
  await page.getByRole('radio', { name: '200%' }).check();
  await page.keyboard.press('Escape');
  const shell = page.locator('.v3-shell');
  await expect(shell).toHaveAttribute('data-hand', 'left');
  await expect(shell).toHaveAttribute('data-v2-theme', 'dark');
  expect((await page.locator('.v3-rail').boundingBox())!.x).toBeGreaterThan((await page.locator('#v3-main').boundingBox())!.x);
  // 12 px on a computer with a mouse (density round 2, owner 1 Dec) at 200%.
  expect(await shell.evaluate((el) => getComputedStyle(el).fontSize)).toBe('24px');
  // Kept in this browser.
  await page.reload();
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-hand', 'left', { timeout: 30_000 });
});

test.describe('tablets', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('held sideways: the computer layout with 48 px targets; held upright: the rail stays (Edit uses the sheet)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'tablet sizes are set here');
    await page.setViewportSize({ width: 1180, height: 820 });
    await open(page);
    const shell = page.locator('.v3-shell');
    await expect(shell).toHaveAttribute('data-layout', 'tablet');
    await expect(page.locator('.v3-rail')).toBeVisible();
    for (const button of await page.locator('.v3-rail-button:visible').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/tablet-landscape-add.png` });
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(shell).toHaveAttribute('data-layout', 'tablet');
    await expect(page.locator('.v3-rail')).toBeVisible();
    await expect(page.getByTestId('v3-tabbar')).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/tablet-portrait-add.png` });
  });
});

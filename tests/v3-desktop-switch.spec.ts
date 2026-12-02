import { expect, test, type Page } from '@playwright/test';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';
import { mockDesktopBridge } from './desktopBridgeMock';
import { openEdit } from './v3-edit-helpers';

/**
 * Settings → Preview features → Open InFlight V3 (preview `kestrel.preview.v3-desktop.v1`, off by default), in the
 * desktop app (the Tauri bridge is mocked): switching it on opens V3 in the same window, V3 listens to the native menu
 * through its adapter (src/providers/v3MenuBridge.ts), and Back to InFlight V2 returns to V2 with the switch off.
 */
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the V2 phone layout has no Settings button in the top bar');
});

const openPreviews = async (page: Page) => {
  await page.goto('/?v2&stub=1');
  await page.locator('.inflight-v2').getByRole('button', { name: 'Settings', exact: true }).first().click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: 'Preview features' }).click();
  return settings.getByTestId('preview-features');
};

/** Keeps each bridge call's arguments and each callback, so the test can send a native menu choice to the page. */
const recordBridge = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as Record<string, any>;
  const bridge = w.__TAURI_INTERNALS__;
  w.__invokes = [] as [string, unknown][];
  w.__callbacks = new Map<number, (value: unknown) => void>();
  const transform = bridge.transformCallback.bind(bridge);
  bridge.transformCallback = (callback: (value: unknown) => void, once?: boolean) => { const id = transform(callback, once); w.__callbacks.set(id, callback); return id; };
  const invoke = bridge.invoke.bind(bridge);
  bridge.invoke = (cmd: string, args: unknown, options: unknown) => { w.__invokes.push([cmd, args]); return invoke(cmd, args, options); };
});

const sendMenu = (page: Page, id: string) => page.evaluate((payload) => {
  const w = window as unknown as Record<string, any>;
  const listens = (w.__invokes as [string, any][]).filter(([cmd, args]) => cmd === 'plugin:event|listen' && args?.event === 'menu');
  for (const [, args] of listens) w.__callbacks.get(args.handler)?.({ event: 'menu', id: 1, payload });
  return listens.length;
}, id);

// InFlight is V3 only (#2170): the app opens V3 itself, so V2's Open InFlight V3 switch no longer exists in any build these specs run.
test.skip('Open InFlight V3: off by default, on opens V3 with the native menu, Back to InFlight V2 returns and switches it off', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockDesktopBridge(page, []);
  await recordBridge(page);

  const panel = await openPreviews(page);
  const open = panel.getByRole('switch', { name: 'Open InFlight V3' });
  await expect(open).toHaveAttribute('aria-checked', 'false');
  await expect(open).toHaveText('Off');

  await open.click();
  await page.waitForURL((url) => url.pathname === '/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('kestrel.preview.v3-desktop.v1'))).toBe('1');

  // The native menu reaches V3: V3 greys out what the screen cannot do (no photos yet: no Keep, no filmstrip), and
  // Help > Keyboard shortcuts opens V3's key sheet. Only changed items are sent, so the menu's state is every call in turn.
  await expect.poll(() => page.evaluate(() => {
    const calls = ((window as any).__invokes as [string, any][]).filter(([cmd]) => cmd === 'menu_set_enabled');
    return calls.length ? Object.fromEntries(calls.flatMap(([, args]) => args.items)) : null;
  })).toMatchObject({ 'photo-keep': false, export: true, filmstrip: false });
  // A greyed-out item does nothing if it arrives anyway.
  await expect.poll(() => sendMenu(page, 'filmstrip')).toBe(1);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await sendMenu(page, 'help-shortcuts');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // The browser's own right-click menu is not shown in the app, as in V2.
  expect(await page.evaluate(() => {
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  })).toBe(true);

  await page.getByRole('button', { name: 'Back to InFlight V2' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.locator('.inflight-v2').first()).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('kestrel.preview.v3-desktop.v1'))).toBeNull();
  const again = await openPreviews(page);
  await expect(again.getByRole('switch', { name: 'Open InFlight V3' })).toHaveAttribute('aria-checked', 'false');
  expect(errors, 'no uncaught page errors').toEqual([]);
});

test('a native menu choice still works while a slider has the focus (Photo > Undo last photo change after a drag)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockDesktopBridge(page, []);
  await recordBridge(page);
  await openEdit(page, 2);
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  const slider = page.getByTestId('v3-adj-exposure').locator('input[type="range"]');
  const auto = Number(await slider.getAttribute('data-auto-value'));
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).toHaveValue('5');
  // The slider keeps the focus after the change, as it does after a drag; a menu choice is not typing in it.
  await expect(slider).toBeFocused();
  expect(await sendMenu(page, 'photo-undo')).toBe(1);
  await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(auto, 1);
  expect(errors, 'no uncaught page errors').toEqual([]);
});

test('V3 opened on its own (not from V2) shows no Back to InFlight V2', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Back to InFlight V2' })).toHaveCount(0);
});

// InFlight is V3 only (#2170): there is no V2 to start in, so the switch this checked is gone.
test.skip('with Open InFlight V3 on, the desktop app starts in V3 after a restart; a browser tab and the switch off stay in V2', async ({ page, context }) => {
  // Switch on, desktop app: the start page goes straight to V3, with the way back.
  await mockDesktopBridge(page, []);
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('kestrel.preview.v3-desktop.v1', '1'); sessionStorage.setItem('seeded', '1'); } });
  await page.goto('/?v2&stub=1');
  await page.waitForURL((url) => url.pathname === '/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  // Back to InFlight V2 switches it off, so V2 stays (no bounce back to V3).
  await page.getByRole('button', { name: 'Back to InFlight V2' }).click();
  await page.waitForURL((url) => url.pathname === '/');
  await expect(page.locator('.inflight-v2').first()).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe('/');

  // A browser tab with the switch on keeps V2 at start.
  const tab = await context.newPage();
  await tab.addInitScript(() => localStorage.setItem('kestrel.preview.v3-desktop.v1', '1'));
  await tab.goto('/?v2&stub=1');
  await expect(tab.locator('.inflight-v2').first()).toBeVisible({ timeout: 30_000 });
  expect(new URL(tab.url()).pathname).toBe('/');
});

test('V3 Settings shows Build information: commit, build time and kind of build', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openV3SettingsTab(page, 'account'); // Build information is at the foot of Settings › Account
  const build = page.getByTestId('v3-build-information');
  await expect(build.getByRole('heading', { name: 'Build information' })).toBeVisible();
  await expect(build.getByTestId('v3-build-revision')).toHaveText(/^([0-9a-f]{7,12}|Unavailable)$/);
  await expect(build.getByTestId('v3-build-time')).toHaveText(/^(\d{4}-\d\d-\d\dT[\d:.]+Z|Unavailable)$/);
  await expect(build.getByTestId('v3-build-kind')).toHaveText(/^(Release \(optimised\)|Test build, not a release|Debug build \(slow, not for everyday use\))$/);
});

test('V3 Settings › Graphics processor stays hidden unless the gpu-finish flag is on (it is not wired yet)', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openV3SettingsTab(page, 'account');
  await expect(page.getByTestId('v3-build-information')).toBeVisible();
  await openV3SettingsTab(page, 'appearance'); // the graphics choice would be here, under Appearance
  await expect(page.getByTestId('v3-graphics')).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('kestrel.flag.gpu-finish', '1'));
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openV3SettingsTab(page, 'appearance');
  await expect(page.getByTestId('v3-graphics').getByRole('heading', { name: 'Graphics processor' })).toBeVisible();
});

test('a slider change and Photo > Undo in one slow frame: the slider shows the undone value (frames held ~200 ms)', async ({ page }) => {
  // The engine tells the screen at most once per animation frame. A slow frame (a busy computer) used to fold the slider's
  // step and the Undo into one notice, so the slider's value never changed and it kept showing the undone 5.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback: FrameRequestCallback) => raf(() => setTimeout(() => raf(callback), 200));
  });
  await mockDesktopBridge(page, []);
  await recordBridge(page);
  await openEdit(page, 2);
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  const slider = page.getByTestId('v3-adj-exposure').locator('input[type="range"]');
  const auto = Number(await slider.getAttribute('data-auto-value'));
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).toHaveValue('5');
  expect(await sendMenu(page, 'photo-undo')).toBe(1);
  await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(auto, 1);
});

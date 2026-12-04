import { expect, test, type Page } from '@playwright/test';
import { mockDesktopBridge } from './desktopBridgeMock';
import { openEdit } from './v3-edit-helpers';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';

/**
 * InFlight is V3 only (src/core/appEntry.ts): the app's root opens V3, in a browser and in the desktop app (the Tauri
 * bridge is mocked), with no way back to V2 and no redirect. V3 listens to the native menu through its adapter
 * (src/providers/v3MenuBridge.ts).
 */

/** The desktop app's menu and bridge specs run on a computer, as before (the phone has no native menu). */
const computerOnly = () => test.skip(test.info().project.name === 'phone', 'the native menu is on a computer');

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

test('the app opens InFlight V3 at its root in a browser, with no V2, no redirect and no way back to V2', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const loaded: string[] = [];
  page.on('request', (request) => loaded.push(request.url()));
  // Someone who had switched on V2's old Open InFlight V3 preview: the root opens V3 straight away all the same.
  await page.addInitScript(() => localStorage.setItem('kestrel.preview.v3-desktop.v1', '1'));
  await page.goto('/');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  expect(new URL(page.url()).pathname).toBe('/');
  expect(loaded.filter((url) => /V2Root|\/src\/main\.tsx/.test(url)), 'V2\'s workspace is never loaded').toEqual([]);
  await expect(page.getByRole('button', { name: /InFlight V2/ })).toHaveCount(0);
  await expect(page).toHaveTitle('InFlight — Local-First Photo Culling');
  expect(errors, 'no uncaught page errors').toEqual([]);
});

test('the old /v3.html link opens the same V3', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /InFlight V2/ })).toHaveCount(0);
});

test('in the desktop app the root opens V3 with the native menu wired to V3', async ({ page }) => {
  computerOnly();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockDesktopBridge(page, []);
  await recordBridge(page);
  await page.goto('/');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  // Apply each update in order, as the native menu does: unchanged items are not sent again.
  await expect.poll(() => page.evaluate(() => {
    const updates = ((window as any).__invokes as [string, { items: [string, boolean][] }][]).filter(([cmd]) => cmd === 'menu_set_enabled');
    return Object.fromEntries(updates.flatMap(([, args]) => args.items));
  })).toMatchObject({ add: true, export: true, 'help-shortcuts': true, 'photo-keep': false, filmstrip: false });
  await expect.poll(() => sendMenu(page, 'xmp-save')).toBe(1);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await sendMenu(page, 'add');
  await expect.poll(() => page.evaluate(() => ((window as any).__invokes as [string, unknown][]).filter(([cmd]) => cmd === 'plugin:dialog|open').length)).toBe(1);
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

  expect(new URL(page.url()).pathname).toBe('/');
  expect(errors, 'no uncaught page errors').toEqual([]);
});

test('a native menu choice still works while a slider has the focus (Photo > Undo last photo change after a drag)', async ({ page }) => {
  computerOnly();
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

test('V3 Settings shows Build information: commit, build time and kind of build', async ({ page }) => {
  computerOnly();
  await page.goto('/');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openV3Settings(page);
  await openV3SettingsTab(page, 'about');
  const build = page.getByTestId('v3-build-information');
  await expect(build.getByRole('heading', { name: 'Build information' })).toBeVisible();
  await expect(build.getByTestId('v3-build-revision')).toHaveText(/^([0-9a-f]{7,12}|Unavailable)$/);
  await expect(build.getByTestId('v3-build-time')).toHaveText(/^(\d{4}-\d\d-\d\dT[\d:.]+Z|Unavailable)$/);
  await expect(build.getByTestId('v3-build-kind')).toHaveText(/^(Release \(optimised\)|Test build, not a release|Debug build \(slow, not for everyday use\))$/);
});

test('a slider change and Photo > Undo in one slow frame: the slider shows the undone value (frames held ~200 ms)', async ({ page }) => {
  computerOnly();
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

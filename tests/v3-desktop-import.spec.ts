import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { copyFile, mkdir } from 'node:fs/promises';
import { mockDesktopBridge } from './desktopBridgeMock';

const good = resolve('tests/fixtures/exif-photo.jpg');
const unavailable = resolve('tests/fixtures/unavailable.jpg');

test.describe('V3 desktop Add photos', () => {
  test.skip(({ isMobile }) => !!isMobile, 'Exercises the desktop file picker bridge.');

  test('keeps a readable photo when another selected original cannot be read', async ({ page }) => {
    await mockDesktopBridge(page, [unavailable, good]);
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible();
    await page.getByRole('button', { name: /^Add photos/ }).first().click();
    await expect(page.getByTestId('v3-message').filter({ hasText: 'unavailable.jpg' })).toContainText('Could not read these files');
    await expect(page.getByTestId('v3-tile')).toHaveCount(1);
    await expect(page.getByTestId('v3-tile')).toHaveAttribute('aria-label', /^exif-photo\.jpg,/);
  });

  test('names unreadable files when the whole selection is unavailable and permits retry', async ({ page }) => {
    let selected = [unavailable];
    await mockDesktopBridge(page, [unavailable, good], { dialog: () => selected });
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible();
    const add = page.getByRole('button', { name: /^Add photos/ }).first();
    await add.click();
    await expect(page.getByTestId('v3-message').filter({ hasText: 'unavailable.jpg' })).toBeVisible();
    await expect(page.getByTestId('v3-tile')).toHaveCount(0);
    selected = [good];
    await add.click();
    await expect(page.getByTestId('v3-tile')).toHaveCount(1);
  });

  test('a second Add press cannot interrupt a folder that is still listing', async ({ page }, testInfo) => {
    const folder = testInfo.outputPath('shoot');
    const photo = resolve(folder, 'original.jpg');
    await mkdir(folder, { recursive: true });
    await copyFile(good, photo);
    let dialogs = 0;
    await mockDesktopBridge(page, [photo], {
      roots: [folder], dialog: () => ++dialogs === 1 ? folder : null,
    });
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible();
    // Delay the first disk read, rather than the system picker: the app is usable again while the folder is listed.
    await page.evaluate(() => {
      const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> }; finishListing?: () => void };
      const bridge = w.__TAURI_INTERNALS__;
      const invoke = bridge.invoke.bind(bridge);
      bridge.invoke = async (command, args) => {
        if (command === 'plugin:fs|read_dir') await new Promise<void>((resolve) => { w.finishListing = resolve; });
        return invoke(command, args);
      };
    });
    await page.getByTestId('v3-add-folder').click();
    await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { finishListing?: () => void }).finishListing))).toBe(true);
    const jobs = page.getByTestId('v3-jobs-toggle');
    await jobs.click();
    const listing = page.getByTestId('v3-running-job').filter({ hasText: 'Finding your photos' });
    await expect(listing).toBeVisible();
    await jobs.click();
    await page.getByRole('button', { name: /^Add photos/ }).first().click();
    await jobs.click();
    await expect(listing).toBeVisible({ timeout: 2000 });
    expect(dialogs).toBe(1);
    await jobs.click();
    await page.evaluate(() => (window as unknown as { finishListing: () => void }).finishListing());
    await expect(page.getByTestId('v3-tile')).toHaveCount(1);
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Add/ }).click();
    const add = page.getByTestId('v3-add-photos');
    await add.click();
    await expect.poll(() => dialogs).toBe(2);
    // A dismissed picker must not leave Add stuck.
    await add.click();
    await expect.poll(() => dialogs).toBe(3);
  });
});

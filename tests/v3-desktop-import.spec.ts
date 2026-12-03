import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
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
});

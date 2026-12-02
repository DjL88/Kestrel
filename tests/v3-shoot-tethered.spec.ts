import { expect, test, type Page } from '@playwright/test';

/**
 * Add › Shoot tethered, with a watched folder (the source a browser can use; USB and camera Wi-Fi need the desktop app
 * and a camera, and are proven by the owner's hardware script, docs/TETHER-HARDWARE-TEST.md). The folder is a stand-in
 * the page is given in place of the system folder picker: frames are "shot" into it while the test runs. Each must
 * land in Choose like any import, the newest one shown, while Jobs says the shoot's state in words; Stop leaves a
 * receipt. Nothing is written to the folder (the stand-in has no way to be written to). Synthetic pictures only.
 */

async function standInFolder(page: Page) {
  await page.addInitScript(() => {
    const files = new Map<string, File>();
    const fileHandle = (file: File) => ({ kind: 'file', name: file.name, getFile: async () => file });
    const folder = {
      kind: 'directory',
      name: 'Studio tether',
      async *values() { for (const file of files.values()) yield fileHandle(file); },
    };
    (window as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = async () => folder;
    (window as unknown as { shoot: (name: string, colour: string, at: number) => Promise<void> }).shoot = async (name, colour, at) => {
      const canvas = document.createElement('canvas');
      canvas.width = 600; canvas.height = 400;
      const g = canvas.getContext('2d')!;
      g.fillStyle = colour; g.fillRect(0, 0, 600, 400);
      g.fillStyle = '#e8d8b0'; g.beginPath(); g.arc(300, 200, 90, 0, Math.PI * 2); g.fill();
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
      files.set(name, new File([blob], name, { type: 'image/jpeg', lastModified: at }));
    };
  });
}

/** Settings: on a phone it is in the top bar's ⋯ menu, on a computer in the rail. */
async function openSettings(page: Page) {
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  } else {
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
}

const shoot = (page: Page, name: string, colour: string, at: number) =>
  page.evaluate(([n, c, t]) => (window as unknown as { shoot: (n: string, c: string, t: number) => Promise<void> }).shoot(n, c, t), [name, colour, at] as const);

test('Shoot tethered from a watched folder: frames land in Choose, the newest is shown, Jobs says the state, Stop leaves a receipt', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'A browser on a phone cannot keep a folder open; the card is not offered there.');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await standInFolder(page);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  // Off by default (outside the desktop release gate): Add is exactly as before until Settings switches it on.
  await expect(page.getByTestId('v3-add-photos')).toBeVisible();
  await expect(page.getByTestId('v3-tether')).toHaveCount(0);
  await openSettings(page);
  // Settings › Peripherals: a tethered camera is a device (computer and tablet).
  await page.getByTestId('v3-settings-tab-peripherals').click();
  const setting = page.getByTestId('v3-tether-setting');
  await expect(setting).not.toBeChecked();
  await setting.check();
  await page.keyboard.press('Escape');
  // On: the card says plainly that no camera has proven it yet.
  const card = page.getByTestId('v3-tether');
  await expect(card).toContainText('Shoot tethered');
  await expect(card).toContainText('not verified on a camera yet');
  // A browser offers only the folder: USB, the camera's Wi-Fi link and camera Wi-Fi (FTP) need the desktop app.
  await expect(page.getByTestId('v3-tether-source-folder')).toBeChecked();
  await expect(page.getByTestId('v3-tether-source-usb')).toHaveCount(0);
  await expect(page.getByTestId('v3-tether-source-ftp')).toHaveCount(0);
  await expect(page.getByTestId('v3-tether-source-wifi')).toHaveCount(0);

  await page.getByTestId('v3-tether-start').click();
  await expect(page.getByTestId('v3-tether-state')).toContainText('Watching the folder');
  await expect(page.getByTestId('v3-job').filter({ hasText: 'Shoot tethered · Studio tether' })).toContainText('Live');

  // The first frame arrives: once it has stopped growing it is imported, Choose opens, and it is shown large.
  await shoot(page, 'TETHER_0001.jpg', '#2b4a6f', 1_000);
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('v3-choose')).toHaveClass(/is-large/);
  await expect(page.getByTestId('v3-choose')).toContainText('TETHER_0001.jpg');

  // The next frame: Choose moves on to it, because the person is on the newest one.
  await shoot(page, 'TETHER_0002.jpg', '#1f3b2a', 2_000);
  await expect(page.getByTestId('v3-choose')).toContainText('TETHER_0002.jpg', { timeout: 20_000 });
  await expect(page.getByTestId('v3-job').filter({ hasText: 'Shoot tethered' })).toContainText('Frames: 2');

  // Stop from Jobs: the shoot ends with a receipt saying how many frames arrived.
  await page.getByTestId('v3-jobs-toggle').click();
  await page.getByTestId('v3-running-job').filter({ hasText: 'Shoot tethered' }).getByTestId('v3-job-stop').click();
  await expect(page.getByTestId('v3-job').filter({ hasText: 'Shoot tethered' })).toHaveCount(0);
  await page.getByTestId('v3-jobs-done').locator('summary').click();
  await expect(page.getByTestId('v3-receipt').filter({ hasText: 'Shoot tethered ended' })).toContainText('Frames: 2');

  // A frame that arrives after Stop is not imported.
  await shoot(page, 'TETHER_0003.jpg', '#5a3a2a', 3_000);
  await page.waitForTimeout(5_000);
  await expect(page.getByTestId('v3-choose')).not.toContainText('TETHER_0003.jpg');
  expect(errors).toEqual([]);
});

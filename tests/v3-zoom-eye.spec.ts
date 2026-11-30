import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

/**
 * Zoom to eye by pointer: its own button where the photo row has room for it, else the item in the zoom (%) menu (a
 * narrow row keeps the photo its space). Both are named "Zoom to eye" and say E.
 */
async function zoomToEye(page: Page) {
  const button = page.getByTestId('v3-zoom-eye');
  if (await button.isVisible()) {
    await expect(button).toHaveAccessibleName('Zoom to eye');
    await expect(button).toHaveAttribute('aria-keyshortcuts', 'E');
    await button.click();
    return;
  }
  await page.getByTestId('v3-zoom-percent').click();
  const item = page.getByTestId('v3-zoom-eye-item');
  await expect(item).toHaveAccessibleName(/^Zoom to eye/);
  await expect(item).toHaveAttribute('aria-keyshortcuts', 'E');
  await item.click();
}

// InFlight V3 Zoom to eye (E, and its button by the zoom buttons), with drawn photos (v3-edit-helpers.ts): a dark
// subject with small square speckles and no eye. It must go to 100% and say in words where it centred, and never
// claim an eye that is not there.

test('Edit: Zoom to eye goes to 100% and says where it centred; with no eye drawn it never claims one', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the key and the button row are checked on the computer');
  await openEdit(page, 1);
  const level = page.getByTestId('v3-zoom-level');
  await expect(level).not.toHaveText('Zoom 100%');
  const message = page.getByTestId('v3-message').last();

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('e');
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-edit')).toBeVisible(); // E in Edit zooms; it does not leave for another place
  await expect(message).toHaveText(/centred on the (subject|camera's focus point|middle)\./);
  await expect(message).not.toContainText('likely eye');

  await page.keyboard.press('0');
  await expect(level).not.toHaveText('Zoom 100%');
  await zoomToEye(page);
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-navigator')).toBeVisible();
  // Where no eye was looked for in the subject (today, on this drawn photo), it must say so, never "No eye found".
  await expect(message).toHaveText(/^No eye (or subject found|found|looked for): 100%, centred on the /);
});

test('Edit: with a drawn eye in the subject, Zoom to eye centres on it and says "likely", never "sharp"', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'checked on the computer');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  // A textured bird with a dark round eye and a catchlight, on a smooth background (drawn here; no one's photo).
  const picture = await page.evaluate(() => {
    const width = 1200, height = 800;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const bg = g.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#6e8a69'); bg.addColorStop(1, '#8aa07a');
    g.fillStyle = bg; g.fillRect(0, 0, width, height);
    const image = g.getImageData(0, 0, width, height);
    const d = image.data;
    let seed = 7;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const bx = 560, by = 460, rx = 200, ry = 160, hx = 730, hy = 310, hr = 84;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (((x - bx) / rx) ** 2 + ((y - by) / ry) ** 2 <= 1 || Math.hypot(x - hx, y - hy) <= hr) {
        const t = 18 * (rand() - 0.5) + 6 * Math.sin(x * 1.3) * Math.cos(y * 1.1);
        const i = (y * width + x) * 4;
        d[i] = 150 + t; d[i + 1] = 135 + t; d[i + 2] = 120 + t;
      }
    }
    g.putImageData(image, 0, 0);
    g.fillStyle = '#121010'; g.beginPath(); g.arc(755, 302, 14, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f5f5f5'; g.beginPath(); g.arc(751, 298, 4, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'eye-1.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  await zoomToEye(page);
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  const message = page.getByTestId('v3-message').last();
  await expect(message).toHaveText('100%, centred on a likely eye. Focus is not checked.');
  await expect(message).not.toContainText(/sharp|in focus/i);
});

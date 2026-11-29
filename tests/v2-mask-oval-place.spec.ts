import { expect, test, type Page } from '@playwright/test';

// Owner, 29 Nov 2026: a new oval started very big (their use case is a small oval over a bird's eye), and when zoomed in it
// appeared in the middle of the whole photo, off screen. A new oval starts small, where the person points or in the middle of
// what is on screen, and can be drawn by dragging. (Synthetic picture only.)
test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'Mouse drags and Ctrl+wheel zoom.'); });

async function openPhoto(page: Page) {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel(/name/i).first().fill('Oval placement check');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#505050'; ctx.fillRect(0, 0, 1200, 800);
    return c.toDataURL('image/png').split(',')[1];
  });
  const chooser = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: /^Import/ }).first().click();
  await (await chooser).setFiles([{ name: 'place.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') }]);
  const frame = root.getByTestId('canvas-frame');
  await expect(frame.locator('img').first()).toBeVisible({ timeout: 30000 });
  await root.getByRole('button', { name: 'Masks', exact: true }).first().click();
  return { root, frame };
}

const value = async (root: ReturnType<Page['locator']>, field: string) => Number(await root.getByTestId(`v2-mask-geometry-${field}`).inputValue());

test('a new oval from the panel starts small, in the middle of the photo at Fit', async ({ page }) => {
  const { root } = await openPhoto(page);
  await root.getByRole('button', { name: 'Oval area', exact: true }).click();
  await expect.poll(() => value(root, 'rx')).toBeGreaterThan(0);
  // About 12% of the shorter side across: a radius well under a tenth of the width (it used to be 0.25).
  expect(await value(root, 'rx')).toBeLessThan(0.08);
  expect(await value(root, 'ry')).toBeLessThan(0.08);
  expect(Math.abs((await value(root, 'cx')) - 0.5)).toBeLessThan(0.02);
  expect(Math.abs((await value(root, 'cy')) - 0.5)).toBeLessThan(0.02);
});

test('zoomed in on a corner, a new oval from the panel is centred on what is on screen', async ({ page }) => {
  const { root, frame } = await openPhoto(page);
  const picture = (await frame.locator('img').first().boundingBox())!;
  // Zoom in with a pinch near the top-right of the photo, so the middle of the photo is no longer on screen.
  const at = { x: picture.x + picture.width * 0.85, y: picture.y + picture.height * 0.2 };
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  for (let step = 0; step < 40; step += 1) await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await page.waitForTimeout(500);
  await root.getByRole('button', { name: 'Oval area', exact: true }).click();
  await expect.poll(() => value(root, 'rx')).toBeGreaterThan(0);
  expect(await value(root, 'cx'), 'to the right of the photo\'s middle').toBeGreaterThan(0.65);
  expect(await value(root, 'cy'), 'above the photo\'s middle').toBeLessThan(0.4);
});

test('Draw oval on photo: a click places a small oval there, a drag draws it at the size wanted, Esc cancels', async ({ page }) => {
  const { root, frame } = await openPhoto(page);
  const picture = (await frame.locator('img').first().boundingBox())!;
  const draw = root.getByTestId('mask-draw-oval');

  await draw.click();
  await expect(root.getByTestId('mask-place-hint')).toBeVisible();
  await expect(frame.getByTestId('place-layer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(frame.getByTestId('place-layer')).toHaveCount(0);

  // A click: a small oval centred on the click (a quarter across, a third down).
  await draw.click();
  await page.mouse.click(picture.x + picture.width * 0.25, picture.y + picture.height * 0.33);
  await expect(frame.getByTestId('place-layer')).toHaveCount(0);
  await expect.poll(() => value(root, 'cx')).toBeGreaterThan(0.2);
  expect(Math.abs((await value(root, 'cx')) - 0.25)).toBeLessThan(0.03);
  expect(Math.abs((await value(root, 'cy')) - 0.33)).toBeLessThan(0.04);
  expect(await value(root, 'rx')).toBeLessThan(0.08);

  // A drag: the oval is the dragged box, a fifth of the width across and a tenth of it down.
  await draw.click();
  const x0 = picture.x + picture.width * 0.6; const y0 = picture.y + picture.height * 0.3;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + picture.width * 0.2, y0 + picture.width * 0.1, { steps: 6 });
  await expect(frame.getByTestId('place-preview')).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await value(root, 'cx')) - 0.7)).toBeLessThan(0.03);
  expect(Math.abs((await value(root, 'rx')) - 0.1)).toBeLessThan(0.02);
  expect(Math.abs((await value(root, 'ry')) - 0.05)).toBeLessThan(0.02);
});

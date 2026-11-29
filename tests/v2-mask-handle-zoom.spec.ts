import { expect, test, type Locator, type Page } from '@playwright/test';

// Owner, 29 Nov 2026: at high zoom the oval's handles stayed huge against the shape, so it could not be placed. The handles
// must stay the same size ON SCREEN at any zoom, with a larger invisible grab area, and the oval must still move and
// resize at 800%. (Synthetic picture only.)
test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'Mouse drags and Ctrl+wheel zoom.'); });

async function openPhoto(page: Page) {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel(/name/i).first().fill('Handle zoom check');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#505050'; ctx.fillRect(0, 0, 1200, 800);
    return c.toDataURL('image/png').split(',')[1];
  });
  const chooser = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: /^Import/ }).first().click();
  await (await chooser).setFiles([{ name: 'handles.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') }]);
  const frame = root.getByTestId('canvas-frame');
  await expect(frame.locator('img').first()).toBeVisible({ timeout: 30000 });
  await root.getByRole('button', { name: 'Masks', exact: true }).first().click();
  await root.getByRole('button', { name: 'Oval area', exact: true }).click();
  await expect(frame.getByTestId('mask-outline')).toBeVisible();
  return { root, frame };
}

const centreOf = async (locator: Locator) => { const b = (await locator.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2, width: b.width, height: b.height }; };

/** Ctrl+wheel over a point, as a touchpad pinch does (negative zooms in). */
async function pinchIn(page: Page, at: { x: number; y: number }, steps: number) {
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  for (let step = 0; step < steps; step += 1) await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await page.waitForTimeout(400);
}

test('oval handles keep their on-screen size at 100% and at 800%, and the oval still drags and resizes', async ({ page }) => {
  const { root, frame } = await openPhoto(page);
  const dot = (name: string) => frame.getByRole('button', { name }).locator('[data-dot]');
  const hit = (name: string) => frame.getByRole('button', { name }).locator('[data-hit]');

  // A small oval, so its handles are close together at the start and its edge stays on screen when zoomed in.
  await root.getByTestId('v2-mask-geometry-rx').fill('0.02');
  await root.getByTestId('v2-mask-geometry-ry').fill('0.02');
  const centreName = 'Move Round area centre';
  const before = await centreOf(dot(centreName));
  const hitBefore = await centreOf(hit(centreName));
  expect(before.width, 'visible handle at Fit').toBeGreaterThan(8);
  expect(before.width).toBeLessThan(15);
  expect(hitBefore.width, 'mouse grab area at Fit').toBeGreaterThanOrEqual(23);

  const zoomBefore = await root.getByTestId('zoom-percent').textContent();
  await pinchIn(page, before, 40);
  expect(await root.getByTestId('zoom-percent').textContent(), 'the picture zoomed').not.toBe(zoomBefore);
  const zoomedShape = frame.getByTestId('mask-outline').locator('ellipse').first();
  expect((await zoomedShape.boundingBox())!.width, 'the oval itself grew on screen').toBeGreaterThan(150);

  const after = await centreOf(dot(centreName));
  expect(Math.abs(after.width - before.width), 'visible handle size is unchanged by zoom').toBeLessThanOrEqual(2);
  expect(Math.abs((await centreOf(hit(centreName))).width - hitBefore.width)).toBeLessThanOrEqual(2);

  // Still draggable: the centre moves the saved oval, and the width handle resizes it, at this zoom.
  const cx = root.getByTestId('v2-mask-geometry-cx');
  const rx = root.getByTestId('v2-mask-geometry-rx');
  const startX = Number(await cx.inputValue());
  await page.mouse.move(after.x, after.y);
  await page.mouse.down();
  await page.mouse.move(after.x + 40, after.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await cx.inputValue())).toBeGreaterThan(startX);

  const width = await centreOf(dot('Resize and rotate Round area width'));
  const startRx = Number(await rx.inputValue());
  await page.mouse.move(width.x, width.y);
  await page.mouse.down();
  await page.mouse.move(width.x + 60, width.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Number(await rx.inputValue())).toBeGreaterThan(startRx);

  // Keyboard: an arrow moves the handle a few SCREEN pixels at this zoom (Shift: five times that). The panel's number
  // rounds to two places, so the handle's own position on screen is read instead.
  const handle = frame.getByRole('button', { name: centreName });
  await handle.focus();
  const x0 = (await centreOf(dot(centreName))).x;
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await centreOf(dot(centreName))).x - x0).toBeGreaterThan(2);
  const plain = (await centreOf(dot(centreName))).x - x0;
  expect(plain, 'a plain arrow step is a few screen pixels').toBeLessThan(8);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => (await centreOf(dot(centreName))).x - x0 - plain).toBeGreaterThan(12);
});

test('a tiny oval keeps move and size handles and drops the height handle', async ({ page }) => {
  const { root, frame } = await openPhoto(page);
  await root.getByTestId('v2-mask-geometry-rx').fill('0.01');
  await root.getByTestId('v2-mask-geometry-ry').fill('0.01');
  await expect(frame.getByRole('button', { name: 'Move Round area centre' })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Resize and rotate Round area width' })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Resize Round area height' })).toHaveCount(0);
});

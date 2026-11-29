import { expect, test, type Page } from '@playwright/test';

// Owner, 29 Nov 2026: an Eye mask beside Oval. It uses the app's existing eye finder (the one behind Zoom to eye; no model is
// added). Found or placed by a click, it is a small feathered oval the person can move, resize and feather, labelled in words,
// and it carries no adjustments of its own. (Synthetic pictures only: how well the finder works on real photographs is not
// tested here.)
test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'Mouse clicks on the canvas.'); });

/** A flat grey picture: the finder has nothing to find, so the honest answer is "no eye". */
async function openPhoto(page: Page, withEye = false) {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel(/name/i).first().fill('Eye mask check');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const image = await page.evaluate((hasEye) => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#6a6a6a'; ctx.fillRect(0, 0, 1200, 800);
    if (hasEye) {
      // A light background, a darker "head" and, in it, one clearly darker round spot: the one distinct dark spot the
      // model-free finder looks for.
      ctx.fillStyle = '#d8dde2'; ctx.fillRect(0, 0, 1200, 800);
      ctx.fillStyle = '#7a6a58'; ctx.beginPath(); ctx.ellipse(680, 300, 300, 230, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0a0a0a'; ctx.beginPath(); ctx.arc(744, 248, 26, 0, Math.PI * 2); ctx.fill();
    }
    return c.toDataURL('image/png').split(',')[1];
  }, withEye);
  const chooser = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: /^Import/ }).first().click();
  await (await chooser).setFiles([{ name: 'eye.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') }]);
  const frame = root.getByTestId('canvas-frame');
  await expect(frame.locator('img').first()).toBeVisible({ timeout: 30000 });
  await root.getByRole('button', { name: 'Masks', exact: true }).first().click();
  return { root, frame };
}

test('with no eye found it says so, lets the person click the eye, and places a small feathered oval with no adjustments', async ({ page }) => {
  const { root, frame } = await openPhoto(page);
  await expect(root.getByTestId('mask-tool-area')).toBeVisible();
  const eye = root.getByTestId('mask-tool-eye');
  await expect(eye).toBeVisible();
  await eye.click();
  // Nothing stands out on a flat picture: plain words, and a way forward.
  await expect(root.getByTestId('mask-eye-none')).toHaveText('No eye found. Click the eye to place one.', { timeout: 60000 });
  await expect(frame.getByTestId('place-layer')).toHaveAttribute('data-mode', 'eye');

  const picture = (await frame.locator('img').first().boundingBox())!;
  await page.mouse.click(picture.x + picture.width * 0.62, picture.y + picture.height * 0.31);
  await expect(frame.getByTestId('place-layer')).toHaveCount(0);

  // The mask is named Eye, says who placed it, and offers the common sliders without moving any of them.
  const note = root.getByTestId('v2-eye-note');
  await expect(note).toContainText('Eye area placed by you');
  await expect(note).toContainText('Exposure, Clarity or Sharpen');
  await expect(note).toContainText('changes nothing by itself');
  const value = async (field: string) => Number(await root.getByTestId(`v2-mask-geometry-${field}`).inputValue());
  expect(Math.abs((await value('cx')) - 0.62)).toBeLessThan(0.03);
  expect(Math.abs((await value('cy')) - 0.31)).toBeLessThan(0.04);
  expect(await value('rx')).toBeLessThan(0.05);
  for (const name of ['Exposure', 'Clarity', 'Sharpen', 'Contrast']) {
    await expect(root.getByRole('slider', { name: `Eye ${name}` })).toHaveValue('0');
  }
  // Under the person's control: it has handles to move and resize, and a feather.
  await expect(frame.getByRole('button', { name: 'Move Eye centre' })).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Resize and rotate Eye width' })).toBeVisible();
});

test('the Eye button works from the keyboard and Esc leaves click-to-place without adding anything', async ({ page }) => {
  const { root, frame } = await openPhoto(page);
  const eye = root.getByTestId('mask-tool-eye');
  await eye.focus();
  await page.keyboard.press('Enter');
  await expect(root.getByTestId('mask-eye-none')).toBeVisible({ timeout: 60000 });
  await page.keyboard.press('Escape');
  await expect(frame.getByTestId('place-layer')).toHaveCount(0);
  await expect(root.getByTestId('v2-eye-note')).toHaveCount(0);
  // The button's own Cancel does the same.
  await eye.click();
  await expect(root.getByTestId('mask-eye-cancel')).toBeVisible({ timeout: 60000 });
  await root.getByTestId('mask-eye-cancel').click();
  await expect(frame.getByTestId('place-layer')).toHaveCount(0);
});

test('with an eye found by the existing finder, the oval sits on it and is labelled as approximate', async ({ page }) => {
  const { root, frame } = await openPhoto(page, true);
  await root.getByTestId('mask-tool-eye').click();
  const note = root.getByTestId('v2-eye-note');
  await expect(note).toContainText('Approximate eye area', { timeout: 60000 });
  await expect(frame.getByTestId('place-layer')).toHaveCount(0);
  const value = async (field: string) => Number(await root.getByTestId(`v2-mask-geometry-${field}`).inputValue());
  // The dark spot was drawn at 0.62 across and 0.31 down.
  expect(Math.abs((await value('cx')) - 0.62)).toBeLessThan(0.05);
  expect(Math.abs((await value('cy')) - 0.31)).toBeLessThan(0.07);
  expect(await value('rx')).toBeLessThan(0.07);
  await expect(root.getByRole('slider', { name: 'Eye Exposure' })).toHaveValue('0');
});

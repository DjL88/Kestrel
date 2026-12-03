import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

async function addOval(page: Page) {
  await page.getByRole('tab', { name: /^Masks/ }).click();
  const menu = page.getByTestId('v3-mask-add-menu');
  if (await menu.count() && await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
  await page.getByTestId('v3-mask-add-oval').click();
}

test('a new manual oval at Fit starts small and centred', async ({ page }) => {
  await openEdit(page, 1);
  await addOval(page);
  await expect(page.getByTestId('v3-oval-width')).toHaveValue('8');
  await expect(page.getByTestId('v3-oval-height')).toHaveValue('6.4');
  await expect(page.getByTestId('v3-oval-centreX')).toHaveValue('50');
  await expect(page.getByTestId('v3-oval-centreY')).toHaveValue('50');
});

test('a new manual oval at panned zoom starts where the photo is visible', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'uses pointer-anchored wheel zoom');
  await openEdit(page, 1);
  const frame = page.getByTestId('v3-edit-canvas');
  const photo = frame.locator('.v3-canvas-content[role="img"]');
  const before = (await photo.boundingBox())!;
  await page.mouse.move(before.x + before.width * 0.86, before.y + before.height * 0.18);
  for (let step = 0; step < 3; step += 1) await page.mouse.wheel(0, -50);
  await expect.poll(async () => (await photo.boundingBox())!.width / before.width).toBeGreaterThan(2);
  await addOval(page);
  const f = (await frame.boundingBox())!;
  const p = (await photo.boundingBox())!;
  const x = ((Math.max(f.x, p.x) + Math.min(f.x + f.width, p.x + p.width)) / 2 - p.x) / p.width * 100;
  const y = ((Math.max(f.y, p.y) + Math.min(f.y + f.height, p.y + p.height)) / 2 - p.y) / p.height * 100;
  expect(x).toBeGreaterThan(60);
  expect(y).toBeLessThan(40);
  expect(Number(await page.getByTestId('v3-oval-centreX').inputValue())).toBeCloseTo(x, 0);
  expect(Number(await page.getByTestId('v3-oval-centreY').inputValue())).toBeCloseTo(y, 0);
});

test('a drag draws an oval inside the dragged box and a click moves it without resizing', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'uses mouse drag and click');
  await openEdit(page, 1);
  await addOval(page);
  const photo = page.getByTestId('v3-edit-canvas').locator('.v3-canvas-content[role="img"]');
  const p = (await photo.boundingBox())!;
  await page.mouse.move(p.x + p.width * 0.6, p.y + p.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(p.x + p.width * 0.8, p.y + p.height * 0.45, { steps: 6 });
  await expect(page.getByTestId('v3-oval-draft')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('v3-oval-draft')).toHaveCount(0);
  const value = async (field: string) => Number(await page.getByTestId(`v3-oval-${field}`).inputValue());
  expect(await value('centreX')).toBeCloseTo(70, 0);
  expect(await value('centreY')).toBeCloseTo(37.5, 0);
  expect(await value('width')).toBeCloseTo(20, 0);
  expect(await value('height')).toBeCloseTo(10, 0);
  await page.mouse.click(p.x + p.width * 0.27, p.y + p.height * 0.38);
  expect(await value('centreX')).toBeCloseTo(27, 0);
  expect(await value('centreY')).toBeCloseTo(38, 0);
  expect(await value('width')).toBeCloseTo(20, 0);
});

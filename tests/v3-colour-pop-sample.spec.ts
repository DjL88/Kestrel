import { openMaskAdd } from './v3-edit-helpers';
import { expect, test } from '@playwright/test';

test('Colour Pop samples the photo with keyboard and pointer, widens the range, and undoes the pixel change', async ({ page }, t) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900; canvas.height = 600;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#d67926'; ctx.fillRect(0, 0, 300, 600);
    ctx.fillStyle = '#2858df'; ctx.fillRect(300, 0, 300, 600);
    ctx.fillStyle = '#c844b6'; ctx.fillRect(600, 0, 300, 600);
    ctx.fillStyle = '#eee'; ctx.fillRect(0, 0, 900, 90);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles({ name: 'swatches.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpeg, 'base64') });
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 1 pick\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });

  const chromaOnce = (x: number) => page.getByTestId('v3-edit-image').evaluate(async (element: HTMLImageElement, fx) => {
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1; canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(element, -Math.floor(element.naturalWidth * fx), -Math.floor(element.naturalHeight * 0.5));
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return Math.max(r, g, b) - Math.min(r, g, b);
  }, x);
  const chroma = async (x: number) => {
    // The exact render revokes its previous blob URL; the sampler may catch that image swap.
    for (let attempt = 0; ; attempt++) {
      try { return await chromaOnce(x); }
      catch (error) {
        if (attempt === 11 || !String(error).includes('EncodingError') || !String(error).includes('cannot be decoded')) throw error;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    }
  };
  expect(await chroma(0.85)).toBeGreaterThan(80);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await page.getByRole('button', { name: 'Whole photo', exact: true }).click();
  await page.waitForTimeout(800);
  const selector = page.getByRole('combobox', { name: /^Colour Pop/ });
  const trigger = page.getByTestId('v3-pop-pick');
  const point = page.getByTestId('v3-pop-pick-point');
  const surface = page.getByTestId('v3-pop-pick-surface');
  await trigger.click();
  await expect(point).toBeFocused();
  await expect(point).toBeEnabled();
  await point.press('ArrowRight');
  await expect(page.getByTestId('v3-pop-pick-status')).toContainText('52');
  await point.press('Enter');
  await expect(trigger).toBeFocused();
  await expect(selector).toHaveValue('sampled');
  await expect(selector.locator('option:checked')).toHaveText(/Sampled: blue/i);
  await expect.poll(() => chroma(0.5)).toBeGreaterThan(80);
  await expect.poll(() => chroma(0.85)).toBeLessThan(5);

  await page.waitForTimeout(800);
  const width = page.getByRole('slider', { name: 'Colour range' });
  await width.press('End');
  await expect(width).toHaveValue('120');
  await expect.poll(() => chroma(0.85)).toBeGreaterThan(80);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('Control+z');
  await expect(width).toHaveValue('14');
  await expect.poll(() => chroma(0.85)).toBeLessThan(5);

  // Repick from the before picture: the magenta is still available even though it is grey in the edit.
  await page.waitForTimeout(800);
  await trigger.click();
  await expect(point).toBeEnabled();
  const box = await surface.boundingBox();
  expect(box).not.toBeNull();
  const neutral = { x: box!.x + box!.width * 0.5, y: box!.y + box!.height * 0.07 };
  const purple = { x: box!.x + box!.width * 0.85, y: box!.y + box!.height * 0.34 };
  if (t.project.name === 'phone') await page.touchscreen.tap(neutral.x, neutral.y);
  else await page.mouse.click(neutral.x, neutral.y);
  await expect(page.getByTestId('v3-pop-pick-status')).toContainText('No clear colour');
  if (t.project.name === 'phone') await page.touchscreen.tap(purple.x, purple.y);
  else await page.mouse.click(purple.x, purple.y);
  await expect(selector.locator('option:checked')).toHaveText(/Sampled: magenta/i);
  await expect.poll(() => chroma(0.85)).toBeGreaterThan(80);
  await expect.poll(() => chroma(0.5)).toBeLessThan(5);
  expect(errors).toEqual([]);
});

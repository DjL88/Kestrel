import { test, expect } from '@playwright/test';
import type { harness } from './harness/detail-display';
declare global { interface Window { detailHarness: typeof harness } }

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/harness/detail-display.html');
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().requests.length)).toBe(1);
});

test('engine replacement cannot reuse the previous engine pixels or coverage', async ({ page }) => {
  await page.evaluate(() => window.detailHarness.reply(0));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().covered.at(-1))).toBe(true);
  await page.evaluate(() => window.detailHarness.replaceEngine());
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().requests.length)).toBe(2);
  expect(await page.evaluate(() => window.detailHarness.state().covered.at(-1))).toBe(false);
  await page.evaluate(() => window.detailHarness.reply(1, '#0000ff'));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().covered.at(-1))).toBe(true);
  expect(await page.getByTestId('v3-detail-tiles').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(600, 100, 1, 1).data])).toEqual([0, 0, 255, 255]);
  expect((await page.evaluate(() => window.detailHarness.state().widths)).slice(0, 2)).toEqual([0, 0]);
});

test('closed tiles never claim painted coverage and do not crash the display', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.evaluate(() => window.detailHarness.reply(0, '#ff0000', true));
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.detailHarness.state().covered.includes(true))).toBe(false);
  expect(errors).toEqual([]);
  await expect(page.getByTestId('v3-detail-tiles')).toHaveAttribute('data-count', '0');
});

test('changed geometry and late generations cannot paint; unmount releases all pixels', async ({ page }) => {
  await page.evaluate(() => window.detailHarness.update({ pixels: { width: 2048, height: 512 } }));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().requests.length)).toBe(2);
  await page.evaluate(() => window.detailHarness.reply(0));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().widths)).toEqual([0, 0]);
  await page.evaluate(() => window.detailHarness.update({ seq: 2 }));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().requests.length)).toBe(3);
  await page.evaluate(() => window.detailHarness.reply(1));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().widths)).toEqual([0, 0, 0, 0]);
  await page.evaluate(() => window.detailHarness.unmount());
  await page.evaluate(() => window.detailHarness.reply(2));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().widths)).toEqual([0, 0, 0, 0, 0, 0]);
});

test('DPR placement is pixel exact and pan within held grid does not request or resize', async ({ page }) => {
  await page.evaluate(() => window.detailHarness.reply(0, '#008000'));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().covered.at(-1))).toBe(true);
  const result = await page.getByTestId('v3-detail-tiles').evaluate((c: HTMLCanvasElement) => ({ width: c.width, height: c.height, pixel: [...c.getContext('2d')!.getImageData(512, 100, 1, 1).data] }));
  expect(result).toEqual({ width: 1024, height: 512, pixel: [0, 128, 0, 255] });
  await page.evaluate(() => window.detailHarness.update({ zoom: { scale: 1, pan: { x: 20, y: 0 } } }));
  expect(await page.evaluate(() => window.detailHarness.state().requests.length)).toBe(1);
  await page.evaluate(() => window.detailHarness.unmount());
  expect(await page.evaluate(() => window.detailHarness.state().widths)).toEqual([0, 0]);
});

test('a failed draw leaves the viewport uncovered even with valid received bitmaps', async ({ page }) => {
  await page.getByTestId('v3-detail-tiles').evaluate((c: HTMLCanvasElement) => {
    c.getContext('2d')!.drawImage = () => { throw new Error('Synthetic unavailable drawing surface'); };
  });
  await page.evaluate(() => window.detailHarness.reply(0));
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => window.detailHarness.state().covered.includes(true))).toBe(false);
  await expect(page.getByTestId('v3-detail-tiles')).toHaveAttribute('data-count', '0');
  await page.evaluate(() => window.detailHarness.unmount());
  expect(await page.evaluate(() => window.detailHarness.state().widths)).toEqual([0, 0]);
});

test('stepped odd edge tiles and changed DPR retain their actual sample dimensions', async ({ page }) => {
  await page.evaluate(() => window.detailHarness.update({ step: 2, pixels: { width: 1025, height: 513 },
    visible: { x: 0, y: 0, width: 1025, height: 513 }, ratio: 0.5, dpr: 1, frame: { width: 512.5, height: 256.5 } }));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().requests.length)).toBe(2);
  await page.evaluate(() => window.detailHarness.reply(1, '#008000'));
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().covered.at(-1))).toBe(true);
  expect(await page.evaluate(() => window.detailHarness.state().widths)).toEqual([512, 1]);
  // Same physical sample density, changed CSS size/DPR: no second engine request or stretched bitmap.
  await page.evaluate(() => window.detailHarness.update({ ratio: 0.5 / 2, dpr: 2, frame: { width: 256.25, height: 128.25 } }));
  const result = await page.getByTestId('v3-detail-tiles').evaluate((c: HTMLCanvasElement) => ({ width: c.width, height: c.height, pixel: [...c.getContext('2d')!.getImageData(512, 100, 1, 1).data] }));
  expect(result).toEqual({ width: 513, height: 257, pixel: [0, 128, 0, 255] });
  expect(await page.evaluate(() => window.detailHarness.state().requests.length)).toBe(2);
});

test('first sharp tile paints before the rest, and late tiles cannot paint on the next photo', async ({ page }) => {
  const canvas = page.getByTestId('v3-detail-tiles');
  await page.evaluate(() => window.detailHarness.reply(0, '#ff0000', false, 0));
  await expect(canvas).toHaveAttribute('data-count', '1');
  const pixel = (x: number) => canvas.evaluate((c: HTMLCanvasElement, column) => [...c.getContext('2d')!.getImageData(column, 100, 1, 1).data], x);
  expect(await pixel(100)).toEqual([255, 0, 0, 255]);
  expect(await pixel(600)).toEqual([0, 0, 0, 0]);
  expect(await page.evaluate(() => window.detailHarness.state().covered.at(-1))).toBe(false);
  await page.evaluate(() => window.detailHarness.reply(0, '#008000', false, 1));
  await expect(canvas).toHaveAttribute('data-count', '2');
  expect(await pixel(600)).toEqual([0, 128, 0, 255]);
  expect(await page.evaluate(() => window.detailHarness.state().covered.at(-1))).toBe(true);
  await page.evaluate(() => window.detailHarness.update({ id: 'b' }));
  await expect(canvas).toHaveAttribute('data-count', '0');
  await page.evaluate(async () => {
    await window.detailHarness.reply(0, '#ff0000', false, 0);
    window.detailHarness.finish(0);
  });
  expect(await pixel(100)).toEqual([0, 0, 0, 0]);
  await expect.poll(() => page.evaluate(() => window.detailHarness.state().widths)).toEqual([0, 0, 0]);
});

test('a short pan back reuses already painted detail without rendering offscreen', async ({ page }) => {
  const state = () => page.evaluate(() => window.detailHarness.state());
  const canvas = page.getByTestId('v3-detail-tiles');
  await page.evaluate(() => window.detailHarness.update({ pixels: { width: 4096, height: 512 } }));
  await expect.poll(async () => (await state()).requests.length).toBe(2);
  expect((await state()).requests[1].rects.map(r => r.x)).toEqual([0, 512]);
  await page.evaluate(() => window.detailHarness.reply(1, '#008000'));
  await expect(canvas).toHaveAttribute('data-count', '2');

  const pan = (x: number) => page.evaluate(px => window.detailHarness.update({
    visible: { x: px, y: 0, width: 1024, height: 512 },
    zoom: { scale: 1, pan: { x: (1536 - px) / 1.5, y: 0 } },
  }), x);
  await pan(512);
  await expect(canvas).toHaveAttribute('data-count', '1');
  expect((await state()).covered.at(-1)).toBe(false);
  await expect.poll(async () => (await state()).requests.length).toBe(3);
  expect((await state()).requests[2].rects.map(r => r.x)).toEqual([1024]);
  await page.evaluate(() => window.detailHarness.reply(2, '#0000ff'));
  await expect(canvas).toHaveAttribute('data-count', '2');

  // The tile just outside the view at the last stop must paint immediately on the way back.
  await pan(0);
  expect(await canvas.getAttribute('data-count')).toBe('2');
  expect((await state()).covered.at(-1)).toBe(true);
  expect(await canvas.evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(16, 16, 1, 1).data])).toEqual([0, 128, 0, 255]);

  // Give the request debounce a turn; the return pan must not ask for any tiles.
  await page.waitForTimeout(220);
  expect((await state()).requests.length).toBe(3);

  await pan(3072);
  await expect.poll(async () => (await state()).requests.length).toBe(4);
  expect((await state()).requests[3].rects.map(r => r.x)).toEqual([3072, 3584]);
  await expect.poll(async () => (await state()).widths).toEqual([0, 0, 0]);
});

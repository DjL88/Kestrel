import { expect, test } from '@playwright/test';
import type {} from './harness/preview-ownership';

test.use({ launchOptions: {
  ...(process.env.KESTREL_CHROME_PATH ? { executablePath: process.env.KESTREL_CHROME_PATH } : {}),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
} });
test.beforeEach(async ({ page }) => {
  await page.goto('/tests/harness/preview-ownership.html');
  await page.waitForFunction(() => window.previewHarness?.state().requests.length === 1);
});

test('wrong-photo and wrong-stage replies are closed, not displayed', async ({ page }) => {
  const live = page.getByTestId('v3-live-preview');
  await page.evaluate(() => window.previewHarness.reply(0, 'b', 'first'));
  await expect.poll(() => page.evaluate(() => window.previewHarness.state().bitmapWidths)).toEqual([0]);
  await expect(live).toHaveAttribute('data-proxy', 'no');
  await page.evaluate(() => window.previewHarness.update({ stageKey: 'second' }));
  await page.evaluate(() => window.previewHarness.reply(1, 'a', 'first'));
  await expect.poll(() => page.evaluate(() => window.previewHarness.state().bitmapWidths)).toEqual([0, 0]);
  await expect(live).not.toHaveClass(/is-showing/);
});

test('a late navigation reply cannot replace the current blue photograph', async ({ page }) => {
  const live = page.getByTestId('v3-live-preview');
  await page.evaluate(() => window.previewHarness.update({ id: 'b' }));
  await page.evaluate(() => window.previewHarness.reply(1, 'b', 'first', '#0000ff'));
  await expect(live).toHaveClass(/is-showing/);
  await page.evaluate(() => window.previewHarness.reply(0, 'a', 'first'));
  await expect.poll(() => page.evaluate(() => window.previewHarness.state().bitmapWidths)).toEqual([8, 0]);
  const pixel = await live.evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(4, 4, 1, 1).data]);
  expect(pixel[2]).toBeGreaterThan(pixel[0]);
  await page.evaluate(() => window.previewHarness.unmount());
  expect(await page.evaluate(() => window.previewHarness.state().bitmapWidths)).toEqual([0, 0]);
});

test('new stage and recipe cannot expose old pixels before their own animation frame', async ({ page }) => {
  const live = page.getByTestId('v3-live-preview');
  await page.evaluate(() => window.previewHarness.reply(0, 'a', 'first'));
  await expect(live).toHaveClass(/is-showing/);
  await page.evaluate(() => { window.previewHarness.holdFrames(); window.previewHarness.update({ stageKey: 'second' }); });
  await expect(live).not.toHaveClass(/is-showing/);
  await expect(live).toHaveAttribute('data-proxy', 'no');
  await page.evaluate(() => window.previewHarness.reply(1, 'a', 'second', '#0000ff'));
  await expect(live).toHaveAttribute('data-proxy', 'yes');
  await expect.poll(() => page.evaluate(() => window.previewHarness.state().frames)).toBe(1);
  await expect(live).not.toHaveClass(/is-showing/);
  expect(await page.evaluate(() => window.previewHarness.state().available.at(-1))).toBe(false);
  await page.evaluate(() => window.previewHarness.flushFrames());
  await expect(live).toHaveClass(/is-showing/);
  const pixel = await live.evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(4, 4, 1, 1).data]);
  expect(pixel[2]).toBeGreaterThan(pixel[0]);
  await page.evaluate(() => window.previewHarness.update({ draft: { exposure: 1, warmth: 0, colour: 0 } }));
  await expect(live).not.toHaveClass(/is-showing/);
  await page.evaluate(() => window.previewHarness.update({ draft: null }));
  expect(await page.evaluate(() => window.previewHarness.state().frames)).toBe(0);
  await expect(live).not.toHaveClass(/is-showing/);
});

test('readiness loss and late unmounted replies release their bitmaps', async ({ page }) => {
  const live = page.getByTestId('v3-live-preview');
  await page.evaluate(() => window.previewHarness.reply(0, 'a', 'first'));
  await expect(live).toHaveClass(/is-showing/);
  await page.evaluate(() => window.previewHarness.update({ ready: false }));
  await expect(live).not.toHaveClass(/is-showing/);
  await expect(live).toHaveAttribute('data-proxy', 'no');
  expect(await page.evaluate(() => window.previewHarness.state().bitmapWidths)).toEqual([0]);
  await page.evaluate(() => { window.previewHarness.update({ ready: true }); window.previewHarness.unmount(); });
  await page.evaluate(() => window.previewHarness.reply(1, 'a', 'first'));
  await expect.poll(() => page.evaluate(() => window.previewHarness.state().bitmapWidths)).toEqual([0, 0]);
});

test('missing or closed exact bitmaps cannot retain the old sequence or claim a paint', async ({ page }) => {
  const exact = page.getByTestId('v3-exact-layer');
  await page.evaluate(() => window.previewHarness.exact('#ff0000', 2));
  await expect(exact).toHaveClass(/is-showing/);
  await page.evaluate(() => window.previewHarness.exact(null, 3));
  await expect(exact).not.toHaveClass(/is-showing/);
  await page.evaluate(() => window.previewHarness.exact('#0000ff', 4));
  await expect(exact).toHaveClass(/is-showing/);
  await expect(exact).toHaveAttribute('data-seq', '4');
  await page.evaluate(() => window.previewHarness.exact('#00ff00', 5, 8, 8, true));
  await expect(exact).not.toHaveClass(/is-showing/);
  expect(await page.evaluate(() => window.previewHarness.state().painted.map(p => p.seq))).toEqual([2, 4]);
});

test('exact swaps preserve pixels and avoid resetting unchanged canvas dimensions', async ({ page }) => {
  const exact = page.getByTestId('v3-exact-layer');
  await page.evaluate(() => window.previewHarness.exact('#ff0000', 2, 24, 16));
  const result = await exact.evaluate(async (canvas: HTMLCanvasElement) => {
    const changes: string[] = [];
    const observer = new MutationObserver(records => changes.push(...records.map(record => record.attributeName!)));
    observer.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
    await window.previewHarness.exact('#0000ff', 3, 24, 16);
    await new Promise(resolve => setTimeout(resolve, 0));
    observer.disconnect();
    return { changes, width: canvas.width, height: canvas.height, pixel: [...canvas.getContext('2d')!.getImageData(12, 8, 1, 1).data] };
  });
  expect(result).toEqual({ changes: [], width: 24, height: 16, pixel: [0, 0, 255, 255] });
  await page.evaluate(() => window.previewHarness.exact('#00ff00', 4, 48, 32));
  await expect(exact).toHaveAttribute('width', '48');
  await expect(exact).toHaveAttribute('height', '32');
  await page.evaluate(() => window.previewHarness.update({ hidden: true }));
  await expect(exact).not.toHaveClass(/is-showing/);
  await page.evaluate(() => window.previewHarness.update({ hidden: false }));
  await expect(exact).toHaveClass(/is-showing/);
  await page.evaluate(() => window.previewHarness.unmount());
  // Exact bitmaps belong to the engine, not the display layer.
  expect(await page.evaluate(() => window.previewHarness.state().bitmapWidths)).toEqual([24, 24, 48]);
});

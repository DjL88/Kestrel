import { expect, test, type Page } from '@playwright/test';

// The zoom carries to the next photo (owner, 2 Dec 2026: "Can zoom maintain between photos? I think LRc does that"):
// the same true percent and the same spot, kept inside a photo of another shape; Fit stays Fit. Synthetic photos only.

const SIZES = [
  { name: 'wide-1.jpg', width: 2400, height: 1600 },
  { name: 'wide-2.jpg', width: 2400, height: 1600 },
  { name: 'tall-3.jpg', width: 1600, height: 2400 },
  { name: 'wide-4.jpg', width: 2400, height: 1600 },
];

async function addPhotos(page: Page) {
  const pictures = await page.evaluate((sizes) => sizes.map(({ width, height }, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, width, height);
    sky.addColorStop(0, '#30405a'); sky.addColorStop(1, '#a07040');
    g.fillStyle = sky; g.fillRect(0, 0, width, height);
    for (let k = 0; k < 600; k += 1) {
      g.fillStyle = k % 2 ? '#e8e0d0' : '#101418';
      g.fillRect((k * 97 + i * 13) % width, (k * 61) % height, 6, 6);
    }
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), SIZES);
  await page.getByTestId('v3-add-input').setInputFiles(SIZES.map((s, i) => ({ name: s.name, mimeType: 'image/jpeg', buffer: Buffer.from(pictures[i], 'base64') })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(SIZES.length, { timeout: 60_000 });
}

/** The navigator's box (the part on screen) as fractions of the picture, and the photo's size from the frame label. */
async function view(page: Page) {
  const box = await page.getByTestId('v3-navigator').locator('.v3-navigator-box').evaluate((el) => {
    const s = (el as HTMLElement).style;
    return { x: parseFloat(s.left) / 100, y: parseFloat(s.top) / 100, w: parseFloat(s.width) / 100, h: parseFloat(s.height) / 100 };
  });
  const size = (await page.getByTestId('v3-frame-label').textContent())?.match(/(\d+)×(\d+)/)?.slice(1).join('×') ?? '';
  return { ...box, cx: box.x + box.w / 2, cy: box.y + box.h / 2, size };
}

test('next and previous keep the zoom percent and spot, inside a photo of another shape; Fit stays Fit', async ({ page }, testInfo) => {
  // The navigator (how the spot is read here) is a computer's; the phone keeps the same rule (unit-tested in zoomCarry.test.ts).
  test.skip(testInfo.project.name === 'phone', 'reads the computer canvas navigator');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addPhotos(page);
  await page.getByRole('button', { name: /^Edit 4 picks\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const level = page.getByTestId('v3-zoom-level');

  // 100% (key 1), then move the view right and down with the navigator's arrows.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('1');
  await expect(level).toHaveText('Zoom 100%');
  const navBox = page.getByTestId('v3-navigator').locator('.v3-navigator-box');
  await navBox.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  let was = await view(page);

  for (let step = 0; step < SIZES.length - 2; step += 1) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await view(page)).size, { timeout: 30_000 }).not.toBe('');
    await expect(level).toHaveText('Zoom 100%', { timeout: 30_000 });
    const now = await view(page);
    expect(now.x, 'inside the picture').toBeGreaterThanOrEqual(-0.001);
    expect(now.y).toBeGreaterThanOrEqual(-0.001);
    expect(now.x + now.w).toBeLessThanOrEqual(1.001);
    expect(now.y + now.h).toBeLessThanOrEqual(1.001);
    if (now.size === was.size) {
      expect(Math.abs(now.cx - was.cx), 'the same spot across').toBeLessThan(0.02);
      expect(Math.abs(now.cy - was.cy), 'the same spot down').toBeLessThan(0.02);
    }
    was = now;
  }

  // Fit stays Fit on the next photo that has no view of its own yet (the navigator shows only while zoomed). A photo
  // already looked at keeps its own view (position memory, 5 Dec 2026), so the last, unvisited photo is used.
  await page.getByTestId('v3-zoom-percent').click();
  await page.getByTestId('v3-zoom-fit').click();
  await expect(page.getByTestId('v3-navigator')).toHaveCount(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(800);
  await expect(page.getByTestId('v3-navigator')).toHaveCount(0);
  expect(errors).toEqual([]);
});

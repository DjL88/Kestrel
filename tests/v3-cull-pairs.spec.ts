import { expect, test } from '@playwright/test';

// InFlight V3 culling on camera-like files, all synthetic (drawn in the page, nothing from a camera):
//  - a "NEF" laid out like a Nikon Z 8 (a TIFF header, a 640 px thumbnail and a 1,620 px preview inside), measured from
//    its 1,620 px preview in the browser's worker;
//  - its "JPG" partner (a large main picture with the camera's 1,620 px copy at its end), the same shot: it shows its
//    RAW's tier and burst, and is not counted as a second photo in the burst.

async function drawn(page: import('@playwright/test').Page, width: number, height: number, seed: number): Promise<Buffer> {
  const data = await page.evaluate(([w, h, s]) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#6f97c4'); sky.addColorStop(1, '#b9cde3');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    // A small "bird": fine random texture in a disc, so there is real detail to measure.
    let a = s;
    const rnd = () => { a = (a * 1103515245 + 12345) & 0x7fffffff; return a / 0x7fffffff; };
    const cx = w * 0.55, cy = h * 0.45, r = h * 0.08, cell = Math.max(1, Math.round(w / 800));
    for (let y = cy - r; y < cy + r; y += cell) for (let x = cx - r; x < cx + r; x += cell) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      const v = Math.round(60 + rnd() * 120);
      g.fillStyle = `rgb(${v},${Math.round(v * 0.9)},${Math.round(v * 0.75)})`;
      g.fillRect(x, y, cell, cell);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }, [width, height, seed] as const);
  return Buffer.from(data, 'base64');
}

/** A little-endian TIFF header with an empty first directory, then the camera's JPEGs where a Z 8 keeps them. */
function syntheticNef(thumb: Buffer, mid: Buffer): Buffer {
  const file = Buffer.alloc(Math.max(600 * 1024, 200 * 1024 + mid.length + 1024));
  Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]).copy(file, 0);
  thumb.copy(file, 64 * 1024);
  mid.copy(file, 200 * 1024);
  return file;
}

test('a RAW + JPEG pair with camera-style previews is measured without errors and is one shot: the JPEG shows its RAW\'s tier', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  const thumb = await drawn(page, 640, 427, 1);
  const mid = await drawn(page, 1620, 1080, 1);
  const main = await drawn(page, 2700, 1800, 1);
  const nef = syntheticNef(thumb, mid);
  const jpg = Buffer.concat([main, mid]); // the camera's own copy after the main picture, as Nikon Z bodies write it

  await page.getByTestId('v3-add-input').setInputFiles([
    { name: 'DSC_0100.NEF', mimeType: 'image/x-nikon-nef', buffer: nef },
    { name: 'DSC_0100.JPG', mimeType: 'image/jpeg', buffer: jpg },
  ]);
  const tiles = page.getByTestId('v3-tile');
  await expect(tiles).toHaveCount(2, { timeout: 60_000 });
  const raw = page.locator('[data-testid="v3-tile"][aria-label^="DSC_0100.NEF"]');
  const camera = page.locator('[data-testid="v3-tile"][aria-label^="DSC_0100.JPG"]');
  await expect(raw.locator('img')).toBeVisible({ timeout: 60_000 });
  await expect(raw).not.toHaveAttribute('data-tier', 'none', { timeout: 60_000 });
  const tier = await raw.getAttribute('data-tier');
  await expect(camera).toHaveAttribute('data-tier', tier!, { timeout: 30_000 });
  // One shot: no "burst of 2" made of the RAW and its own JPEG.
  await expect(raw).not.toHaveAttribute('aria-label', /burst/i);
  expect(errors, 'no uncaught page errors').toEqual([]);
});

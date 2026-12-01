import { expect, test, type Locator, type Page } from '@playwright/test';

// Owner, 1 Dec 2026 (30 kingfisher NEFs, Stack bursts on): most tiles in Choose were blank, the burst stacks showing
// only "×2" / "×3" with no picture and no words. The burst badge shared its class with the full-window burst overlay
// (fixed in #2117). This holds the whole grid to it: with bursts of copies (two of one frame, three of another) and a
// single frame, every tile shows its own picture, stacked and unstacked, on a computer and a phone. Drawn pictures only.

async function drawn(page: Page): Promise<{ name: string; mimeType: string; buffer: Buffer }[]> {
  const data = await page.evaluate(() => {
    const picture = (kind: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = 900; canvas.height = 600;
      const g = canvas.getContext('2d')!;
      for (let y = 0; y < 6; y += 1) {
        for (let x = 0; x < 9; x += 1) {
          const light = kind === 0 ? (x + y) % 2 : kind === 1 ? (y < 3 ? x % 3 : 2 - (x % 3)) : x < 4;
          g.fillStyle = light ? '#f0f0f0' : '#202020';
          g.fillRect(x * 100, y * 100, 100, 100);
        }
      }
      return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    };
    const [a, b, c] = [picture(0), picture(1), picture(2)];
    // A burst of two copies, a burst of three copies, and one frame alone.
    return [['a-1.jpg', a], ['a-2.jpg', a], ['b-1.jpg', b], ['b-2.jpg', b], ['b-3.jpg', b], ['c-1.jpg', c]];
  });
  return data.map(([name, d]) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from(d, 'base64') }));
}

/** The tile's picture has loaded and is what is drawn at its centre (nothing laid over it). */
async function showsPicture(tile: Locator): Promise<boolean> {
  const img = tile.locator('[data-testid="v3-tile-picture"] img');
  if (await img.count() !== 1) return false;
  await expect(img).toHaveJSProperty('complete', true, { timeout: 30_000 });
  return img.evaluate((el: HTMLImageElement) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return el.naturalWidth > 0 && r.width > 0 && r.height > 0 && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
  });
}

test('Choose: every tile shows its picture, burst stacks of copies included, stacked and unstacked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading').or(page.getByTestId('v3-tabbar')).first()).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles(await drawn(page));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });

  // Stacked (the default): one tile per burst, "×2" and "×3", and the single frame.
  const tiles = page.getByTestId('v3-tile');
  await expect(tiles).toHaveCount(3, { timeout: 60_000 });
  await expect(page.locator('.v3-burst-count')).toHaveText([/×2/, /×3/], { timeout: 30_000 });
  for (let i = 0; i < 3; i += 1) {
    const tile = tiles.nth(i);
    expect(await showsPicture(tile), `stacked tile ${await tile.getAttribute('aria-label')} shows its picture`).toBe(true);
    // The words under the picture are there too (the owner's blank tiles had none).
    await expect(tile.getByTestId('v3-tile-caption')).toBeVisible();
  }

  // Unstacked: all six frames, each with its own picture.
  await page.getByLabel('Stack bursts').uncheck();
  await expect(tiles).toHaveCount(6, { timeout: 30_000 });
  for (let i = 0; i < 6; i += 1) {
    const tile = tiles.nth(i);
    expect(await showsPicture(tile), `tile ${await tile.getAttribute('aria-label')} shows its picture`).toBe(true);
  }
  expect(errors).toEqual([]);
});

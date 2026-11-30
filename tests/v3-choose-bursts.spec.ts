import { expect, test, type Page } from '@playwright/test';

// InFlight V3 Choose: a burst settled at a glance (the top three side by side at 100%, plain reasons, Keep / Not this /
// stars under each, ← → between them, never an automatic set-aside, never a claim about eyes) and the one-line shoot
// summary after measuring (unknown items left out). Synthetic pictures drawn in the page; nothing from a camera or a person.

const SHOTS = process.env.P4_SHOTS;

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

/** One burst: the same drawn scene, the subject moving a little, each frame a different softness. Plus two other scenes. */
async function drawnShoot(page: Page): Promise<{ name: string; mimeType: string; buffer: Buffer }[]> {
  const data = await page.evaluate(() => {
    const frame = (blur: number, shift: number, palette: [string, string], w = 1600, h = 1100) => {
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const g = canvas.getContext('2d')!;
      g.filter = blur ? `blur(${blur}px)` : 'none';
      const gradient = g.createLinearGradient(0, 0, w, h);
      gradient.addColorStop(0, palette[0]); gradient.addColorStop(1, palette[1]);
      g.fillStyle = gradient; g.fillRect(0, 0, w, h);
      for (let k = 0; k < 60; k += 1) { // fine detail, so 100% shows the difference
        g.strokeStyle = k % 2 ? '#111' : '#eee'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(w * 0.35 + k * 4 + shift, h * 0.3); g.lineTo(w * 0.35 + k * 4 + shift, h * 0.7); g.stroke();
      }
      g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(w * 0.5 + shift, h / 2, h / 8, 0, Math.PI * 2); g.fill();
      return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    };
    // Other scenes with a different layout (so they never join the burst): big blocks, bright where the burst is dark.
    const other = (kind: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = 900; canvas.height = 600;
      const g = canvas.getContext('2d')!;
      for (let y = 0; y < 6; y += 1) {
        for (let x = 0; x < 9; x += 1) {
          g.fillStyle = (kind ? (x + y) % 2 : y < 3 ? x % 3 : 2 - (x % 3)) ? '#f0f0f0' : '#202020';
          g.fillRect(x * 100, y * 100, 100, 100);
        }
      }
      return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    };
    const burst: [string, string] = ['#2b4a6f', '#d9b37a'];
    return [
      ...[0, 2, 5, 9].map((blur, i) => ({ name: `burst-${i + 1}.jpg`, data: frame(blur, i * 3, burst) })),
      { name: 'other-1.jpg', data: other(0) },
      { name: 'other-2.jpg', data: other(1) },
    ];
  });
  return data.map(({ name, data: d }) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from(d, 'base64') }));
}

async function addShoot(page: Page) {
  await page.getByTestId('v3-add-input').setInputFiles(await drawnShoot(page));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
}

const burstTile = (page: Page) => page.locator('[data-testid="v3-tile"][aria-label*="Burst of 4"]');

test('the shoot summary is one calm line after measuring; unknown items (best light with no capture times) are left out', async ({ page }) => {
  const errors = await open(page);
  await addShoot(page);
  const line = page.getByTestId('v3-shoot-summary');
  await expect(line).toBeVisible();
  await expect(line).toHaveText(/^6 photos · \d+ best( · \d+ held for you)?$/);
  await expect(line).not.toContainText('best light'); // drawn JPEGs carry no capture time: unknown, so not shown
  await expect(line).not.toContainText(/\b0 held/);
  await expect(line).toHaveAttribute('title', /Nothing is decided for you/);
  expect(errors).toEqual([]);
});

test('a burst opens as its top three side by side at 100%, with plain reasons; keys decide only the current frame', async ({ page }, info) => {
  const errors = await open(page);
  await addShoot(page);
  await expect(burstTile(page)).toHaveCount(1, { timeout: 30_000 });
  const phone = info.project.name === 'phone';

  if (phone) {
    await burstTile(page).click(); // a tap opens the photo full screen
    await page.getByTestId('v3-large-burst').click();
  } else {
    await burstTile(page).click();
    await page.getByTestId('v3-grid').focus();
    await page.keyboard.press('b');
  }
  const compare = page.getByTestId('v3-burst-compare');
  await expect(compare).toBeVisible();
  await expect(page.getByTestId('v3-burst-of')).toHaveText('Top 3 of 4');
  await expect(page.getByTestId('v3-burst-notes')).toContainText('Eyes not checked');
  const frames = page.getByTestId('v3-burst-frame');
  await expect(frames).toHaveCount(3);
  await expect(page.getByTestId('v3-burst-canvas')).toHaveCount(3, { timeout: 15_000 });
  // At most three short reasons under each, never on the picture.
  for (const frame of await frames.all()) {
    const items = frame.locator('[data-testid="v3-burst-reasons"] li');
    expect(await items.count()).toBeLessThanOrEqual(3);
    const crop = (await frame.locator('.v3-burst-crop').boundingBox())!;
    const reasons = (await frame.getByTestId('v3-burst-reasons').boundingBox())!;
    expect(reasons.y).toBeGreaterThanOrEqual(crop.y + crop.height - 0.5);
  }
  // The sharpest frame comes first and says so in words.
  await expect(frames.first().getByTestId('v3-burst-reasons')).toContainText(/Sharper|Too close to call/);
  // 100%: one picture pixel per device pixel.
  const scale = await page.getByTestId('v3-burst-canvas').first().evaluate((c: HTMLCanvasElement) => (c.width / c.getBoundingClientRect().width) / (window.devicePixelRatio || 1));
  expect(Math.abs(scale - 1)).toBeLessThan(0.02);
  // Nothing was decided by opening it.
  await expect(compare.locator('.v3-reject[aria-pressed="true"]')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/burst-compare-${info.project.name}.png` });

  if (phone) {
    // The current frame's decisions sit in the thumb row, in the bottom third, with 48 px targets.
    const thumb = page.getByTestId('v3-burst-thumb');
    const viewport = page.viewportSize()!;
    const keep = thumb.getByRole('button', { name: 'Keep' });
    const box = (await keep.boundingBox())!;
    expect(box.y).toBeGreaterThan(viewport.height * (2 / 3));
    expect(box.height).toBeGreaterThanOrEqual(44);
    await thumb.getByRole('button', { name: 'Next frame' }).click();
    await expect(frames.nth(1)).toHaveAttribute('aria-current', 'true');
    await thumb.getByRole('button', { name: 'Not this' }).click();
    await expect(thumb.getByRole('button', { name: 'Not this' })).toHaveAttribute('aria-pressed', 'true');
    await thumb.getByRole('button', { name: 'Give 3 stars' }).click();
    await expect(thumb.getByRole('button', { name: 'Give 3 stars' })).toHaveAttribute('aria-pressed', 'true');
    await compare.getByRole('button', { name: 'Close' }).click();
  } else {
    await expect(frames.first()).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('ArrowRight');
    await expect(frames.nth(1)).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('x');
    await page.keyboard.press('Digit3');
    await expect(frames.nth(1).getByRole('button', { name: 'Not this' })).toHaveAttribute('aria-pressed', 'true');
    await expect(frames.nth(1).getByRole('button', { name: 'Give 3 stars' })).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight'); // stays on the last
    await expect(frames.nth(2)).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('p');
    await expect(frames.first().getByRole('button', { name: 'Keep' })).toHaveAttribute('aria-pressed', 'true');
    // Every control has a one-line tooltip; targets are 44 px on touch and 36 px with a mouse (owner, 30 Nov: Choose at
    // about 80% of its size on a computer).
    const least = info.project.name === 'phone' ? 44 : 36;
    for (const button of await compare.locator('button').all()) {
      const title = (await button.getAttribute('title')) ?? (await button.evaluate((b) => b.closest('[title]')?.getAttribute('title') ?? null));
      expect(title, await button.innerText()).toBeTruthy();
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(least);
    }
    await page.keyboard.press('Escape');
  }
  await expect(compare).toBeHidden();
  // Only the one frame the person set aside is set aside; the rest of the burst is untouched.
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.locator('[data-testid="v3-tile"][aria-label*="Set aside"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

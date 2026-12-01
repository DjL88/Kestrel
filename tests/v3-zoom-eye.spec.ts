import { expect, test, type Page } from '@playwright/test';

/**
 * Zoom to eye by pointer: its own button where the photo row has room for it, else the item in the zoom (%) menu (a
 * narrow row keeps the photo its space). Both are named "Zoom to eye" and say E.
 */
async function zoomToEye(page: Page) {
  const button = page.getByTestId('v3-zoom-eye');
  if (await button.isVisible()) {
    await expect(button).toHaveAccessibleName('Zoom to eye');
    await expect(button).toHaveAttribute('aria-keyshortcuts', 'E');
    await button.click();
    return;
  }
  await page.getByTestId('v3-zoom-percent').click();
  const item = page.getByTestId('v3-zoom-eye-item');
  await expect(item).toHaveAccessibleName(/^Zoom to eye/);
  await expect(item).toHaveAttribute('aria-keyshortcuts', 'E');
  await item.click();
}

type Drawn = 'eye' | 'no-eye' | 'flat';

/**
 * One drawn photo (here, synthetic: no one's photo), opened in Edit with its exact picture on screen:
 * - 'eye': a textured bird with a dark round eye and a catchlight, on a smooth background;
 * - 'no-eye': the same bird with no eye;
 * - 'flat': one flat grey, with nothing to find.
 */
async function openDrawn(page: Page, drawn: Drawn, width = 1200, height = 800) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const picture = await page.evaluate(({ drawn, width, height }) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    if (drawn === 'flat') {
      g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, width, height);
      return canvas.toDataURL('image/png').split(',')[1];
    }
    const k = width / 1200;
    const bg = g.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#6e8a69'); bg.addColorStop(1, '#8aa07a');
    g.fillStyle = bg; g.fillRect(0, 0, width, height);
    const image = g.getImageData(0, 0, width, height);
    const d = image.data;
    let seed = 7;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const bx = 560 * k, by = 460 * k, rx = 200 * k, ry = 160 * k, hx = 730 * k, hy = 310 * k, hr = 84 * k;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (((x - bx) / rx) ** 2 + ((y - by) / ry) ** 2 <= 1 || Math.hypot(x - hx, y - hy) <= hr) {
        const t = 18 * (rand() - 0.5) + 6 * Math.sin(x / k * 1.3) * Math.cos(y / k * 1.1);
        const i = (y * width + x) * 4;
        d[i] = 150 + t; d[i + 1] = 135 + t; d[i + 2] = 120 + t;
      }
    }
    g.putImageData(image, 0, 0);
    if (drawn === 'eye') {
      g.fillStyle = '#121010'; g.beginPath(); g.arc(755 * k, 302 * k, 14 * k, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f5f5f5'; g.beginPath(); g.arc(751 * k, 298 * k, 4 * k, 0, Math.PI * 2); g.fill();
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }, { drawn, width, height });
  await page.getByTestId('v3-add-input').setInputFiles([{ name: `${drawn}-1.png`, mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 60_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
}

// Owner (30 Nov 2026): "If no eye is detected, fall back to subject, then center. V2 had zoom issues too where it landed
// too zoomed in, and anything over 60% warped." Three photos pin the three labels exactly; none goes past 100%.
const LABELS: readonly [Drawn, string][] = [
  ['eye', 'Eye: 100%, centred on a likely eye. Focus is not checked.'],
  ['no-eye', 'No eye found: 100%, centred on the subject.'],
  ['flat', 'No eye or subject found: 100%, at the centre.'],
];

for (const [drawn, said] of LABELS) {
  test(`Edit: Zoom to eye on a drawn ${drawn} photo says "${said.split(':')[0]}" and goes to 100%, never more`, async ({ page }) => {
    await openDrawn(page, drawn);
    const level = page.getByTestId('v3-zoom-level');
    await expect(level).not.toHaveText('Zoom 100%');
    await zoomToEye(page);
    await expect(level).toHaveText('Zoom 100%');
    await expect(page.getByTestId('v3-navigator')).toBeVisible();
    const message = page.getByTestId('v3-message').last();
    await expect(message).toHaveText(said);
    await expect(message).not.toContainText(/sharp|in focus|middle|focus point/i);
    // The same press again: the same view, the same words.
    const before = await page.getByTestId('v3-navigator').locator('.v3-navigator-box').getAttribute('style');
    await zoomToEye(page);
    await expect(level).toHaveText('Zoom 100%');
    await expect(page.getByTestId('v3-message').last()).toHaveText(said);
    expect(await page.getByTestId('v3-navigator').locator('.v3-navigator-box').getAttribute('style')).toBe(before);
  });
}

test('Edit: E zooms to the eye in Edit, and Fit (0) goes back', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the key is checked on the computer');
  await openDrawn(page, 'no-eye');
  const level = page.getByTestId('v3-zoom-level');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('e');
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-edit')).toBeVisible(); // E in Edit zooms; it does not leave for another place
  await page.keyboard.press('0');
  await expect(level).not.toHaveText('Zoom 100%');
});

// Past what the ~2,560 px review picture holds, Zoom to eye shows real detail: exact tiles, with "Refining detail" said
// from the moment they are needed until every visible tile has landed (never "Exact" over an enlarged copy).
test('Edit: Zoom to eye on a photo over 2,560 px shows detail tiles, saying "Refining detail" until they land', async ({ page }) => {
  test.setTimeout(240_000);
  await openDrawn(page, 'eye', 3600, 2400);
  // Record every word under the photo while zoomed past the review picture, with whether every tile had landed.
  await page.evaluate(() => {
    const w = window as unknown as { saidWhileZoomed: { word: string; covered: string | null; missing: string | null }[] };
    w.saidWhileZoomed = [];
    const check = () => {
      const screen = document.querySelector('[data-testid="v3-screen-word"]');
      if (!screen) return;
      const tiles = document.querySelector('[data-testid="v3-detail-tiles"]');
      w.saidWhileZoomed.push({
        word: document.querySelector('[data-testid="v3-render-state"]')?.textContent ?? '',
        covered: screen.getAttribute('data-covered'), missing: tiles?.getAttribute('data-missing') ?? null,
      });
    };
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  });
  await zoomToEye(page);
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-message').last()).toHaveText(/^(Eye|Possible eye|No eye found): 100%, centred on /);
  await expect(page.getByTestId('v3-detail-tiles')).toHaveCount(1);
  const word = page.getByTestId('v3-render-state');
  const screen = page.getByTestId('v3-screen-word');
  await expect(screen).toHaveAttribute('data-covered', 'yes', { timeout: 180_000 });
  await expect(page.getByTestId('v3-detail-tiles')).toHaveAttribute('data-missing', '0');
  await expect(word).toHaveText('Exact');
  await expect(screen).toHaveText('On screen: full detail');
  const said = await page.evaluate(() => (window as unknown as { saidWhileZoomed: { word: string; covered: string | null; missing: string | null }[] }).saidWhileZoomed);
  const waiting = said.filter((s) => s.covered !== 'yes');
  expect(waiting.length, 'the wait was seen').toBeGreaterThan(0);
  for (const s of waiting) expect(s.word, JSON.stringify(s)).toMatch(/^Refining detail/);
});

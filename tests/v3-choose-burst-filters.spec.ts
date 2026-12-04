import { expect, test } from '@playwright/test';

// Two identical drawn JPEGs deliberately form one burst. Model outputs are explicit test stand-ins:
// the cover is a bird and the other frame an aircraft. Filtering must choose a matching cover.
test('subject filters reveal a matching frame inside a folded burst', async ({ page }) => {
  const box = { x: 0.3, y: 0.3, w: 0.3, h: 0.3 };
  await page.addInitScript((box) => {
    (window as unknown as { __inflightV3ModelStubs: unknown }).__inflightV3ModelStubs = {
      photos: {
        'bird.jpg': { labels: [{ label: 'bird', score: 0.9 }], boxes: [{ box, score: 0.9, label: 'bird' }] },
        'plane.jpg': { labels: [{ label: 'aircraft', score: 0.9 }], boxes: [{ box, score: 0.9, label: 'airplane' }] },
      }, delayMs: 20,
    };
  }, box);
  await page.goto('/v3.html?v3stubs=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 800; canvas.height = 600;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#365580'; g.fillRect(0, 0, 800, 600);
    for (let i = 0; i < 80; i++) {
      g.fillStyle = i % 2 ? '#eeeeee' : '#111111';
      g.fillRect(250 + i * 3, 200, 3, 200);
    }
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles(['bird.jpg', 'plane.jpg'].map(name => ({
    name, mimeType: 'image/jpeg', buffer: Buffer.from(image, 'base64'),
  })));
  await expect(page.getByTestId('v3-choose-summary')).toContainText('All 2 measured', { timeout: 60_000 });
  const tiles = page.getByTestId('v3-tile');
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toHaveAttribute('aria-label', /Burst of 2/);
  await expect(page.getByTestId('v3-subject-chip')).toHaveCount(2, { timeout: 60_000 });
  // Start with the kind NOT represented by the current burst cover, so the old implementation hides it entirely.
  const cover = await tiles.getAttribute('aria-label');
  const target = cover?.startsWith('bird.jpg,') ? 'plane.jpg' : 'bird.jpg';
  const kind = target === 'plane.jpg' ? 'aircraft' : 'bird';
  await page.getByTestId('v3-subject-select').selectOption(kind);
  await expect(page.getByTestId('v3-subject-select')).toHaveValue(kind);
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toHaveAttribute('aria-label', new RegExp(`^${target.replace('.', '\\.')},`));
  await page.getByLabel('Stack bursts').uncheck();
  await expect(tiles).toHaveCount(1);
  await page.getByTestId('v3-subject-select').selectOption('');
  await expect(tiles).toHaveCount(2);
  await page.getByLabel('Stack bursts').check();
  await expect(tiles).toHaveCount(1);
});

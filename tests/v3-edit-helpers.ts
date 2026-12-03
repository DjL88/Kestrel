import { expect, type Page } from '@playwright/test';

// Helpers for the Edit specs (package P5). Photos are drawn here (synthetic, no one's photo): a dark subject under a
// white sky with a cool cast, so Auto has changes to make and the sky check has a sky.

export async function addEditPhotos(page: Page, count: number, size = { width: 1200, height: 800 }) {
  const pictures = await page.evaluate(({ n, width, height }) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const ground = g.createLinearGradient(0, height * 0.35, 0, height);
    ground.addColorStop(0, '#26324a'); ground.addColorStop(1, '#0d1524');
    g.fillStyle = ground; g.fillRect(0, 0, width, height);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, width, height * 0.22); // a sky blown to white
    const sky = g.createLinearGradient(0, height * 0.22, 0, height * 0.36);
    sky.addColorStop(0, '#f2f6ff'); sky.addColorStop(1, '#26324a');
    g.fillStyle = sky; g.fillRect(0, height * 0.22, width, height * 0.14);
    // A dark, detailed subject a little off centre.
    const cx = width * (0.45 + 0.05 * (i % 3)), cy = height * 0.6;
    g.fillStyle = '#1b2233'; g.beginPath(); g.ellipse(cx, cy, width * 0.12, height * 0.14, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 400; k += 1) {
      g.fillStyle = k % 2 ? '#3a4a66' : '#0a0e16';
      g.fillRect(cx - width * 0.1 + ((k * 37) % (width * 0.2)), cy - height * 0.1 + ((k * 53) % (height * 0.2)), 3, 3);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), { n: count, width: size.width, height: size.height });
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({
    name: `edit-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64'),
  })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
}

/**
 * Open Edit on drawn photos. On a phone the sheet rests at peek; unless `rest` is set, the Auto tab is tapped so the
 * sheet opens to half and the tab's controls are in reach (as a person does).
 */
export async function openEdit(page: Page, count = 3, { rest = false }: { rest?: boolean } = {}) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, count);
  // Every photo measured first: the button picks from the photos measured so far and says how many.
  await page.getByRole('button', { name: new RegExp(`^Edit ${count} picks?\\b`) }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  // The first pick is edited and its exact picture is on screen.
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  const sheet = page.getByTestId('v3-edit-sheet');
  if (!rest && await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') {
    await sheet.getByRole('tab', { name: /^Auto/ }).click();
    await expect(sheet).toHaveAttribute('data-sheet', 'half');
  }
}

/** Open the Add Mask options as needed without dismissing an already open list. */
export async function openMaskAdd(page: Page) {
  const add = page.getByTestId('v3-mask-add-menu');
  if (await add.getAttribute('aria-expanded') !== 'true') await add.click();
  await expect(add).toHaveAttribute('aria-expanded', 'true');
}

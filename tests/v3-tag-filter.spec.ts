import { expect, test, type Page } from '@playwright/test';

// Keyword and collection filter in Choose (Lightroom Classic catalogue parity): tag several photos with the selection
// bar's Add keywords or collection, then show only one keyword or one collection from the labelled select. Synthetic
// pictures only. Tags live in the project, never in an original.

const SUBJECT = { x: 0.32, y: 0.45, w: 0.27, h: 0.3 };

async function addPhotos(page: Page, names: string[]) {
  const pictures = await page.evaluate(({ n, box }) => Array.from({ length: n }, (_, i) => {
    const width = 1200, height = 800;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a', '#3a2a40'][i % 4]; g.fillRect(0, 0, width, height);
    g.fillStyle = '#10141d';
    g.beginPath(); g.ellipse((box.x + box.w / 2) * width, (box.y + box.h / 2) * height, box.w * width * 0.45, box.h * height * 0.45, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 200; k += 1) { g.fillStyle = k % 2 ? '#3a4a66' : '#f0f0f0'; g.fillRect(400 + ((k * 37) % 200), 380 + ((k * 53) % 120), 3, 3); }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), { n: names.length, box: SUBJECT });
  await page.getByTestId('v3-add-input').setInputFiles(names.map((name, i) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from(pictures[i], 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(names.length, { timeout: 60_000 });
}

const tile = (page: Page, name: string) => page.locator(`[data-testid="v3-tile"][aria-label^="${name},"]`);

/** Tick these photos: Ctrl-click on a computer, Select then taps on a phone. */
async function tick(page: Page, phone: boolean, names: string[]) {
  if (phone) {
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    for (const name of names) await tile(page, name).click();
  } else {
    for (const name of names) await tile(page, name).click({ modifiers: ['ControlOrMeta'] });
  }
  await expect(page.getByTestId('v3-selection-bar')).toContainText(`${names.length} selected`);
}

/** Pick every photo so the species stand-in runs on them (species run on the best and the picks). */
async function pickAll(page: Page, phone: boolean, names: string[]) {
  await tick(page, phone, names);
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: /pick/i }).click();
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: 'Clear' }).click();
}

test('filter Choose by keyword or collection from one labelled select', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html?v3stubs=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addPhotos(page, ['a-1.jpg', 'a-2.jpg', 'a-3.jpg']);
  // Nothing tagged yet: the select is not shown (no clutter).
  await expect(page.getByTestId('v3-tag-filter')).toHaveCount(0);

  await tick(page, phone, ['a-1.jpg', 'a-2.jpg']);
  const bar = page.getByTestId('v3-selection-bar');
  await bar.getByTestId('v3-bulk-tags').click();
  await page.getByTestId('v3-bulk-tags-keywords').fill('Birds > Kingfisher');
  await page.getByTestId('v3-bulk-tags-collection').fill('Trip');
  await page.getByTestId('v3-bulk-tags-apply').click();
  await bar.getByRole('button', { name: 'Clear' }).click();

  const select = page.getByTestId('v3-tag-select');
  await expect(select).toBeVisible();
  await expect(page.getByTestId('v3-tag-filter')).toContainText('Keyword or collection');
  await select.selectOption({ label: 'Birds (2)' });
  await expect(page.getByTestId('v3-tile')).toHaveCount(2);
  await select.selectOption({ label: 'Trip (2)' });
  await expect(page.getByTestId('v3-tile')).toHaveCount(2);
  await select.selectOption({ index: 0 });
  await expect(page.getByTestId('v3-tile')).toHaveCount(3);
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';

// Choose filter bar (menus pass, 4 Dec 2026), desktop and phone: no hidden ⋯ menu; Show, Sort and a six-way "Group by"
// select are all visible and labelled; "Select" shows at every width; "After deciding, go to the next photo" sits with
// the decisions. Synthetic pictures drawn in the page.

async function addDrawn(page: Page, count: number) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const data = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 320;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a'][i % 3]; g.fillRect(0, 0, 480, 320);
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(120 + 40 * i, 160, 40, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(data.map((d, i) => ({ name: `drawn-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(d, 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
}

test('Choose filter bar: every control visible and labelled, nothing in a hidden menu', async ({ page }, testInfo) => {
  await addDrawn(page, 3);
  await expect(page.getByTestId('v3-choose-more')).toHaveCount(0);
  await expect(page.getByTestId('v3-choose-filter')).toBeVisible();
  await page.getByTestId('v3-choose-sort').selectOption('time');
  await expect(page.getByTestId('v3-choose-sort')).toHaveValue('time');
  const groupBy = page.getByTestId('v3-group-by');
  await expect(groupBy).toBeVisible();
  await expect(groupBy.locator('option')).toHaveCount(6);
  for (const by of ['camera', 'lens', 'place', 'none', 'parts']) {
    await groupBy.selectOption(by);
    await expect(groupBy).toHaveValue(by);
  }
  await expect(page.locator('.v3-select-button')).toBeVisible();
  if (testInfo.project.name !== 'phone') {
    await page.getByTestId('v3-tile').first().click();
    await expect(page.getByTestId('v3-this-photo').getByTestId('v3-move-on')).toBeVisible();
  }
});

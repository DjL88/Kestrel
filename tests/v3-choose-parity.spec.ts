import { expect, test, type Page } from '@playwright/test';

// InFlight V3 Choose gets V2's culling refinements back, simpler (owner, 1 Dec 2026), on desktop and phone: Undo and
// Redo of a decision (the top bar or the thumb row, and Ctrl+Z), Search by file name, Stars and Undecided in the ⋯ menu,
// N for the next undecided photo, and Move on after a decision. Synthetic pictures drawn in the page; nothing comes from
// a camera or a person.

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

async function addDrawn(page: Page, count: number) {
  const data = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 320;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a', '#3a2a40', '#6f2b4a', '#2a5a5a'][i % 6]; g.fillRect(0, 0, 480, 320);
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(80 + 60 * i, 160, 40, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  const names = ['heron-1.jpg', 'heron-2.jpg', 'kingfisher-1.jpg', 'kingfisher-2.jpg'];
  await page.getByTestId('v3-add-input').setInputFiles(data.map((d, i) => ({ name: names[i], mimeType: 'image/jpeg', buffer: Buffer.from(d, 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
}

const tileName = async (page: Page, index: number) =>
  ((await page.getByTestId('v3-tile').nth(index).getAttribute('aria-label')) ?? '').split(',')[0];

test('Choose: Search by file name says what it found; Clear brings every photo back', async ({ page }) => {
  const errors = await open(page);
  await addDrawn(page, 4);
  const search = page.getByTestId('v3-choose-search');
  await expect(search).toHaveAttribute('title', /file name, camera or lens/);
  await search.fill('kingfisher');
  await expect(page.getByTestId('v3-tile')).toHaveCount(2);
  await expect(page.getByTestId('v3-search-note')).toContainText('2 found');
  await search.fill('kingfisher osprey');
  await expect(page.getByTestId('v3-search-note')).toContainText('None has every word. Showing photos with: kingfisher');
  await search.fill('osprey');
  await expect(page.getByTestId('v3-search-note')).toContainText('Nothing found');
  await expect(page.getByTestId('v3-tile')).toHaveCount(0);
  await page.getByTestId('v3-search-note').getByRole('button', { name: 'Clear search' }).click();
  await expect(page.getByTestId('v3-tile')).toHaveCount(4);
  await expect(page.getByTestId('v3-search-note')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Choose: a decision can be undone and redone; Undecided and Stars filters in the ⋯ menu', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  await addDrawn(page, 4);
  const first = await tileName(page, 0);

  // Tick one photo and Keep it from the selection bar (works the same on a phone and a computer).
  if (phone) {
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByTestId('v3-tile').first().click();
  } else {
    await page.getByTestId('v3-tile').first().click({ modifiers: ['Control'] });
  }
  const bar = page.getByTestId('v3-selection-bar');
  await bar.getByRole('button', { name: 'Keep' }).click();
  await expect(page.getByTestId('v3-tile').first()).toHaveAttribute('aria-label', /Kept/);

  // Undo, from the top bar (computer) or the thumb row (phone).
  const undoArea = phone ? page.getByTestId('v3-thumbrow') : page.locator('.v3-undo-redo').first();
  await undoArea.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('v3-tile').first()).not.toHaveAttribute('aria-label', /Kept/);
  // One Undo for Choose (choiceUndo.ts, #2189): a single undone decision shows in the tile, without a message.
  await undoArea.getByRole('button', { name: 'Redo' }).click();
  await expect(page.getByTestId('v3-tile').first()).toHaveAttribute('aria-label', /Kept/);

  // Undecided: the three not kept.
  const filter = page.getByRole('combobox', { name: 'Show', exact: true });
  await expect(filter.locator('option[value="undecided"]')).toContainText('(3)');
  await filter.selectOption('stars1');
  await expect(filter).toHaveAttribute('title', /yours, or the camera's/);
  await filter.selectOption('undecided');
  await expect(page.getByTestId('v3-tile')).toHaveCount(3);
  for (const label of await page.getByTestId('v3-tile').evaluateAll((tiles) => tiles.map((t) => t.getAttribute('aria-label') ?? ''))) {
    expect(label.startsWith(first)).toBe(false);
  }
  // All resets the active filter.
  await filter.selectOption('all');
  await expect(page.getByTestId('v3-tile')).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('Choose (computer): Ctrl+Z undoes a key decision; N goes to the next undecided photo; Move on after a decision', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'keys: the phone has the thumb row, checked above');
  const errors = await open(page);
  await addDrawn(page, 4);
  const tiles = page.getByTestId('v3-tile');
  await tiles.first().click();
  await page.keyboard.press('x');
  await expect(tiles.first()).toHaveAttribute('aria-label', /Set aside/);
  await page.keyboard.press('Control+z');
  await expect(tiles.first()).not.toHaveAttribute('aria-label', /Set aside/);
  await page.keyboard.press('Control+Shift+z');
  await expect(tiles.first()).toHaveAttribute('aria-label', /Set aside/);

  // N: the next photo with no decision (the second); Shift+N back finds none before it.
  await page.keyboard.press('n');
  await expect(tiles.nth(1)).toHaveClass(/is-selected/);
  await page.keyboard.press('Shift+N');
  await expect(page.getByTestId('v3-message').last()).toContainText('No undecided photos that way.');

  // Move on: Keep on the second goes to the third by itself.
  await page.getByTestId('v3-move-on').check();
  await page.keyboard.press('Escape');
  await tiles.nth(1).click();
  await page.keyboard.press('p');
  await expect(tiles.nth(1)).toHaveAttribute('aria-label', /Kept/);
  await expect(tiles.nth(2)).toHaveClass(/is-selected/);

  // Ctrl+F goes to Search.
  await page.keyboard.press('Control+f');
  await expect(page.getByTestId('v3-choose-search')).toBeFocused();
  expect(errors).toEqual([]);
});

test('Choose: the This photo panel has headed sections; the selection bar has labelled stars, Copy edit and Paste edit with a reason', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the This photo panel is a computer and tablet panel');
  const errors = await open(page);
  await addDrawn(page, 4);
  await page.getByTestId('v3-tile').first().click();
  const panel = page.getByTestId('v3-this-photo');
  for (const name of ['Details', 'Subject', 'Your decision', 'Check']) await expect(panel.getByRole('heading', { name })).toBeVisible();
  await expect(panel.getByTestId('v3-loupe-actions').getByRole('button', { name: /^Keep/ })).toBeVisible();

  await page.getByTestId('v3-tile').first().click({ modifiers: ['Control'] });
  await page.getByTestId('v3-tile').nth(1).click({ modifiers: ['Control'] });
  const bar = page.getByTestId('v3-selection-bar');
  await expect(bar).toContainText('2 selected');
  await bar.getByRole('button', { name: 'Give 3 stars' }).click();
  await expect(bar.getByRole('button', { name: 'Remove stars' })).toHaveAttribute('aria-pressed', 'true');
  // Greyed with the reason written beside it, never just missing.
  await expect(bar.getByTestId('v3-selection-paste')).toBeDisabled();
  await expect(bar.getByTestId('v3-selection-paste-reason')).toHaveText('Copy an edit first');
  expect(errors).toEqual([]);
});

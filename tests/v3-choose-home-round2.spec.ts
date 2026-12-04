import { expect, test, type Page } from '@playwright/test';

// InFlight V3 round 2 (owner feedback on 680 of their own photos, 30 Nov 2026), desktop and phone: the full logo and
// other places on Add, Carry on named, any photo opens in Edit from Choose (double-click, right-click or long press, and
// the menu key), Best of bursts told apart from Picked, the camera's rating in Show and Group by Camera in the ⋯ menu, a slim
// Edit-picks bar, 4 to 6 columns at 1440 px, the empty "This photo" panel taking no room, and the Jobs list (Running,
// then Done folded). Synthetic pictures drawn in the page; nothing comes from a camera or a person.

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
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(120 + 40 * i, 160, 40, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(data.map((d, i) => ({ name: `drawn-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(d, 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
}

test('Add: the full logo, one "Add your photos" list (Add photos first until another way is used), and Carry on names the shoot', async ({ page }) => {
  const errors = await open(page);
  const logo = page.getByTestId('v3-home-logo');
  await expect(logo).toBeVisible();
  await expect(logo).toHaveAttribute('aria-label', 'InFlight');
  const width = await logo.locator('img:visible').evaluate((img) => (img as HTMLImageElement).naturalWidth);
  expect(width).toBeGreaterThan(200); // the horizontal logo, not the small mark
  const ways = page.getByTestId('v3-add-ways');
  await expect(ways).toContainText('Add your photos');
  await expect(ways).toHaveAttribute('data-first', 'photos');
  await expect(page.getByTestId('v3-add-connect')).toContainText('Connect a drive');
  for (const button of await ways.locator('.v3-add-actions').getByRole('button').all()) expect(await button.getAttribute('title')).toBeTruthy();

  await addDrawn(page, 3);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Add/ }).click();
  const name = page.getByTestId('v3-carry-on-name');
  await expect(name).toBeVisible();
  await expect(name).toHaveText(/^Carry on with .+/);
  await expect(page.getByTestId('v3-carry-on')).toContainText('3 photos');
  expect(errors).toEqual([]);
});

test('Choose: Best of bursts and Picked are told apart; any photo opens in Edit and joins the picks, saying so', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  await addDrawn(page, 4);
  await expect(page.getByRole('combobox', { name: 'Show' }).locator('option[value="best"]')).toContainText('Best of bursts');
  const picked = page.getByRole('combobox', { name: 'Show' }).locator('option[value="picks"]');
  await expect(picked).toContainText('Picked');
  await expect(picked).toContainText('0');
  await expect(page.getByRole('button', { name: /^Edit \d+ picks?\b/ })).toBeVisible();

  const tile = page.getByTestId('v3-tile').nth(1);
  const tileName = ((await tile.getAttribute('aria-label')) ?? '').split(',')[0];
  if (phone) {
    // A long press opens the photo's menu; Edit is first.
    const box = (await tile.boundingBox())!;
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y)!;
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true }));
    }, { x: box.x + box.width / 2, y: box.y + box.height / 3 });
    const menu = page.getByTestId('v3-choose-menu');
    await expect(menu).toBeVisible({ timeout: 3_000 });
    await page.evaluate(() => document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
    await expect(menu.getByRole('menuitem').first()).toHaveText(/^Edit/);
    for (const item of await menu.getByRole('menuitem').all()) {
      expect(await item.getAttribute('title')).toBeTruthy();
      expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await menu.getByRole('menuitem').first().click();
  } else {
    // Right-click: the menu, Edit first, every item with a tooltip; Esc closes it and gives the grid back.
    await tile.click({ button: 'right' });
    const menu = page.getByTestId('v3-choose-menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem').first()).toHaveText(/^Edit \(adds to picks\)/);
    for (const item of await menu.getByRole('menuitem').all()) expect(await item.getAttribute('title')).toBeTruthy();
    // The board's groups: Decide with the photo's own decision ticked (nothing decided yet), and five stars.
    await expect(menu.getByRole('menuitemradio', { name: /^Undecided/ })).toHaveAttribute('aria-checked', 'true');
    await expect(menu.getByTestId('v3-choose-menu-stars').getByRole('menuitemradio')).toHaveCount(5);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    // Double-click opens it in Edit straight away.
    await tile.dblclick();
  }
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', 'edit', { timeout: 30_000 });
  await expect(page.getByText('Added to picks. Opening Edit.')).toBeVisible();
  await expect(page.getByTestId('v3-edit-position')).toContainText(tileName, { timeout: 60_000 });

  // Back in Choose, Picked counts it.
  await page.getByRole('button', { name: /^Choose$/ }).first().click();
  await expect(page.getByRole('combobox', { name: 'Show' }).locator('option[value="picks"]')).toContainText('1');
  if (!phone) {
    // The menu key on the selected photo opens its menu too.
    await page.getByTestId('v3-tile').first().click();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByTestId('v3-choose-menu')).toBeVisible();
    await expect(page.getByTestId('v3-choose-menu').getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape');
  }
  expect(errors).toEqual([]);
});

test('Choose: one Show selector for counts and camera ratings; Group by Camera stays in More', async ({ page }, testInfo) => {
  const errors = await open(page);
  await addDrawn(page, 3);
  const filter = page.getByRole('combobox', { name: 'Show', exact: true });
  await expect(filter).toHaveCount(1);
  await expect(filter.locator('option:checked')).toHaveText('All (3)');
  const camera = filter.locator('optgroup[label="In-camera rating"]');
  for (const word of ['★1+', '★3+', '★5', 'Rejected']) await expect(camera).toContainText(word);
  if (testInfo.project.name === 'phone') {
    expect((await filter.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await filter.selectOption('camera3');
  await expect(page.getByTestId('v3-tile')).toHaveCount(0); // drawn pictures carry no camera rating: unknown stays unknown
  await expect(filter.locator('option:checked')).toHaveText('In-camera rating: ★3+ (0)');
  if (testInfo.project.name === 'phone') await filter.selectOption('all');
  else {
    await filter.focus();
    await filter.press('Home');
    await expect(filter).toBeFocused();
  }
  await expect(filter).toHaveValue('all');
  await expect(page.getByTestId('v3-tile')).toHaveCount(3);
  await page.getByTestId('v3-choose-more').click();
  await page.getByTestId('v3-choose-more-menu').locator('[data-group-by="camera"]').click();
  await expect(page.locator('.v3-segmented [data-group-by="camera"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('v3-group-current')).toHaveText('Camera not known');
  await page.locator('.v3-segmented [data-group-by="parts"]').click();
  expect(errors).toEqual([]);
});

test('Choose layout at 1440 px: 4 to 6 columns, the empty panel takes no room, Edit-picks bar one row of 56 px or less', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'computer layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = await open(page);
  await addDrawn(page, 12);
  const grid = page.getByTestId('v3-grid');
  const columns = async () => page.getByTestId('v3-tile').evaluateAll((tiles) => new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().left))).size);
  await expect(page.getByTestId('v3-dock-panel')).toHaveCount(0); // nothing selected: no empty "This photo" panel
  const wide = await columns();
  expect(wide).toBeGreaterThanOrEqual(4);
  expect(wide).toBeLessThanOrEqual(6);
  await page.getByTestId('v3-tile').first().click();
  await expect(page.getByTestId('v3-dock-panel')).toBeVisible();
  const withPanel = await columns();
  expect(withPanel).toBeGreaterThanOrEqual(4);
  expect(withPanel).toBeLessThanOrEqual(6);
  const bar = (await page.getByTestId('v3-pickbar').boundingBox())!;
  expect(bar.height).toBeLessThanOrEqual(56);
  // While the import notice is visible its band is reserved; it must never cover the grid.
  const messages = page.getByTestId('v3-message');
  if (await messages.count()) {
    const notice = messages.first();
    await expect.poll(async () => {
      const [gridBox, noticeBox] = await Promise.all([grid.boundingBox(), notice.boundingBox()]);
      return noticeBox && gridBox ? gridBox.y + gridBox.height - noticeBox.y : 0;
    }).toBeLessThanOrEqual(1);
  }
  // Once notices clear, the grid fills the height left over and reaches the bar.
  await expect(messages).toHaveCount(0);
  await expect.poll(async () => {
    const gridBox = (await grid.boundingBox())!;
    return bar.y - (gridBox.y + gridBox.height);
  }).toBeLessThan(16);
  // No text under 11 px in Choose.
  const smallest = await page.getByTestId('v3-choose').evaluate((root) => {
    let least = Infinity;
    for (const element of root.querySelectorAll<HTMLElement>('*')) {
      if (!element.childNodes.length || ![...element.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim())) continue;
      if (!element.getClientRects().length) continue;
      least = Math.min(least, parseFloat(getComputedStyle(element).fontSize));
    }
    return least;
  });
  expect(smallest).toBeGreaterThanOrEqual(11);
  console.log(`[round2] columns ${wide} without the panel, ${withPanel} with it; Edit-picks bar ${bar.height} px; smallest text ${smallest} px`);
  expect(errors).toEqual([]);
});

test('Jobs: the button opens the running list (Running, then Done folded), never "Receipts"', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  await addDrawn(page, 2);
  // No Jobs tab (owner, 30 Nov 2026): the Jobs line on a phone, the Jobs bar's list button on a computer.
  await page.getByTestId(phone ? 'v3-jobs-line' : 'v3-jobs-toggle').click();
  const list = phone ? page.getByTestId('v3-jobs-sheet') : page.getByTestId('v3-jobs-list');
  await expect(list).toBeVisible();
  await expect(list).toContainText('Running');
  await expect(list).toContainText('Done');
  await expect(list).not.toContainText('Receipts');
  await expect(list.getByTestId('v3-jobs-done')).not.toHaveAttribute('open', '');
  expect(errors).toEqual([]);
});

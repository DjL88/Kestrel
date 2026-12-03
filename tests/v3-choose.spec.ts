import { expect, test, type Page } from '@playwright/test';
import { mosaic, withPreview } from './rawFixture';

// InFlight V3 "Places" Choose (package P4): a full cull with keys only, captions never on the thumbnail, a swipe never
// decides, the focus check at 100% says what it shows, Group by with rename/split/merge, Your choice, Select, and the
// primary in thumb reach on a phone. Synthetic pictures are drawn in the page (and one synthetic DNG mosaic with a drawn
// preview inside); nothing comes from a camera or a person. Screenshots go to P4_SHOTS when it is set.

const SHOTS = process.env.P4_SHOTS;

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

/** Drawn JPEGs, each a different scene so they never stack as one burst; `big` makes one large picture for 100%. */
async function drawn(page: Page, count: number, width = 600, height = 400): Promise<Buffer[]> {
  const data = await page.evaluate(({ n, w, h }) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext('2d')!;
    const gradient = g.createLinearGradient(0, 0, w, h);
    gradient.addColorStop(0, ['#2b4a6f', '#1f3b2a', '#5a3a2a', '#3a2a40', '#6f2b4a', '#2a5a5a'][i % 6]);
    gradient.addColorStop(1, ['#d9b37a', '#9ac0e0', '#e0e0a0', '#c0a0e0', '#a0e0c0', '#e0a0a0'][i % 6]);
    g.fillStyle = gradient; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 40; k += 1) { // fine detail, so 100% has something to show
      g.strokeStyle = k % 2 ? '#111' : '#eee'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(w * 0.35 + k * 3, h * 0.3); g.lineTo(w * 0.35 + k * 3, h * 0.7); g.stroke();
    }
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(w * (0.3 + 0.07 * i), h / 2, Math.min(w, h) / 10, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), { n: count, w: width, h: height });
  return data.map((d) => Buffer.from(d, 'base64'));
}

async function addPhotos(page: Page, count: number, extra: { name: string; mimeType: string; buffer: Buffer }[] = []) {
  const pictures = await drawn(page, count);
  await page.getByTestId('v3-add-input').setInputFiles([
    ...pictures.map((buffer, i) => ({ name: `drawn-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer })),
    ...extra,
  ]);
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  // Show every frame, so each drawn picture is its own tile.
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(count + extra.length, { timeout: 60_000 });
}

const tile = (page: Page, name: string) => page.locator(`[data-testid="v3-tile"][aria-label^="${name},"]`);

test('a full cull with keys only: P and F keep, X sets aside, stars, U clears; each decision shows at once', async ({ page }) => {
  const errors = await open(page);
  await addPhotos(page, 5);
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('ArrowRight'); // nothing selected yet: the first photo
  await page.keyboard.press('p');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('f');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('x');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Digit4');
  await page.keyboard.press('End');
  await page.keyboard.press('p');
  await page.keyboard.press('u');
  const tiles = page.getByTestId('v3-tile');
  await expect(tiles.nth(0)).toHaveAttribute('aria-label', /Kept/);
  await expect(tiles.nth(1)).toHaveAttribute('aria-label', /Kept/);
  await expect(tiles.nth(2)).toHaveAttribute('aria-label', /Set aside/);
  await expect(tiles.nth(3)).toHaveAttribute('aria-label', /4 of 5 stars/);
  await expect(tiles.nth(4)).not.toHaveAttribute('aria-label', /Kept|Set aside/);
  // Words, never colour alone: the caption under the thumbnail says it.
  await expect(tiles.nth(2).getByTestId('v3-tile-caption')).toContainText('Set aside');

  // Your choice: the two keeps and the starred photo (never the one set aside), and the tier is untouched.
  const filter = page.getByRole('combobox', { name: 'Show', exact: true });
  await expect(filter.locator('option[value="yours"]')).toContainText('(3)');
  await filter.selectOption('yours');
  await expect(tiles).toHaveCount(3);
  await filter.selectOption('setAside');
  await expect(tiles).toHaveCount(1);
  await filter.selectOption('all');

  // A decision shows within 100 ms of the key (measured in the page: key event to the tile's words changing).
  const ms = await page.evaluate(async () => {
    const grid = document.querySelector<HTMLElement>('[data-testid="v3-grid"]')!;
    grid.focus();
    const target = document.querySelectorAll<HTMLElement>('[data-testid="v3-tile"]')[4];
    const start = performance.now();
    grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', code: 'KeyX', bubbles: true }));
    for (;;) {
      if (/Set aside/.test(target.getAttribute('aria-label') ?? '')) return performance.now() - start;
      if (performance.now() - start > 2000) return Infinity;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  });
  console.log(`[p4] decision shown in ${ms.toFixed(1)} ms`);
  expect(ms).toBeLessThanOrEqual(100);
  expect(errors).toEqual([]);
});

test('Enter on a pick opens that photo in Edit, not the first pick', async ({ page }) => {
  const errors = await open(page);
  await addPhotos(page, 3);
  // A tile shows before its photo is measured, and the Edit button offers only measured photos (it says how many):
  // wait until it offers all of them, or a slow run picks fewer.
  await page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first().click({ timeout: 120_000 });
  const position = page.getByTestId('v3-edit-position');
  await expect(position).toContainText(/^1 of 3/, { timeout: 60_000 });
  const first = ((await position.textContent()) ?? '').split(' · ')[1];
  await page.getByRole('button', { name: /^Choose$/ }).first().click();
  // Pick a photo other than the one Edit opened first, by keys, and press Enter.
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 30_000 });
  const names = (await page.getByTestId('v3-tile').evaluateAll((tiles) => tiles.map((t) => (t.getAttribute('aria-label') ?? '').split(',')[0])));
  const target = names.findIndex((name) => name !== first);
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Home');
  for (let i = 0; i < target; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(position).toContainText(` · ${names[target]}`, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('captions sit under the thumbnail, never inside its box', async ({ page }) => {
  await open(page);
  await addPhotos(page, 4);
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('p');
  await page.keyboard.press('Digit3');
  for (const t of await page.getByTestId('v3-tile').all()) {
    const picture = (await t.getByTestId('v3-tile-picture').boundingBox())!;
    const caption = (await t.getByTestId('v3-tile-caption').boundingBox())!;
    expect(caption.y).toBeGreaterThanOrEqual(picture.y + picture.height - 0.5);
    // Nothing but the picture itself is inside the thumbnail's box.
    expect(await t.getByTestId('v3-tile-picture').locator(':scope > :not(img)').count()).toBe(0);
  }
});

test('focus check at 100%: the camera preview inside a RAW, labelled, in 300 ms or less; Esc closes', async ({ page }) => {
  await open(page);
  const [preview] = await drawn(page, 1, 2400, 1600);
  await addPhotos(page, 1, [{ name: 'synthetic-raw.dng', mimeType: 'image/x-adobe-dng', buffer: withPreview(mosaic, preview) }]);
  const raw = tile(page, 'synthetic-raw.dng');
  await raw.click();
  if (await page.getByTestId('v3-large').isVisible()) await page.keyboard.press('Escape');
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('z');
  const label = page.getByTestId('v3-focus-label');
  await expect(label).toContainText('Camera preview at 100%, before editing', { timeout: 10_000 });
  await expect(page.getByTestId('v3-focus-canvas')).toBeVisible();
  const ms = await page.evaluate(() => {
    const marks = performance.getEntriesByName('v3:focus-check') as PerformanceMark[];
    return (marks[marks.length - 1]?.detail as { ms?: number } | undefined)?.ms ?? null;
  });
  console.log(`[p4] focus check took ${ms} ms`);
  expect(ms).not.toBeNull();
  expect(ms!).toBeLessThanOrEqual(300);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/focus-check-${test.info().project.name}.png` });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-focus-check')).toBeHidden();
  // A JPEG says it is the file itself.
  await page.getByTestId('v3-tile').first().click();
  if (await page.getByTestId('v3-large').isVisible()) await page.keyboard.press('Escape');
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('z');
  await expect(label).toContainText('The file at 100%, before editing');
});

test('Group by: parts of the day, renamed, split and merged; None shows one list', async ({ page }, info) => {
  await open(page);
  await addPhotos(page, 4);
  await expect(page.locator('[data-group-by="parts"]')).toHaveAttribute('aria-pressed', 'true');
  const groups = page.getByTestId('v3-grid-group');
  const before = await groups.count();
  expect(before).toBeGreaterThanOrEqual(1);
  const grid = page.getByTestId('v3-grid');
  const headers = page.getByTestId('v3-grid-group-header');
  await expect(grid.getByRole('button', { name: 'Rename' })).toHaveCount(0); // not an interactive child of the listbox
  await expect(page.getByTestId('v3-group-actions').getByRole('button', { name: /Rename|Split here/ })).toHaveCount(0);
  // The first header aligns with its virtual group; keyboard Rename has its own dialog and focus return.
  const firstRename = headers.first().getByRole('button', { name: 'Rename' });
  const firstHeaderBox = (await headers.first().boundingBox())!;
  expect(Math.abs(firstHeaderBox.y - (await groups.first().boundingBox())!.y)).toBeLessThan(2);
  if (info.project.name === 'phone') expect((await firstRename.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await firstRename.press('Enter');
  const dialog = page.getByTestId('v3-rename-group');
  const name = dialog.getByLabel('Name for this group');
  await expect(name).toBeFocused();
  await name.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(firstRename).toBeFocused();
  await firstRename.press('Enter');
  await name.fill('Ceremony');
  await name.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(firstRename).toBeFocused();
  await expect(page.getByTestId('v3-group-current')).toHaveText('Ceremony');
  await expect(groups.first()).toHaveAttribute('aria-label', /^Ceremony,/);
  await expect(groups.first().locator('.v3-group-head')).toHaveText(/^Ceremony/);
  // Split at the last photo of the first group, then merge back.
  const lastOfFirst = groups.first().getByTestId('v3-tile').last();
  await lastOfFirst.click();
  if (await page.getByTestId('v3-large').isVisible()) await page.keyboard.press('Escape');
  const firstCount = await groups.first().getByTestId('v3-tile').count();
  test.skip(firstCount < 2, 'the drawn pictures fell into one-photo parts; split needs two');
  await grid.evaluate(element => { element.scrollTop = 0; });
  const ceremony = headers.and(page.getByRole('group', { name: /^Ceremony,/ }));
  const localSplit = ceremony.getByRole('button', { name: 'Split here' });
  await expect(localSplit).toBeEnabled();
  if (info.project.name === 'phone') await localSplit.tap(); else await localSplit.click();
  await expect(groups).toHaveCount(before + 1);

  // Rename the other group without changing the current photo or accidentally splitting that group.
  await grid.evaluate(element => { element.scrollTop = 0; });
  await expect(ceremony.getByRole('button', { name: 'Split here' })).toBeDisabled();
  const selected = grid.locator('[data-testid="v3-tile"][aria-selected="true"]');
  const chosen = await selected.getAttribute('data-photo-id');
  const renameOther = ceremony.getByRole('button', { name: 'Rename' });
  if (info.project.name === 'phone') await renameOther.tap(); else await renameOther.click();
  await name.fill('Before ceremony');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(groups.first()).toHaveAttribute('aria-label', /^Before ceremony,/);
  await expect(selected).toHaveAttribute('data-photo-id', chosen!);
  await page.getByTestId('v3-group-actions').getByRole('button', { name: 'Merge with previous' }).click();
  await expect(groups).toHaveCount(before);
  await page.locator('[data-group-by="none"]').click();
  await expect(page.getByTestId('v3-group-actions')).toHaveCount(0);
  await expect(headers).toHaveCount(0);
  await expect(page.getByTestId('v3-tile')).toHaveCount(4);
  await page.locator('[data-group-by="parts"]').click();
});

test('phone: full-screen decide view, up and down change photo, a swipe never decides, Select, and the primary in thumb reach', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'the phone view is checked on the phone project');
  await open(page);
  await addPhotos(page, 4);
  const viewport = page.viewportSize()!;
  const primary = page.getByRole('button', { name: /^Edit \d+ picks?\b/ });
  await expect(primary).toHaveCount(1);
  expect((await primary.boundingBox())!.y).toBeGreaterThan(viewport.height * 0.66);
  // −/+ stepper beside it.
  const more = page.getByRole('button', { name: 'More', exact: true });
  const label = await primary.textContent();
  if (await more.isEnabled()) { await more.click(); await expect(primary).not.toHaveText(label!); }

  await page.getByTestId('v3-tile').first().tap();
  const large = page.getByTestId('v3-large');
  await expect(large).toBeVisible();
  await expect(large.getByText(/^1 of 4/)).toBeVisible();
  const flick = async (dx: number, dy: number) => {
    const box = (await page.getByTestId('v3-large-flick').boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let k = 1; k <= 6; k += 1) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * k) / 6, y: y + (dy * k) / 6 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  };
  await flick(0, -160); // up: next
  await expect(large.getByText(/^2 of 4/)).toBeVisible();
  await flick(-180, 0); // sideways: nothing
  await expect(large.getByText(/^2 of 4/)).toBeVisible();
  await large.getByRole('button', { name: 'Previous photo' }).click(); // after CDP touches, a mouse click (the same handler)
  await expect(large.getByText(/^1 of 4/)).toBeVisible();
  // No swipe ever decided anything.
  for (const t of await page.getByTestId('v3-tile').all()) await expect(t).not.toHaveAttribute('aria-label', /Kept|Set aside/);
  // The decide bar sits under the photo, in the bottom third, with 48 px targets.
  const keep = large.getByRole('button', { name: /^Keep/ });
  const keepBox = (await keep.boundingBox())!;
  expect(keepBox.height).toBeGreaterThanOrEqual(44);
  expect(keepBox.y).toBeGreaterThan(viewport.height * 0.6);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-decide.png` });
  await keep.click();
  await expect(keep).toHaveAttribute('aria-pressed', 'true');
  await large.getByRole('button', { name: /^Back/ }).click();
  await expect(large).toBeHidden();

  // Select: several at once.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByTestId('v3-tile').nth(2).click();
  await page.getByTestId('v3-tile').nth(3).click();
  const bar = page.getByTestId('v3-selection-bar');
  await expect(bar).toContainText('2 selected');
  await bar.getByRole('button', { name: /^Set aside/ }).click();
  await expect(page.getByTestId('v3-tile').nth(3)).toHaveAttribute('aria-label', /Set aside/);
  await bar.getByRole('button', { name: 'Clear' }).click();
  await expect(bar).toBeHidden();
});

test('screens for the owner (only with P4_SHOTS)', async ({ page }, testInfo) => {
  test.skip(!SHOTS, 'screenshots only when P4_SHOTS is set');
  const phone = testInfo.project.name === 'phone';
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await open(page);
  await addPhotos(page, 12);
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('p');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Digit3');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('x');
  await page.keyboard.press('ArrowLeft');
  await page.screenshot({ path: `${SHOTS}/choose-${testInfo.project.name}.png` });
  await page.getByTestId('v3-choose-more').click();
  await page.screenshot({ path: `${SHOTS}/choose-menu-${testInfo.project.name}.png` });
  await page.getByTestId('v3-choose-more').click();
  await page.locator('[data-group-by="subjects"]').click();
  await expect(page.getByText(/Approximate: by subject colour and shape/)).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: `${SHOTS}/choose-subjects-${testInfo.project.name}.png` });
  await page.locator('[data-group-by="parts"]').click();
  if (!phone) {
    await page.getByTestId('v3-grid').focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('v3-large')).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/choose-large-desktop.png` });
    await page.keyboard.press('Escape');
  }
});

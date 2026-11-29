import { expect, test, type Locator, type Page } from '@playwright/test';

// End of a cull (preview `shootMoments`, off by default): when the person decides the last photo still to review, a quiet
// card says every photo has a decision and offers next steps. It never takes focus, never blocks a key, and goes away
// with Close, Esc inside it, or as soon as a photo is to review again. It shows at most once per project in a session.
const FLAG = 'kestrel.preview.shoot-moments.v1';
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function projectWithThree(page: Page): Promise<{ root: Locator; options: Locator }> {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel(/name/i).first().fill('Cull done check');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const pngs = await page.evaluate(() => ['#222', '#555', '#888'].map((fill) => {
    const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 100;
    const ctx = canvas.getContext('2d')!; ctx.fillStyle = fill; ctx.fillRect(0, 0, 160, 100);
    return canvas.toDataURL('image/png').split(',')[1];
  }));
  const chooser = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: /^Import/ }).first().click();
  await (await chooser).setFiles(['a-shot.png', 'b-shot.png', 'c-shot.png'].map((name, i) => ({ name, mimeType: 'image/png', buffer: Buffer.from(pngs[i], 'base64') })));
  const options = root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option');
  await expect(options).toHaveCount(3, { timeout: 30000 });
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(3\)/);
  return { root, options };
}

/** Flag the first photo and set the other two aside, one key press each. */
async function cullAll(page: Page, root: Locator, options: Locator) {
  await options.first().click();
  await page.keyboard.press('f');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(2\)/);
  await options.nth(1).click();
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('x');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(1\)/);
  await expect(root.getByTestId('cull-done-card')).toHaveCount(0);
  await options.nth(2).click();
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('x');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(0\)/);
}

const selectedName = (options: Locator) => options.evaluateAll((items) =>
  items.find((item) => item.getAttribute('aria-selected') === 'true')?.textContent ?? '');

const desktopOnly = ({}, testInfo: { project: { name: string } }) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop filmstrip and keyboard cull; the phone check is below.');
};

const focusOnBody = (page: Page) => page.evaluate(() => document.activeElement === document.body || document.activeElement === null);

test('switched on: deciding the last photo shows the card, keys carry on, Esc inside closes it and keeps focus', async ({ page }, testInfo) => {
  desktopOnly({}, testInfo);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((key) => localStorage.setItem(key, '1'), FLAG);
  const { root, options } = await projectWithThree(page);
  // Nothing is shown for a project that still has photos to review.
  await expect(root.getByTestId('cull-done-card')).toHaveCount(0);
  await cullAll(page, root, options);

  const card = root.getByTestId('cull-done-card');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('aria-label', 'Cull finished');
  await expect(card).toContainText('Every photo has a decision.');
  await expect(root.getByTestId('cull-done-counts')).toHaveText('3 photos: 1 flagged, 2 set aside');
  // The words are announced from their own status line, apart from the buttons.
  await expect(root.getByTestId('cull-done-status')).toHaveText('Every photo has a decision. 3 photos: 1 flagged, 2 set aside');
  await expect(root.getByTestId('cull-done-status')).toHaveAttribute('role', 'status');
  await expect(card.getByRole('button')).not.toHaveCount(0);
  // Finish best stays on the filmstrip: the card does not repeat it.
  await expect(card.getByTestId('finish-best-button')).toHaveCount(0);
  // No movement: nothing animates or transitions in, with reduced motion as without.
  const motion = await card.evaluate((el) => { const s = getComputedStyle(el); return `${s.animationName}|${s.transitionDuration}`; });
  expect(motion).toBe('none|0s');

  // Not a dialog: focus stayed where it was, and the arrow keys still move between photos.
  expect(await card.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  const before = await selectedName(options);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => selectedName(options)).not.toBe(before);
  // Esc outside the card belongs to the rest of the editor and leaves the card alone.
  await page.keyboard.press('Escape');
  await expect(card).toBeVisible();

  // Keyboard reachable: its buttons take focus, and Esc inside the card closes it. Focus goes back to the photo being
  // culled, not to the top of the page.
  await card.getByTestId('cull-done-close').focus();
  await expect(card.getByTestId('cull-done-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  expect(await focusOnBody(page)).toBe(false);
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="option"][aria-selected="true"]')))).toBe(true);
  // Nothing was decided or changed by the card.
  await root.getByTestId('decision-filter-all').click();
  await expect(root.getByTestId('decision-filter-flagged')).toHaveText(/Flagged \(1\)/);
  await expect(root.getByTestId('decision-filter-set-aside')).toHaveText(/Set aside \(2\)/);
});

test('switched on: Undo hides the card, and reworking a decision does not bring it back or announce it again', async ({ page }, testInfo) => {
  desktopOnly({}, testInfo);
  await page.addInitScript((key) => localStorage.setItem(key, '1'), FLAG);
  const { root, options } = await projectWithThree(page);
  await cullAll(page, root, options);
  const card = root.getByTestId('cull-done-card');
  const status = root.getByTestId('cull-done-status');
  await expect(card).toBeVisible();

  // Undo puts the last photo back to review, so the cull is not finished and the card goes.
  await page.keyboard.press(`${MOD}+z`);
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(1\)/);
  await expect(card).toHaveCount(0);
  await expect(status).toHaveText('');

  // Deciding it again finishes the cull again, but the card has had its moment for this project: it stays away.
  await root.getByTestId('decision-filter-to-review').click();
  await expect(options).toHaveCount(1);
  await options.first().click();
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('x');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(0\)/);
  await expect(card).toHaveCount(0);
  await expect(status).toHaveText('');

  // Unflagging the flagged photo puts it back to review; flagging it again does not bring the card back either.
  await root.getByTestId('decision-filter-all').click();
  await expect(options).toHaveCount(3);
  await options.first().click();
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('f');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(1\)/);
  await page.keyboard.press('f');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(0\)/);
  await expect(root.getByTestId('decision-filter-flagged')).toHaveText(/Flagged \(1\)/);
  await expect(card).toHaveCount(0);
  await expect(status).toHaveText('');
});

test('switched on: "Show my flagged photos" clears the other filters and shows every flagged photo, best first', async ({ page }, testInfo) => {
  desktopOnly({}, testInfo);
  await page.addInitScript((key) => localStorage.setItem(key, '1'), FLAG);
  const { root, options } = await projectWithThree(page);
  await cullAll(page, root, options);
  const card = root.getByTestId('cull-done-card');
  await expect(card).toBeVisible();

  // A search and a star filter that hide the flagged photo are still on from the cull.
  await root.getByRole('button', { name: 'Search & filter photos' }).click();
  const search = root.getByRole('searchbox', { name: 'Search filename, camera, species…' });
  await search.fill('c-shot');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText(/c-shot/);
  await root.getByTestId('view-options').click();
  await root.getByTestId('view-min-rating').selectOption('4');
  await expect(options).toHaveCount(0);
  await root.getByTestId('view-options').click();
  await expect(root.getByTestId('view-options')).toHaveAttribute('aria-expanded', 'false');
  await expect(card).toBeVisible();

  await card.getByTestId('cull-done-show-flagged').focus();
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(root.getByTestId('decision-filter-flagged')).toHaveAttribute('aria-pressed', 'true');
  // Every flagged photo the card counted is shown: the search and the star filter were cleared.
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText(/a-shot/);
  await expect(root.getByTestId('view-options')).toContainText('Best first');
  await expect(root.getByTestId('view-options')).not.toContainText('4+ stars');
  await expect(search).toHaveValue('');
  // Focus moved to a photo that is shown, not to the top of the page.
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[role="option"]')))).toBe(true);
});

test('switched on, Canvas only: the end of the cull is still announced, and the card is there on the way back', async ({ page }, testInfo) => {
  desktopOnly({}, testInfo);
  await page.addInitScript((key) => localStorage.setItem(key, '1'), FLAG);
  const { root, options } = await projectWithThree(page);
  await options.first().click();
  await page.keyboard.press('f');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(2\)/);
  await options.nth(1).click();
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('x');
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(1\)/);
  await options.nth(2).click();
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true');
  // Canvas only hides the bars, the filmstrip and the card, but not the status line.
  await page.keyboard.press('l');
  await expect(root.getByRole('listbox', { name: 'Project photographs' })).toHaveCount(0);
  const status = root.getByTestId('cull-done-status');
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText('');
  await page.keyboard.press('x');
  await expect(status).toHaveText('Every photo has a decision. 3 photos: 1 flagged, 2 set aside');
  await expect(root.getByTestId('cull-done-card')).toHaveCount(0);
  await page.keyboard.press('l');
  await expect(root.getByTestId('cull-done-card')).toBeVisible();
  await expect(root.getByTestId('cull-done-counts')).toHaveText('3 photos: 1 flagged, 2 set aside');
});

test('switched off (the default): deciding the last photo shows no card', async ({ page }, testInfo) => {
  desktopOnly({}, testInfo);
  const { root, options } = await projectWithThree(page);
  await cullAll(page, root, options);
  await expect(root.getByTestId('cull-done-card')).toHaveCount(0);
  await expect(root.getByTestId('cull-done-status')).toHaveCount(0);
});

test('phone, switched on: the card fits the screen beside the filmstrip and keeps its words', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'Phone layout.');
  // The narrowest phone the plan asks for.
  await page.setViewportSize({ width: 360, height: 780 });
  await page.addInitScript((key) => localStorage.setItem(key, '1'), FLAG);
  await page.goto('/?v2&stub=1');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'Cairngorms Pinewood Stags', exact: true }).click();
  await expect(root.getByTestId('canvas-frame')).toBeVisible();
  // The demo project opens with photos still to review: opening it shows nothing.
  await expect(root.getByTestId('cull-done-card')).toHaveCount(0);
  const toReview = root.getByTestId('decision-filter-to-review');
  await toReview.click();
  await expect(toReview).toHaveAttribute('aria-pressed', 'true');
  const options = root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option');
  await options.first().click();
  await page.keyboard.press(`${MOD}+a`);
  await page.keyboard.press('x');
  const card = root.getByTestId('cull-done-card');
  await expect(card).toBeVisible();
  // A tap on a tile on a touch screen opens its actions menu; put it away before using the card.
  await page.keyboard.press('Escape');
  await expect(root.getByRole('menu', { name: 'Photo actions' })).toHaveCount(0);
  await expect(card).toBeVisible();
  await expect(root.getByTestId('cull-done-counts')).toHaveText(/^20 photos: \d+ flagged, \d+ set aside$/);
  const box = (await card.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const close = card.getByTestId('cull-done-close');
  const closeBox = (await close.boundingBox())!;
  expect(closeBox.height).toBeGreaterThanOrEqual(32);
  await close.tap();
  await expect(card).toHaveCount(0);
});

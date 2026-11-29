import { expect, test, type Locator, type Page } from '@playwright/test';

// End of a cull (preview `shootMoments`, off by default): when the person decides the last photo still to review, a quiet
// card says every photo has a decision and offers next steps. It never takes focus, never blocks a key, and goes away
// with Close, Esc inside it, or as soon as a photo is to review again.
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

test('switched on: deciding the last photo shows the card, keys carry on, Undo and Close hide it', async ({ page }, testInfo) => {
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

  // Undo puts the last photo back to review, so the cull is not finished and the card goes.
  await page.keyboard.press(`${MOD}+z`);
  await expect(root.getByTestId('decision-filter-to-review')).toHaveText(/To review \(1\)/);
  await expect(card).toHaveCount(0);
  await expect(root.getByTestId('cull-done-status')).toHaveText('');

  // Deciding it again finishes the cull again.
  await root.getByTestId('decision-filter-to-review').click();
  await expect(options).toHaveCount(1);
  await options.first().click();
  await page.keyboard.press('x');
  await expect(card).toBeVisible();
  await expect(root.getByTestId('cull-done-counts')).toHaveText('3 photos: 1 flagged, 2 set aside');

  // Keyboard reachable: its buttons take focus, and Esc inside the card closes it.
  await card.getByTestId('cull-done-close').focus();
  await expect(card.getByTestId('cull-done-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  // Nothing was decided or changed by the card.
  await root.getByTestId('decision-filter-all').click();
  await expect(root.getByTestId('decision-filter-flagged')).toHaveText(/Flagged \(1\)/);
  await expect(root.getByTestId('decision-filter-set-aside')).toHaveText(/Set aside \(2\)/);
});

test('switched on: "Show my flagged photos" shows only the flagged photos, best first', async ({ page }, testInfo) => {
  desktopOnly({}, testInfo);
  await page.addInitScript((key) => localStorage.setItem(key, '1'), FLAG);
  const { root, options } = await projectWithThree(page);
  await cullAll(page, root, options);
  const card = root.getByTestId('cull-done-card');
  await expect(card).toBeVisible();
  await card.getByTestId('cull-done-show-flagged').click();
  await expect(root.getByTestId('decision-filter-flagged')).toHaveAttribute('aria-pressed', 'true');
  await expect(options).toHaveCount(1);
  await expect(root.getByTestId('view-options')).toContainText('Best first');
  await expect(card).toHaveCount(0);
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
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const close = card.getByTestId('cull-done-close');
  const closeBox = (await close.boundingBox())!;
  expect(closeBox.height).toBeGreaterThanOrEqual(32);
  await close.tap();
  await expect(card).toHaveCount(0);
});

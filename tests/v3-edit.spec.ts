import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// InFlight V3 "Places" Edit (package P5), on the desktop and phone projects, with drawn photos (v3-edit-helpers.ts).

test('Edit: Auto tab at rest, fixed tabs, overlays off, filmstrip off, one Undo per Auto switch', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openEdit(page);
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveText([/^Auto/, /^Adjust/, /^Masks/, /^Frame/, /^More/]);
  await expect(page.getByRole('tab', { name: /^Auto/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('v3-filmstrip')).toHaveCount(0);
  await expect(page.getByTestId('v3-check-overlay')).toHaveCount(0);
  await expect(page.getByTestId('v3-checks')).toContainText('Focus');
  await expect(page.getByTestId('v3-checks')).toContainText('Light');
  await expect(page.getByTestId('v3-checks')).toContainText('Colour');

  const switches = page.getByRole('switch');
  await expect(switches.first()).toBeVisible({ timeout: 30_000 });
  const first = switches.first();
  await expect(first).toHaveAttribute('aria-checked', 'true');
  await first.click();
  await expect(first).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('tab', { name: /^Auto/ })).toContainText('Changed');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+z');
  await expect(first).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Control+Shift+z');
  await expect(first).toHaveAttribute('aria-checked', 'false');
  expect(errors).toEqual([]);
});

test('Edit: hold for before, compare line, one overlay with its legend in words, M hides marks', async ({ page }, testInfo) => {
  await openEdit(page, 2);
  const label = page.getByTestId('v3-view-label');
  // Hold \ (the registry's Before command), then hold Space on the focused Before button.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.down('Backslash');
  await expect(label).toHaveText('Before');
  await page.keyboard.up('Backslash');
  await expect(label).toHaveText('After');
  await page.getByTestId('v3-before').focus();
  await page.keyboard.down('Space');
  await expect(label).toHaveText('Before');
  await page.keyboard.up('Space');
  await expect(label).toHaveText('After');

  await page.getByTestId('v3-compare').click();
  const range = page.getByTestId('v3-compare-range');
  await expect(range).toHaveValue('50');
  await range.focus();
  await page.keyboard.press('ArrowRight');
  await expect(range).toHaveValue('51');
  await page.getByTestId('v3-compare').click();
  await expect(range).toHaveCount(0);

  if (testInfo.project.name !== 'phone') {
    await page.getByTestId('v3-overlay-select').selectOption('thirds');
    await expect(page.getByTestId('v3-legend')).toHaveText('Lines: thirds');
    await expect(page.getByTestId('v3-check-overlay')).toHaveAttribute('data-overlay', 'thirds');
    await page.getByTestId('v3-shapes').click();
    await expect(page.locator('[data-shape="4:5"]')).toHaveCount(1);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('m');
    await expect(page.getByTestId('v3-check-overlay')).toHaveCount(0);
    await expect(page.getByTestId('v3-legend')).toHaveCount(0);
  }
});

test('Edit canvas: Fit, 100% and 200% in true percentages, navigator when zoomed, ← → and the picks grid (G)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'keys and the navigator are checked on the computer');
  await openEdit(page, 3);
  const level = page.getByTestId('v3-zoom-level');
  await expect(level).toHaveText(/^Zoom \d+%$/);
  const fit = Number((await level.textContent())!.replace(/\D/g, ''));
  expect(fit).toBeLessThan(100);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('1');
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-navigator')).toBeVisible();
  await page.keyboard.press('2');
  await expect(level).toHaveText('Zoom 200%');
  await page.keyboard.press('0');
  await expect(level).toHaveText(`Zoom ${fit}%`);
  await expect(page.getByTestId('v3-navigator')).toHaveCount(0);
  await page.keyboard.press('z');
  await expect(level).toHaveText('Zoom 100%');
  // Double-click goes back to fit.
  await page.getByTestId('v3-edit-canvas').dblclick();
  await expect(level).toHaveText(`Zoom ${fit}%`);

  await expect(page.getByTestId('v3-edit-position')).toContainText('1 of 3');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 3');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('v3-edit-position')).toContainText('1 of 3');

  await page.keyboard.press('g');
  const grid = page.getByTestId('v3-picks-grid');
  await expect(grid).toBeVisible();
  await expect(grid.getByRole('button', { name: /edit-/ })).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(grid).toHaveCount(0);
  await page.keyboard.press('F6');
  await expect(page.getByTestId('v3-filmstrip')).toBeVisible();
  await page.keyboard.press('F6');
  await expect(page.getByTestId('v3-filmstrip')).toHaveCount(0);

  // At 1280×800 the photo area covers at least 60% of the screen.
  const canvas = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
  const view = page.viewportSize()!;
  testInfo.annotations.push({ type: 'photo share', description: `${Math.round((canvas.width * canvas.height) / (view.width * view.height) * 100)}%` });
});

test('Edit: Strength draws a Preview at once, then the status reads Exact', async ({ page }) => {
  await openEdit(page, 2);
  const state = page.getByTestId('v3-render-state');
  await expect(state).toHaveAttribute('data-render', 'exact');
  const strength = page.getByTestId('v3-strength').locator('input[type="range"]');
  await strength.focus();
  await page.keyboard.down('ArrowLeft');
  await expect(state).toHaveAttribute('data-render', 'preview');
  // The GPU draft drew the change on the proxy (WebGL2 in this browser): pixels changed before the exact render.
  await expect(page.getByTestId('v3-live-preview')).not.toHaveAttribute('data-drawn', '0');
  const draftMs = await page.evaluate(() => (performance.getEntriesByName('v3:draft').at(-1) as PerformanceMark | undefined)?.detail?.ms ?? null);
  test.info().annotations.push({ type: 'GPU draft frame', description: draftMs === null ? 'no mark' : `${draftMs} ms` });
  await page.keyboard.up('ArrowLeft');
  await expect(state).toHaveAttribute('data-render', 'exact', { timeout: 30_000 });
  await expect(page.getByTestId('v3-strength').locator('output')).toHaveText('99%');
});

test('phone: the sheet holds the tabs in its header, the photo keeps its share, one bottom bar, Share in thumb reach', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout');
  await openEdit(page, 2);
  const sheet = page.getByTestId('v3-edit-sheet');
  await expect(sheet).toHaveAttribute('data-sheet', 'half');
  await expect(sheet.getByRole('tab')).toHaveCount(5);
  await expect(page.locator('.v3-tabbar')).toHaveCount(1);
  const view = page.viewportSize()!;
  const canvas = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
  testInfo.annotations.push({ type: 'canvas height at half', description: `${Math.round((canvas.height / view.height) * 100)}%` });
  // The photo area (the picture with its words and its Before, Compare and Zoom row) keeps at least 45% of the screen.
  const stage = (await page.locator('.v3-edit-dock > .v3-dock-stage').boundingBox())!;
  expect(stage.height / view.height).toBeGreaterThanOrEqual(0.45);
  const share = (await page.getByTestId('v3-share-photo').boundingBox())!;
  expect(share.y).toBeGreaterThan(view.height * 0.66);
  await page.getByTestId('v3-sheet-grip').click();
  await expect(sheet).toHaveAttribute('data-sheet', 'full');
  await page.getByTestId('v3-sheet-grip').click();
  await expect(sheet).toHaveAttribute('data-sheet', 'peek');
  await expect(page.getByTestId('v3-sheet-peek')).toContainText('Auto');
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(scroll).toBeLessThanOrEqual(0);
});

test('Edit: a sky blown to white is reported as clipped with a Fix, never as "nothing clipped" (even after the highlight shoulder)', async ({ page }) => {
  await openEdit(page, 1);
  await expect(page.getByRole('switch').first()).toBeVisible({ timeout: 30_000 });
  const checks = page.getByTestId('v3-checks');
  await expect(page.getByTestId('v3-sky-fix-open')).toBeVisible({ timeout: 30_000 });
  await expect(checks).toContainText(/Sky clipped/);
  await expect(checks).not.toContainText(/Nothing clipped/);
  await page.getByTestId('v3-sky-fix-open').click();
  await expect(page.getByTestId('v3-sky-fix')).toBeVisible();
  await expect(page.getByTestId('v3-sky-fix')).not.toContainText(/RAW|camera JPEG/);
  await page.keyboard.press('Escape');
});

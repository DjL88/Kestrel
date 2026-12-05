import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// InFlight V3 "Places" Edit (package P5), on the desktop and phone projects, with drawn photos (v3-edit-helpers.ts).

test('Edit: Auto tab at rest, fixed tabs, overlays off, filmstrip off, one Undo per Auto switch', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openEdit(page);
  const tabs = page.getByRole('tab');
  await expect(tabs).toHaveText([/^Auto/, /^Adjust/, /^Masks/, /^Frame/, /^Tools/]);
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
    await page.getByTestId('v3-view-menu').click();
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

  // The 60% target is for 1440×900 with the panel docked and is asserted in v3-layout.spec.ts; at this 1280×800 it is
  // reported only.
  const canvas = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
  const view = page.viewportSize()!;
  testInfo.annotations.push({ type: 'photo area at 1280×800', description: `${Math.round((canvas.width * canvas.height) / (view.width * view.height) * 100)}%` });
});

test('Edit: Strength draws a Preview at once, then the status reads Exact', async ({ page }, testInfo) => {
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
  // Speed target (b): a GPU draft frame within 16 ms on a computer, 33 ms on a phone. Enforced only on a real GPU: a
  // software renderer (SwiftShader, llvmpipe, as on CI) cannot say anything about it, so there it is NOT RUN.
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : 'none';
  });
  const software = /swiftshader|llvmpipe|software|softpipe/i.test(renderer);
  const limit = testInfo.project.name === 'phone' ? 33 : 16;
  testInfo.annotations.push({
    type: 'GPU draft frame (target b)',
    description: draftMs === null ? 'no mark' : `${draftMs} ms on ${renderer}: ${software ? 'NOT RUN (software GL)' : draftMs <= limit ? 'PASS' : 'FAIL'}`,
  });
  if (!software && draftMs !== null) expect(draftMs, `GPU draft frame on ${renderer}`).toBeLessThanOrEqual(limit);
  await page.keyboard.up('ArrowLeft');
  await expect(state).toHaveAttribute('data-render', 'exact', { timeout: 30_000 });
  await expect(page.getByTestId('v3-strength').locator('output')).toHaveText('99%');
});

test('phone: the sheet holds the tabs in its header, the photo keeps its share, one bottom bar, Undo, Redo and Share in the top bar', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'phone layout');
  await openEdit(page, 2, { rest: true });
  const sheet = page.getByTestId('v3-edit-sheet');
  // At rest the sheet peeks (one line under its tabs), so the photo has the screen.
  await expect(sheet).toHaveAttribute('data-sheet', 'peek');
  await expect(page.getByTestId('v3-sheet-peek')).toContainText('Auto');
  await expect(sheet.getByRole('tab')).toHaveCount(5);
  await expect(page.locator('.v3-tabbar')).toHaveCount(1);
  const view = page.viewportSize()!;
  const frameAt = async () => (await page.getByTestId('v3-edit-canvas').boundingBox())!.height / view.height;
  const atPeek = await frameAt();
  // Owner, 1 Dec: Undo, Redo and Share sit in the top bar (no thumb row in Edit), each a 44 px target, so the photo
  // has the room; the photo's area is about two thirds of the screen at rest.
  await expect(page.getByTestId('v3-thumbrow')).toHaveCount(0);
  const top = page.locator('.v3-topbar');
  for (const control of [top.getByRole('button', { name: /^Undo$/ }), top.getByRole('button', { name: /^Redo$/ }), top.getByTestId('v3-share-photo')]) {
    const box = (await control.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await top.boundingBox())!.height + 1);
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await expect(top.getByTestId('v3-share-photo')).toHaveAccessibleName('Export this photo');
  expect(atPeek).toBeGreaterThanOrEqual(0.66);
  // Half: the photo's area keeps at least 45% of the screen's height (spec section 3).
  await page.getByTestId('v3-sheet-grip').click();
  await expect(sheet).toHaveAttribute('data-sheet', 'half');
  const atHalf = await frameAt();
  testInfo.annotations.push({ type: 'photo area height (peek, half)', description: `${Math.round(atPeek * 100)}%, ${Math.round(atHalf * 100)}%` });
  expect(atHalf).toBeGreaterThanOrEqual(0.45);
  expect(atPeek).toBeGreaterThan(atHalf);
  // ...and the half sheet is still usable: its tab body is at least 120 px tall (over half the Auto tab shows), and the
  // grip is a 44 px target in the header row rather than a row of its own.
  const body = (await sheet.locator('.v3-esheet-body').boundingBox())!;
  testInfo.annotations.push({ type: 'half sheet body', description: `${Math.round(body.height)} px` });
  expect(body.height).toBeGreaterThanOrEqual(120);
  const grip = (await page.getByTestId('v3-sheet-grip').boundingBox())!;
  expect(grip.height).toBeGreaterThanOrEqual(44);
  expect(grip.width).toBeGreaterThanOrEqual(44);
  await page.getByTestId('v3-sheet-grip').click();
  await expect(sheet).toHaveAttribute('data-sheet', 'full');
  await page.getByTestId('v3-sheet-grip').click();
  await expect(sheet).toHaveAttribute('data-sheet', 'peek');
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
  await expect(page.getByTestId('v3-sky-fix')).not.toContainText(/RAW|camera JPEG|not available yet/);
  await page.keyboard.press('Escape');
});

test('View menu on every device: groups "On the photo" and "Panels", each with its words', async ({ page }) => {
  await openEdit(page, 2, { rest: true });
  await page.getByTestId('v3-view-menu').click();
  const panel = page.getByTestId('v3-view-panel');
  await expect(panel).toBeVisible();
  const onPhoto = panel.getByRole('group', { name: 'On the photo' });
  const panels = panel.getByRole('group', { name: 'Panels' });
  await expect(onPhoto.getByTestId('v3-shapes')).toBeVisible();
  await expect(panels.getByTestId('v3-filmstrip-toggle')).toBeVisible();
  await expect(panels.getByTestId('v3-focus-mode')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
});

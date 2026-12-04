import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

// InFlight V3 "Places", Edit's Adjust, Frame, Masks and History (package P6a), on the desktop and phone projects, with
// drawn photos (v3-edit-helpers.ts: 1200 × 800, synthetic). Screenshots go to V3_SHOTS when it is set.

const SHOTS = process.env.V3_SHOTS;
/** The engine merges two changes of the same control made within 0.7 s into one Undo step (a drag is one step). */
const APART = 800;

async function shot(page: Page, name: string, project: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${project}-${name}.png`) });
}

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (SHOTS && page.viewportSize()!.width >= 1000) await page.setViewportSize({ width: 1440, height: 900 });
  await openEdit(page, 2);
  return errors;
}

async function tab(page: Page, name: string) {
  await page.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
  await expect(page.getByRole('tab', { name: new RegExp(`^${name}`) })).toHaveAttribute('aria-selected', 'true');
}

/** Undo or Redo with the keys, from outside any field. */
async function undo(page: Page, redo = false) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press(redo ? 'Control+Shift+z' : 'Control+z');
}

const exposure = (page: Page) => page.getByTestId('v3-adj-exposure');

/** Open a group; on a phone also choose the slider's value chip (the phone shows one wide slider at a time). */
async function pick(page: Page, group: 'light' | 'colour' | 'detail', label: string) {
  await page.getByTestId(`v3-adj-group-${group}`).click();
  const chips = page.getByTestId('v3-adj-chips');
  if (await chips.count()) await chips.getByRole('button', { name: new RegExp(`^${label}`) }).click();
}

test('Adjust: three groups, End and Home go to the ends, Backspace back to Auto, Changed in words, one Undo per release', async ({ page }, testInfo) => {
  const errors = await open(page);
  await tab(page, 'Adjust');
  await expect(page.getByTestId('v3-adjust')).toBeVisible();
  await expect(page.getByTestId('v3-adj-group-light')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('v3-adj-group-colour')).toBeVisible();
  await expect(page.getByTestId('v3-adj-group-detail')).toBeVisible();
  const slider = exposure(page).locator('input[type="range"]');
  const auto = Number(await slider.getAttribute('data-auto-value'));
  expect(Number.isFinite(auto)).toBe(true);
  await shot(page, 'adjust', testInfo.project.name);

  // End: the maximum, one Undo step on release, and "Changed" in words on the group and the tab.
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).toHaveValue('5');
  await expect(page.getByTestId('v3-adj-group-light')).toContainText('Changed');
  await expect(page.getByRole('tab', { name: /^Adjust/ })).toContainText('Changed');
  await page.waitForTimeout(APART);

  // Home: the minimum, a second step.
  await slider.focus();
  await page.keyboard.press('Home');
  await expect(slider).toHaveValue('-5');
  await page.waitForTimeout(APART);

  // Undo once: back to the maximum (one step per release), again: back to Auto.
  await undo(page);
  await expect(slider).toHaveValue('5');
  await undo(page);
  await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(auto, 1);
  await expect(page.getByRole('tab', { name: /^Adjust/ })).not.toContainText('Changed');
  await undo(page, true);
  await expect(slider).toHaveValue('5');

  // Backspace has one meaning: back to Auto's value.
  await page.waitForTimeout(APART);
  await slider.focus();
  await page.keyboard.press('Backspace');
  await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(auto, 1);
  await expect(page.getByTestId('v3-adj-group-light')).not.toContainText('Changed');

  // Colour and Detail groups: one open at a time.
  await pick(page, 'detail', 'Sharpen');
  await expect(page.getByTestId('v3-adj-sharpen')).toBeVisible();
  await expect(exposure(page)).toHaveCount(0);
  await pick(page, 'colour', 'Saturation');
  await expect(page.getByTestId('v3-adj-colour')).toContainText('Saturation');
  if (testInfo.project.name === 'phone') {
    // The phone shows one wide slider, words at each end, and value chips for the group.
    await expect(page.getByTestId('v3-adj-colour')).toContainText('Duller');
    await expect(page.getByTestId('v3-adj-colour')).toContainText('Richer');
    await expect(page.getByTestId('v3-adj-chips').getByRole('button')).toHaveCount(4);
  }

  // Back to Auto for a group is one step.
  await pick(page, 'colour', 'Warmth');
  const warmth = page.getByTestId('v3-adj-warmth').locator('input[type="range"]');
  await warmth.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByTestId('v3-adj-group-colour')).toContainText('Changed');
  await page.waitForTimeout(APART);
  await page.getByRole('button', { name: 'Put Colour back to Auto' }).click();
  await expect(page.getByTestId('v3-adj-group-colour')).not.toContainText('Changed');
  await undo(page);
  await expect(page.getByTestId('v3-adj-group-colour')).toContainText('Changed');
  await shot(page, 'adjust-colour', testInfo.project.name);
  expect(errors).toEqual([]);
});

test('Frame: 4:5 is pending until Done (one Undo), Esc cancels, number fields, and Share gets the 4:5 base frame', async ({ page }, testInfo) => {
  const errors = await open(page);
  await tab(page, 'Frame');
  await expect(page.getByTestId('v3-frame')).toBeVisible();
  await expect(page.getByTestId('v3-frame-result')).toHaveText('1,200 × 800 px');
  await expect(page.getByTestId('v3-crop-overlay')).toBeVisible();

  // 4:5 is shown but not applied; Esc (from the preview) puts it back.
  await page.getByTestId('v3-frame-r45').click();
  await expect(page.getByTestId('v3-frame-result')).toHaveText('640 × 800 px');
  await expect(page.getByTestId('v3-frame-pending')).toBeVisible();
  await page.getByTestId('v3-frame-preview').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-frame-result')).toHaveText('1,200 × 800 px');
  await expect(page.getByTestId('v3-frame-pending')).toHaveCount(0);

  // 4:5 then Done: one step; the frame moves with the arrow keys before Done.
  await page.getByTestId('v3-frame-r45').click();
  await page.getByTestId('v3-frame-preview').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('v3-frame-field-x')).not.toHaveValue('23.33');
  await shot(page, 'frame', testInfo.project.name);
  await page.getByTestId('v3-frame-done').click();
  await expect(page.getByTestId('v3-frame-pending')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /^Frame/ })).toContainText('Changed');
  await undo(page);
  await expect(page.getByRole('tab', { name: /^Frame/ })).not.toContainText('Changed');
  await expect(page.getByTestId('v3-frame-result')).toHaveText('1,200 × 800 px');
  await undo(page, true);
  await expect(page.getByTestId('v3-frame-result')).toHaveText('640 × 800 px');

  // Number fields: a width typed (free ratio) is pending until Done.
  const width = page.getByTestId('v3-frame-field-width');
  await width.fill('40');
  await width.press('Enter');
  await expect(page.getByTestId('v3-frame-free')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('v3-frame-result')).toHaveText('480 × 800 px');
  await page.getByTestId('v3-frame-cancel').click();
  await expect(page.getByTestId('v3-frame-result')).toHaveText('640 × 800 px');

  // Share starts from the base frame: "Your frame" is 640 × 800 at full size.
  if (testInfo.project.name !== 'phone') {
    await page.getByTestId('v3-share-photo').click();
    await expect(page.locator('[data-testid="v3-share-shape"][data-shape="frame"]').first()).toContainText('640 × 800', { timeout: 30_000 });
  }
  expect(errors).toEqual([]);
});

test('Masks: an oval placed with number fields only; add, invert and remove each undo cleanly; mask view with words', async ({ page }, testInfo) => {
  const errors = await open(page);
  await tab(page, 'Masks');
  await expect(page.getByTestId('v3-mask-none')).toBeVisible();
  // Subject is offered only when Auto is sure; otherwise it is switched off with the reason.
  const subject = page.getByTestId('v3-mask-add-subject');
  if (await subject.isDisabled()) await expect(subject).toHaveAttribute('title', /subject/i);

  // Add an oval (one step) and place it with the keyboard only.
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  await expect(page.getByTestId('v3-mask-row')).toHaveCount(1);
  await expect(page.getByTestId('v3-mask-row')).toContainText('Area 1: Oval');
  await page.waitForTimeout(APART);
  const centreX = page.getByTestId('v3-oval-centreX');
  await centreX.focus();
  await centreX.fill('30');
  await centreX.press('Enter');
  await expect(centreX).toHaveValue('30');
  await page.waitForTimeout(APART);
  const w = page.getByTestId('v3-oval-width');
  await w.fill('20');
  await w.press('Enter');
  await expect(w).toHaveValue('20');
  await page.waitForTimeout(APART);

  // The mask view is on while Masks is open; O turns it off and on. Shown as an outline, with its legend in words.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await expect(page.getByTestId('v3-mask-overlay')).toBeVisible();
  await page.keyboard.press('o');
  await expect(page.getByTestId('v3-mask-overlay')).toHaveCount(0);
  await page.keyboard.press('o');
  await expect(page.getByTestId('v3-mask-overlay')).toBeVisible();
  await page.getByTestId('v3-mask-style').selectOption('outline');
  await expect(page.getByTestId('v3-mask-legend')).toHaveText('Mask of Area 1: Oval: Outline');
  await page.getByTestId('v3-mask-style').selectOption('tint');
  await shot(page, 'masks', testInfo.project.name);
  await page.keyboard.press('o');

  // Invert: one step, undone cleanly.
  await page.getByTestId('v3-mask-invert').click();
  await expect(page.getByTestId('v3-mask-row')).toHaveAttribute('data-invert', 'yes');
  await page.waitForTimeout(APART);
  await undo(page);
  await expect(page.getByTestId('v3-mask-row')).toHaveAttribute('data-invert', 'no');
  await expect(centreX).toHaveValue('30');

  // A gradient limited to the brights: a sky with no model. Two areas listed, the helper is not.
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-gradient').click();
  await expect(page.getByTestId('v3-mask-row')).toHaveCount(2);
  await page.waitForTimeout(APART);
  await page.getByTestId('v3-mask-limit').selectOption('highlights');
  await expect(page.getByTestId('v3-mask-row')).toHaveCount(2);
  await page.waitForTimeout(APART);

  // Remove asks first, then is one step; Undo brings it back.
  await page.getByTestId('v3-mask-remove').click();
  await expect(page.getByTestId('v3-mask-confirm')).toContainText('Remove Area 2: Gradient?');
  await page.getByTestId('v3-mask-remove-yes').click();
  await expect(page.getByTestId('v3-mask-row')).toHaveCount(1);
  await undo(page);
  await expect(page.getByTestId('v3-mask-row')).toHaveCount(2);
  await expect(page.getByRole('tab', { name: /^Masks/ })).toContainText('Changed');
  expect(errors).toEqual([]);
});

test('Masks: the brush paints with the mouse on a computer, erase is a switch, each stroke one step', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'a finger moves the photo; painting is by pen or mouse');
  const errors = await open(page);
  await tab(page, 'Masks');
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-brush').click();
  await expect(page.getByTestId('v3-mask-row')).toContainText('Area 1: Brush');
  await expect(page.getByTestId('v3-mask-hint')).toContainText('Paint on the photo');
  const canvas = page.getByTestId('v3-edit-canvas');
  const box = (await canvas.boundingBox())!;
  await page.waitForTimeout(APART);
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.55, { steps: 10 });
  await page.mouse.up();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  // The mask view is already on while Masks is open.
  await expect(page.getByTestId('v3-mask-overlay')).toBeVisible();
  // The view was on before the stroke, so wait for the committed stroke to be drawn (a slow runner commits after this
  // line is reached).
  await expect.poll(() => page.getByTestId('v3-mask-overlay').evaluate((el) => {
    const c = el as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n += 1;
    return n;
  })).toBeGreaterThan(50);
  await shot(page, 'masks-brush', testInfo.project.name);
  await page.getByTestId('v3-brush-erase').click();
  await expect(page.getByTestId('v3-brush-erase')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('More › History: named steps, choose one to go back, Esc walks back to the More list', async ({ page }, testInfo) => {
  const errors = await open(page);
  await tab(page, 'Adjust');
  const slider = exposure(page).locator('input[type="range"]');
  await slider.focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(APART);
  await pick(page, 'detail', 'Sharpen');
  const sharpen = page.getByTestId('v3-adj-sharpen').locator('input[type="range"]');
  await sharpen.focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(APART);

  await tab(page, 'Tools');
  await expect(page.getByTestId('v3-more-curve')).toBeEnabled();
  await page.getByTestId('v3-more-history').click();
  const steps = page.getByTestId('v3-history-step');
  await expect(steps).toHaveText([/^As opened/, /^Exposure \+5/, /^Sharpen \+2/]);
  await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
  await shot(page, 'history', testInfo.project.name);

  await steps.nth(1).click();
  await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(steps.nth(2)).toHaveAttribute('data-ahead', 'yes');
  await steps.nth(0).click();
  await expect(steps.nth(0)).toHaveAttribute('aria-current', 'step');
  await steps.nth(2).click();
  await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');

  await steps.nth(2).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-more')).toBeVisible();
  await expect(page.getByTestId('v3-more-history')).toBeFocused();
  expect(errors).toEqual([]);
});

test('Masks: Colour Pop on the whole photo is a named, reversible adjustment', async ({ page }) => {
  const errors = await open(page);
  const image = page.getByTestId('v3-edit-image');
  const chromaOnce = () => image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.drawImage(element, -Math.floor(element.naturalWidth * 0.85), -Math.floor(element.naturalHeight * 0.65));
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return Math.max(r, g, b) - Math.min(r, g, b);
  });
  const chroma = async () => {
    // Exact rendering can revoke the old image blob just as Undo or Redo replaces it.
    // Retry only the resulting transient decode error, and keep checking actual image pixels.
    for (let attempt = 0; ; attempt++) {
      try { return await chromaOnce(); }
      catch (error) {
        if (attempt === 11 || !String(error).includes('EncodingError') || !String(error).includes('cannot be decoded')) throw error;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    }
  };
  expect(await chroma()).toBeGreaterThan(6);
  await tab(page, 'Masks');
  await openMaskAdd(page);
  await page.getByRole('button', { name: 'Whole photo', exact: true }).click();
  await expect(page.getByTestId('v3-mask-row')).toContainText('Whole photo');
  const pick = page.getByRole('combobox', { name: /^Colour Pop/ });
  await expect(pick).toHaveValue('');
  await expect(pick.getByRole('option', { name: 'Red', exact: true })).toHaveCount(1);
  await page.waitForTimeout(APART);
  await pick.selectOption('red');
  await expect(pick).toHaveValue('red');
  await expect(page.getByTestId('v3-mask-overlay')).toHaveCount(0);
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await expect.poll(chroma, { timeout: 30_000 }).toBeLessThan(3);
  await undo(page);
  await expect(pick).toHaveValue('');
  await expect.poll(chroma, { timeout: 30_000 }).toBeGreaterThan(6);
  await undo(page, true);
  await expect(pick).toHaveValue('red');
  await expect.poll(chroma, { timeout: 30_000 }).toBeLessThan(3);
  expect(errors).toEqual([]);
});

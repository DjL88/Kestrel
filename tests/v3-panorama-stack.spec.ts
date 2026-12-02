import { expect, test, type Page } from '@playwright/test';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';

// InFlight V3 › Choose › Combine… (a preview, Settings › Combine photos): several selected photos made into one NEW
// photo, a panorama or a focus stack, with V2's own stitcher and stacker. It runs in Jobs; the new photo joins the
// project next to its sources, which stay as they were; a refusal says why and adds nothing; the receipt's Undo takes
// the new photo out again. The same synthetic frames as tests/v2-panorama.spec.ts and tests/v2-focus-stack.spec.ts,
// drawn in the page: nothing comes from a camera or a person.

const W = 420, H = 300, SHIFT = 260;

/** Three PNGs cut from one seeded texture, each SHIFT pixels to the right of the last (about 38% overlap). */
async function sweep(page: Page): Promise<string[]> {
  return page.evaluate(({ W, H, SHIFT }) => {
    let seed = 2468;
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
    const scene = document.createElement('canvas'); scene.width = W + SHIFT * 2; scene.height = H;
    const s = scene.getContext('2d')!;
    s.fillStyle = '#6f7a86'; s.fillRect(0, 0, scene.width, H);
    for (let i = 0; i < 2200; i++) {
      s.fillStyle = `rgb(${Math.floor(rand() * 255)},${Math.floor(rand() * 255)},${Math.floor(rand() * 255)})`;
      s.fillRect(Math.floor(rand() * scene.width), Math.floor(rand() * H), 3 + Math.floor(rand() * 16), 3 + Math.floor(rand() * 16));
    }
    const soft = document.createElement('canvas'); soft.width = scene.width; soft.height = H;
    const t = soft.getContext('2d')!; t.filter = 'blur(1px)'; t.drawImage(scene, 0, 0);
    return [0, 1, 2].map((i) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      c.getContext('2d')!.drawImage(soft, i * SHIFT, 0, W, H, 0, 0, W, H);
      return c.toDataURL('image/png').split(',')[1];
    });
  }, { W, H, SHIFT });
}

const SW = 480, SH = 320;

/** Three PNGs: one seeded texture, each frame sharp in its own vertical third and blurred elsewhere. */
async function bracket(page: Page): Promise<string[]> {
  return page.evaluate(({ W, H }) => {
    let seed = 12345;
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
    const sharp = document.createElement('canvas'); sharp.width = W; sharp.height = H;
    const s = sharp.getContext('2d')!;
    s.fillStyle = '#7a8070'; s.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) {
      const v = Math.floor(rand() * 255);
      s.fillStyle = `rgb(${v},${Math.floor(v * 0.9)},${Math.floor(v * 0.75)})`;
      s.fillRect(Math.floor(rand() * W), Math.floor(rand() * H), 1 + Math.floor(rand() * 4), 1 + Math.floor(rand() * 4));
    }
    return [0, 1, 2].map((i) => {
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d')!;
      ctx.filter = 'blur(4px)'; ctx.drawImage(sharp, 0, 0); ctx.filter = 'none';
      ctx.save(); ctx.beginPath(); ctx.rect((i * W) / 3, 0, W / 3, H); ctx.clip(); ctx.drawImage(sharp, 0, 0); ctx.restore();
      return c.toDataURL('image/png').split(',')[1];
    });
  }, { W: SW, H: SH });
}

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

async function addFrames(page: Page, names: string[], data: string[]) {
  await page.getByTestId('v3-add-input').setInputFiles(names.map((name, i) => ({ name, mimeType: 'image/png', buffer: Buffer.from(data[i], 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(names.length, { timeout: 60_000 });
}

/** Settings › Combine photos: the preview switch, off until turned on. */
async function turnOnCombine(page: Page) {
  await openV3SettingsTab(page, 'own'); // the Combine photos switch is under Bring your own
  const sheet = page.getByTestId('v3-settings');
  await expect(sheet).toBeVisible();
  const toggle = sheet.getByTestId('v3-combine-switch');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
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

/** The Jobs list's finished receipts, opened. */
async function receipts(page: Page, phone: boolean) {
  await page.getByTestId(phone ? 'v3-jobs-line' : 'v3-jobs-toggle').click();
  const list = phone ? page.getByTestId('v3-jobs-sheet') : page.getByTestId('v3-jobs-list');
  await expect(list).toBeVisible();
  const done = list.getByTestId('v3-jobs-done');
  if ((await done.getAttribute('open')) === null) await done.locator(':scope > summary').click(); // not a receipt's own summary inside
  return list;
}

/** The tile's own picture, as drawn: width over height. */
async function tileAspect(page: Page, name: string) {
  const img = tile(page, name).locator('img').first();
  await expect.poll(async () => (await img.getAttribute('src')) ?? '', { timeout: 60_000 }).toMatch(/^blob:|^data:/);
  return img.evaluate(async (element: HTMLImageElement) => { await element.decode(); return element.naturalWidth / element.naturalHeight; });
}

test('Combine is off until Settings turns it on', async ({ page }) => {
  const errors = await open(page);
  const data = await sweep(page);
  await addFrames(page, ['coast_1.png', 'coast_2.png'], data);
  await tick(page, test.info().project.name === 'phone', ['coast_1.png', 'coast_2.png']);
  await expect(page.getByTestId('v3-combine')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('panorama: select three overlapping photos, make it in Jobs, the new wider photo joins them, originals stay, Undo takes it out', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  const names = ['coast_1.png', 'coast_2.png', 'coast_3.png'];
  await addFrames(page, names, await sweep(page));
  await turnOnCombine(page);
  const sourceAspect = await tileAspect(page, 'coast_1.png');

  await tick(page, phone, names);
  const bar = page.getByTestId('v3-selection-bar');
  await bar.getByTestId('v3-combine').click();
  const form = page.getByTestId('v3-combine-form');
  await expect(form).toContainText('Combine 3 photos into one new photo');
  await expect(form).toContainText('Nothing is generated, and your original photos are untouched.');
  // Panorama is the first way, chosen and focused, so Enter starts it from the keyboard.
  await expect(form.getByTestId('v3-combine-panorama')).toBeChecked();
  await expect(form.getByTestId('v3-combine-panorama')).toBeFocused();
  await expect(form.getByTestId('v3-combine-problem')).toHaveCount(0);
  await form.getByTestId('v3-combine-start').click();
  await expect(form).toHaveCount(0);

  // The new photo joins the project, beside its sources; they are all still here, as they were.
  await expect(tile(page, 'coast_1-pano3.png')).toHaveCount(1, { timeout: 120_000 });
  await expect(page.getByTestId('v3-tile')).toHaveCount(4, { timeout: 60_000 });
  const labels = await page.getByTestId('v3-tile').evaluateAll((tiles) => tiles.map((t) => (t.getAttribute('aria-label') ?? '').split(',')[0]));
  expect(labels).toEqual([...names, 'coast_1-pano3.png']);
  // Wider than any frame: three frames 260 px apart cover 940 × 300, cropped to real pixels (never taller).
  const panoAspect = await tileAspect(page, 'coast_1-pano3.png');
  expect(panoAspect).toBeGreaterThan(2.6);
  expect(panoAspect).toBeLessThan((W + SHIFT * 2 + 4) / (H - 30));
  expect(await tileAspect(page, 'coast_1.png')).toBeCloseTo(sourceAspect, 2);

  // The receipt in Jobs: what was added, from what, the honest crop, the originals untouched, and one Undo.
  const list = await receipts(page, phone);
  const receipt = list.getByTestId('v3-receipt').filter({ hasText: 'Panorama · coast_1-pano3.png' });
  await expect(receipt).toContainText('Added coast_1-pano3.png, stitched from 3 photos. Your original photos are untouched.');
  await expect(receipt).toContainText('Made from: coast_1.png, coast_2.png, coast_3.png.');
  await expect(receipt).toContainText('Nothing was filled in.');
  await expect(receipt).not.toContainText('could not run in the background');
  await receipt.getByTestId('v3-receipt-undo').click();
  await expect(receipt.getByTestId('v3-receipt-undone')).toContainText('the new photo was taken out');
  await expect(page.getByTestId('v3-tile')).toHaveCount(3);
  await expect(tile(page, 'coast_1-pano3.png')).toHaveCount(0);
  for (const name of names) await expect(tile(page, name)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('focus stack: a bracket becomes one new photo the same size; panorama refuses it plainly and adds nothing', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  const names = ['macro_1.png', 'macro_2.png', 'macro_3.png'];
  await addFrames(page, names, await bracket(page));
  await turnOnCombine(page);

  await tick(page, phone, names);
  const bar = page.getByTestId('v3-selection-bar');
  await bar.getByTestId('v3-combine').click();
  const form = page.getByTestId('v3-combine-form');
  await form.getByTestId('v3-combine-focus-stack').check();
  await form.getByTestId('v3-combine-start').click();
  await expect(tile(page, 'macro_1-stack3.png')).toHaveCount(1, { timeout: 120_000 });
  await expect(page.getByTestId('v3-tile')).toHaveCount(4, { timeout: 60_000 });
  expect(await tileAspect(page, 'macro_1-stack3.png')).toBeCloseTo(SW / SH, 1);

  const list = await receipts(page, phone);
  const receipt = list.getByTestId('v3-receipt').filter({ hasText: 'Focus stack · macro_1-stack3.png' });
  await expect(receipt).toContainText('Added macro_1-stack3.png, stacked from 3 photos. Your original photos are untouched.');
  await expect(receipt.getByTestId('v3-receipt-undo')).toBeVisible();
  if (phone) await page.keyboard.press('Escape'); else await page.getByTestId('v3-jobs-toggle').click();

  // Two frames of the bracket do not sweep sideways: the panorama is refused, with why, and nothing is added.
  const before = await page.getByTestId('v3-tile').count();
  if (!(await bar.isVisible())) await tick(page, phone, ['macro_1.png', 'macro_2.png']);
  else {
    await bar.getByRole('button', { name: 'Clear' }).click();
    await tick(page, phone, ['macro_1.png', 'macro_2.png']);
  }
  await bar.getByTestId('v3-combine').click();
  await form.getByTestId('v3-combine-panorama').check();
  await form.getByTestId('v3-combine-start').click();
  const refused = (await receipts(page, phone)).getByTestId('v3-receipt').filter({ hasText: 'Panorama · macro_1-pano2.png' });
  await expect(refused).toContainText('Nothing was added. Your original photos are untouched.', { timeout: 120_000 });
  await expect(refused.getByTestId('v3-receipt-undo')).toHaveCount(0);
  await expect(page.getByTestId('v3-tile')).toHaveCount(before);
  expect(errors).toEqual([]);
});

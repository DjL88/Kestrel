import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { openExportAdvanced } from './helpers';

/**
 * Masks › Select similar area (preview `kestrel.preview.select-similar.v1`, off by default): with the tap-to-select pack
 * not ready, a tap selects touching pixels of similar colour and brightness, with no model. The area is a reversible mask
 * named "Similar area": its exposure shows on the canvas and in the exported file, the outside stays as it was, a tap
 * that would spread over most of the photo is refused, the keyboard taps too, and Undo takes a tap back in one step.
 * Synthetic two-colour photo only.
 */
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the Masks panel on the phone layout is checked in its own slice');
});

const DISC = { x: 0.5, y: 0.5, r: 0.2 };
/** The background's green (#2f5d3a). */
const GREEN = 0x5d;

async function projectWithDisc(page: Page, name: string) {
  await page.goto('/?v2');
  const studio = page.locator('.inflight-v2');
  await studio.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill(name);
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  await studio.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
  // Solo: InFlight makes no changes of its own, so the only edit on the photo is the one this spec makes.
  await studio.getByRole('group', { name: 'Flight mode', exact: true }).getByTestId('flight-chip-solo').click();
  await expect(studio.getByRole('group', { name: 'Flight mode', exact: true }).getByRole('radio', { name: 'Solo' })).toBeChecked();
  await studio.evaluate((target, disc) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 320;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#2f5d3a'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#e8e2d0';
    ctx.beginPath(); ctx.arc(disc.x * 480, disc.y * 320, disc.r * 320, 0, Math.PI * 2); ctx.fill();
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (c) => c.charCodeAt(0));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([bytes], 'disc.png', { type: 'image/png' }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  }, DISC);
  await expect(studio.getByRole('listbox', { name: 'Project photographs' }).getByRole('option')).toHaveCount(1);
  await expect(studio.getByTestId('canvas-frame').locator('canvas, img').first()).toBeVisible({ timeout: 30000 });
  await studio.getByRole('button', { name: 'Masks', exact: true }).first().click();
  return studio;
}

/** Mean green of a small patch at (fx, fy), 0 to 1 across the picture shown on the canvas. */
function shownGreen(studio: Locator, fx: number, fy: number) {
  return studio.getByTestId('canvas-frame').locator('canvas, img').first().evaluate((el, [x, y]) => {
    const source = el as HTMLCanvasElement | HTMLImageElement;
    const width = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
    const height = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
    if (!width || !height) return 0;
    const probe = document.createElement('canvas'); probe.width = width; probe.height = height;
    const ctx = probe.getContext('2d')!; ctx.drawImage(source, 0, 0);
    const d = ctx.getImageData(Math.floor(width * x) - 2, Math.floor(height * y) - 2, 4, 4).data;
    let sum = 0; for (let i = 1; i < d.length; i += 4) sum += d[i];
    return sum / (d.length / 4);
  }, [fx, fy] as const);
}

async function tapAt(page: Page, studio: Locator, fx: number, fy: number) {
  const target = studio.getByTestId('tap-select-target');
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
}

const switchOn = (page: Page) => page.addInitScript(() => {
  try { localStorage.setItem('kestrel.preview.select-similar.v1', '1'); } catch { /* storage blocked */ }
});

test('with the preview off, Tap to select reads as before and Select similar area is not offered', async ({ page }) => {
  const studio = await projectWithDisc(page, 'Similar off');
  const section = studio.getByTestId('tap-select');
  await expect(section).toBeVisible();
  await expect(section.getByTestId('select-similar')).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Select similar area' })).toHaveCount(0);
});

test('a tap selects the similar area; its exposure shows on the canvas and in the export; a spreading tap is refused; Undo takes a tap back', async ({ page }) => {
  await switchOn(page);
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  const studio = await projectWithDisc(page, 'Similar on');
  const similar = studio.getByTestId('select-similar');
  await expect(similar).toContainText('It does not find or outline the subject.');
  await similar.getByRole('button', { name: 'Select similar area' }).click();
  const status = similar.getByTestId('select-similar-status');
  await expect(status).toContainText('Touching pixels of similar colour and brightness are selected.', { timeout: 30000 });
  await expect(studio.getByTestId('tap-select-layer')).toHaveAttribute('data-engine', 'similar');
  // The work runs in its own worker, off the page thread.
  expect(workers.some((url) => /similarAreaWorker/.test(url))).toBe(true);
  await expect(studio.getByRole('button', { name: 'Tap here to select a similar area' })).toBeVisible();

  // A tap on the background in the default mode would take most of the photo: refused in words, nothing is changed.
  await tapAt(page, studio, 0.06, 0.1);
  await expect(studio.getByText(/spread over more than 60% of the photo, so nothing was changed/)).toBeVisible({ timeout: 15000 });
  await expect(status).toContainText('are selected.');
  await expect(studio.getByText(/^Active layers \(1\)/)).toHaveCount(0);

  // A tap on the disc: one mask, named for what it is.
  await tapAt(page, studio, DISC.x, DISC.y);
  await expect(studio.getByText('Active layers (1)')).toBeVisible({ timeout: 15000 });
  await expect(similar).toContainText('Areas selected: 1');
  await expect(studio.getByRole('slider', { name: 'Similar area Exposure' })).toBeVisible();

  // History merges quick edits of the same kind (within 550 ms, so a slider drag is one Undo); wait as a person would.
  await page.waitForTimeout(600);
  const before = await shownGreen(studio, 0.08, 0.5);
  const discBefore = await shownGreen(studio, DISC.x, DISC.y + DISC.r * 0.5);
  await studio.getByRole('slider', { name: 'Similar area Exposure' }).fill('-2');
  // Darker inside the disc, the green outside as it was.
  await expect.poll(async () => discBefore - (await shownGreen(studio, DISC.x, DISC.y + DISC.r * 0.5)), { timeout: 15000 }).toBeGreaterThan(30);
  expect(Math.abs((await shownGreen(studio, 0.08, 0.5)) - before)).toBeLessThan(6);
  expect(Math.abs((await shownGreen(studio, DISC.x + DISC.r * 0.95 + 0.05, DISC.y)) - before)).toBeLessThan(6);

  // The exported file carries the same mask.
  const dialog = page.getByRole('dialog', { name: /export/i });
  await studio.getByRole('button', { name: /^Export/ }).first().click();
  await expect(dialog).toBeVisible();
  await openExportAdvanced(dialog);
  await dialog.getByLabel('File format').selectOption('png');
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /export bundle/i }).click();
  const files = unzipSync(await readFile((await (await downloaded).path())!));
  const [[, bytes]] = Object.entries(files);
  const exported = await page.evaluate(async ({ encoded, disc }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const green = (fx: number, fy: number) => ctx.getImageData(Math.floor(bitmap.width * fx), Math.floor(bitmap.height * fy), 1, 1).data[1];
    return { width: bitmap.width, inside: green(disc.x, disc.y), outside: green(0.08, 0.5), nearEdge: green(disc.x + disc.r * 320 / 480 + 0.03, disc.y) };
  }, { encoded: Buffer.from(bytes).toString('base64'), disc: DISC });
  expect(exported.width).toBe(480);
  expect(0xe2 - exported.inside).toBeGreaterThan(30);
  expect(Math.abs(exported.outside - GREEN)).toBeLessThan(6);
  expect(Math.abs(exported.nearEdge - GREEN)).toBeLessThan(6);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // Undo takes back the exposure, then the tap, one step each.
  await similar.getByRole('button', { name: /Add part/ }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => Math.abs(discBefore - (await shownGreen(studio, DISC.x, DISC.y + DISC.r * 0.5))), { timeout: 15000 }).toBeLessThan(6);
  await expect(studio.getByText('Active layers (1)')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(studio.getByText('Active layers (1)')).toHaveCount(0);

  await similar.getByRole('button', { name: 'Done' }).click();
  await expect(studio.getByTestId('tap-select-layer')).toHaveCount(0);
});

test('the keyboard taps too, and Sky or background takes the background as its own area', async ({ page }) => {
  await switchOn(page);
  const studio = await projectWithDisc(page, 'Similar keys');
  const similar = studio.getByTestId('select-similar');
  await similar.getByRole('button', { name: 'Select similar area' }).click();
  await expect(similar.getByTestId('select-similar-status')).toContainText('are selected.', { timeout: 30000 });
  // The clock stands still from here, so every edit has the same time: History would merge quick edits of the same kind
  // (within 550 ms) unless each tap is kept as its own step. This makes the Undo check below independent of timing.
  await page.clock.setFixedTime(new Date());

  // Focus puts a pointer in the middle (on the disc); Enter taps there.
  const target = studio.getByTestId('tap-select-target');
  await target.focus();
  await expect(studio.getByTestId('tap-select-cursor')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(studio.getByText('Active layers (1)')).toBeVisible({ timeout: 15000 });

  // A new area, on the background, with Sky or background chosen: a second mask, reported as large in plain words.
  await similar.getByRole('button', { name: 'New area' }).click();
  await expect(similar.getByTestId('select-similar-status')).toContainText('Next tap: Object or patch.');
  await similar.getByRole('button', { name: 'Sky or background' }).click();
  await expect(similar.getByRole('button', { name: 'Sky or background' })).toHaveAttribute('aria-pressed', 'true');
  // The choice is shown by a tick and in words, not by colour alone.
  await expect(similar.getByTestId('select-similar-scope-background')).toContainText('✓');
  await expect(similar.getByTestId('select-similar-scope-object')).not.toContainText('✓');
  await expect(similar.getByTestId('select-similar-status')).toContainText('Next tap: Sky or background.');
  await target.focus();
  for (let i = 0; i < 9; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(studio.getByText('Active layers (2)')).toBeVisible({ timeout: 15000 });
  await expect(studio.getByText(/The selection covers about \d+% of the photo/)).toBeVisible();
  await expect(similar).toContainText('Areas selected: 2');

  // Each tap is its own History step, even at the same instant: one Undo takes back only the background area.
  await similar.getByRole('button', { name: 'New area' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(studio.getByText('Active layers (1)')).toBeVisible();
});

test('a tap after Undo starts from the taps that made the area shown, so an undone tap never comes back', async ({ page }) => {
  await switchOn(page);
  const studio = await projectWithDisc(page, 'Similar undo');
  const similar = studio.getByTestId('select-similar');
  await similar.getByRole('button', { name: 'Select similar area' }).click();
  const status = similar.getByTestId('select-similar-status');
  await expect(status).toContainText('are selected.', { timeout: 30000 });
  await page.clock.setFixedTime(new Date());
  const target = studio.getByTestId('tap-select-target');

  // One area from two taps: the disc, then (Sky or background) the green round it, which takes almost all of the photo.
  await target.focus();
  await page.keyboard.press('Enter');
  await expect(studio.getByText('Active layers (1)')).toBeVisible({ timeout: 15000 });
  await expect(status).toContainText('Next tap:');
  await similar.getByRole('button', { name: 'Sky or background' }).click();
  await target.focus();
  for (let i = 0; i < 9; i += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(studio.getByText(/The selection covers about \d+% of the photo/)).toBeVisible({ timeout: 15000 });
  await expect(similar).toContainText('Areas selected: 1');

  // Undo takes back the second tap only: the area is the disc again.
  await similar.getByRole('button', { name: 'New area' }).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(studio.getByText('Active layers (1)')).toBeVisible();

  // Alt and Enter on the disc takes the disc away. The undone green tap is not used again, so nothing is left: that is
  // refused in words and the area stays as it is.
  await similar.getByRole('button', { name: 'Object or patch' }).click();
  await target.focus();
  await page.keyboard.press('Alt+Enter');
  await expect(studio.getByText('Nothing was selected there. Try another spot.')).toBeVisible({ timeout: 15000 });
  await expect(studio.getByText('Active layers (1)')).toBeVisible();
});

import { openMaskAdd } from './v3-edit-helpers';
import { expect, test, type Page } from '@playwright/test';

// InFlight V3 with the optional model packs answered by stand-ins (src/v3/engine/modelStubs.ts): no weights exist in CI,
// so each drawn photo's file name says what the subject labels, subject finder, species and subject outline packs would
// answer. The page has the stand-ins only with `?v3stubs=1` and the init script below. Checks: Choose's Subjects groups
// and chips use the labels (with "may be" for an unsure species), the readiness badges, Edit › Masks showing the
// subject outline while the tab is open, and Tap an area adding and taking away with the outline pack's stand-in.
// Synthetic pictures only; nothing comes from a camera or a person.

const SUBJECT = { x: 0.32, y: 0.45, w: 0.27, h: 0.3 };
const bird = (common: string, share: number, label = 'seabird') => ({
  labels: [{ label, score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'bird' }],
  species: { common, scientific: `${common} (stand-in)`, share }, outline: true,
});
const STUBS = {
  photos: {
    'puffin-1.jpg': bird('Atlantic Puffin', 0.95),
    'puffin-2.jpg': bird('Atlantic Puffin', 0.95),
    'gannet-1.jpg': bird('Northern Gannet', 0.92),
    'shag-1.jpg': bird('European Shag', 0.7, 'waterbird'),
    'plane-1.jpg': { labels: [{ label: 'aircraft', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'airplane' }], outline: true },
  },
  tap: true,
  delayMs: 250,
};

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((stubs) => { (window as unknown as { __inflightV3ModelStubs: unknown }).__inflightV3ModelStubs = stubs; }, STUBS);
  await page.goto('/v3.html?v3stubs=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

/** Drawn photos with a dark, detailed subject where the stand-in finder puts it; each a different scene. */
async function addPhotos(page: Page, names: string[]) {
  const pictures = await page.evaluate(({ n, box }) => Array.from({ length: n }, (_, i) => {
    const width = 1200, height = 800;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const ground = g.createLinearGradient(0, 0, width, height);
    ground.addColorStop(0, ['#2b4a6f', '#1f3b2a', '#5a3a2a', '#3a2a40', '#6f2b4a', '#2a5a5a'][i % 6]);
    ground.addColorStop(1, ['#d9b37a', '#9ac0e0', '#e0e0a0', '#c0a0e0', '#a0e0c0', '#e0a0a0'][i % 6]);
    g.fillStyle = ground; g.fillRect(0, 0, width, height);
    const cx = (box.x + box.w / 2) * width, cy = (box.y + box.h / 2) * height;
    g.fillStyle = '#10141d'; g.beginPath(); g.ellipse(cx, cy, (box.w / 2) * width * 0.9, (box.h / 2) * height * 0.9, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 300; k += 1) {
      g.fillStyle = k % 2 ? '#3a4a66' : '#f0f0f0';
      g.fillRect(cx - width * 0.08 + ((k * 37) % (width * 0.16)), cy - height * 0.08 + ((k * 53) % (height * 0.16)), 3, 3);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), { n: names.length, box: SUBJECT });
  await page.getByTestId('v3-add-input').setInputFiles(names.map((name, i) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from(pictures[i], 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(names.length, { timeout: 60_000 });
}

const tile = (page: Page, name: string) => page.locator(`[data-testid="v3-tile"][aria-label^="${name},"]`);
const places = (page: Page) => page.getByRole('navigation', { name: 'Places' });

test('Choose: subject groups use labels, and uncertain species stay off the tile', async ({ page }) => {
  const errors = await open(page);
  await addPhotos(page, ['puffin-1.jpg', 'puffin-2.jpg', 'gannet-1.jpg', 'shag-1.jpg', 'plane-1.jpg', 'mystery-1.jpg']);

  // The chips: what was found, with counts; a photo with no label is never guessed into one.
  const chips = page.getByTestId('v3-subject-chips');
  await expect(chips.locator('[data-kind="bird"]')).toContainText('Birds (4)', { timeout: 30_000 });
  await expect(chips.locator('[data-kind="aircraft"]')).toContainText('Aircraft (1)');
  await expect(page.getByTestId('v3-subject-chip')).toHaveCount(2);

  await expect(tile(page, 'plane-1.jpg')).toHaveAttribute('aria-label', /Aircraft/);

  // Species run on the best photos and picks: pick them all (Select all, then Add to picks).
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Control+a');
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: /pick/i }).click();
  await page.keyboard.press('Escape');

  // Wait for identification to finish on a confident photo. Tentative species stay in the details, not the grid.
  await expect(tile(page, 'puffin-1.jpg')).toHaveAttribute('aria-label', /Atlantic Puffin/, { timeout: 30_000 });
  await expect(tile(page, 'puffin-1.jpg').getByTestId('v3-tile-subject')).not.toContainText('?');
  await expect(tile(page, 'shag-1.jpg')).toHaveAttribute('aria-label', /Birds/);
  await expect(tile(page, 'shag-1.jpg')).not.toHaveAttribute('aria-label', /European Shag|Not sure|May be/);
  await expect(tile(page, 'shag-1.jpg').getByTestId('v3-tile-subject')).toHaveCount(0);

  // Group by Subjects: plain names from the labels, the rest by look (approximate) or "No subject found".
  await page.getByTestId('v3-group-by').selectOption('subjects');
  const groups = page.getByTestId('v3-grid-group');
  await expect(groups.filter({ hasText: 'Birds · 2 kinds' })).toHaveCount(1);
  await expect(groups.filter({ hasText: 'Aircraft' })).toHaveCount(1);
  await expect(page.locator('.v3-group-hint')).toContainText('By what each photo shows');

  // Picking a subject shows only those photos; "All" shows everything again.
  await page.getByTestId('v3-subject-select').selectOption('aircraft');
  await expect(page.getByTestId('v3-tile')).toHaveCount(1);
  await expect(page.getByTestId('v3-subject-select')).toHaveValue('aircraft');
  await page.getByTestId('v3-subject-select').selectOption('');
  // Everything again. The grid is windowed: on a phone, with Search in the filter row and Undo above Edit picks, the
  // last group ("No subject found") sits below the fold, so the grid is scrolled to its end to find that photo too.
  await expect(tile(page, 'puffin-1.jpg')).toHaveCount(1);
  await page.getByTestId('v3-grid').evaluate((grid) => { grid.scrollTop = grid.scrollHeight; });
  await expect(tile(page, 'mystery-1.jpg')).toHaveCount(1);

  await page.getByTestId('v3-group-by').selectOption('parts');
  expect(errors).toEqual([]);
});

test('readiness badges, the subject outline in Masks while the tab is open, and Tap an area with add and take away', async ({ page }, testInfo) => {
  const errors = await open(page);
  await addPhotos(page, ['puffin-1.jpg', 'puffin-2.jpg']);
  await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 90_000 });

  // Masks: the mask view is on while the tab is open, showing the subject the outline pack drew (the same one Auto's
  // subject lift and background denoise use), with its legend in words.
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') {
    await sheet.getByRole('tab', { name: /^Auto/ }).click();
  }
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await expect(page.getByTestId('v3-mask-overlay')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('v3-mask-legend')).toContainText('Subject outlined by the subject outline pack');
  await expect(page.getByTestId('v3-mask-add-subject')).toBeEnabled();
  await expect(page.getByTestId('v3-mask-add-subject')).toHaveAttribute('title', /subject outline pack/);

  if (testInfo.project.name !== 'phone') {
    // Tap an area answered by the outline pack (stand-in): a tap adds, Alt-click takes a part away, each one step.
    await openMaskAdd(page);
    await page.getByTestId('v3-mask-add-tap').click();
    await expect(page.getByTestId('v3-mask-hint')).toHaveText('Tap to add. Alt-click or long-press to take away.');
    const canvas = page.getByTestId('v3-edit-canvas');
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(page.getByTestId('v3-mask-row')).toHaveCount(1);
    await expect(page.getByTestId('v3-mask-row')).toContainText('Area 1');
    // What drew it is recorded in the recipe and said in words (not only by colour or an icon).
    await expect(page.getByTestId('v3-mask-drawn-by')).toHaveAttribute('data-drawn-by', 'outline-pack');
    await expect(page.getByTestId('v3-mask-row')).toContainText('Tapped area');
    await page.waitForTimeout(800);
    await page.keyboard.down('Alt');
    await page.mouse.click(box.x + box.width * 0.53, box.y + box.height * 0.5);
    await page.keyboard.up('Alt');
    await expect(page.getByTestId('v3-mask-row')).toHaveCount(1); // the same area, changed, not a second one
    await page.getByTestId('v3-tap-done').click();
    await expect(page.getByTestId('v3-mask-hint')).toHaveCount(0);

    // From the keyboard: arrows move the tap point (a crosshair with its place in words), Enter adds a new area there,
    // Shift+Enter takes a part away from it; each tap is marked by shape (+ or −), not colour.
    await openMaskAdd(page);
    await page.getByTestId('v3-mask-add-tap').click();
    await expect(page.getByTestId('v3-tap-point')).toHaveAttribute('aria-label', 'Tap point: 50% across, 50% down');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    for (let n = 0; n < 3; n += 1) await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('v3-tap-point')).toHaveAttribute('aria-label', 'Tap point: 44% across, 50% down');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('v3-mask-row')).toHaveCount(2);
    await expect(page.locator('[data-testid="v3-tap-marker"][data-add="yes"]')).toHaveCount(1);
    await page.waitForTimeout(800);
    for (let n = 0; n < 3; n += 1) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+Enter');
    await expect(page.locator('[data-testid="v3-tap-marker"][data-add="no"]')).toHaveCount(1);
    await expect(page.getByTestId('v3-mask-row')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('v3-tap-point')).toHaveCount(0);

    // One-click Subject from the pipeline's outline: says the outline pack drew it. Undo and Redo take it out and back.
    await openMaskAdd(page);
    await page.getByTestId('v3-mask-add-subject').click();
    await expect(page.getByTestId('v3-mask-row')).toHaveCount(3);
    await expect(page.getByTestId('v3-mask-drawn-by')).toHaveText(/Drawn by the subject outline pack on this device/);
    await page.waitForTimeout(800);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('v3-mask-row')).toHaveCount(2);
    await page.keyboard.press('Control+Shift+z');
    await expect(page.getByTestId('v3-mask-row')).toHaveCount(3);
  }

  // Back in Choose, each pick says it is ready to edit (the pipeline found its subject and outline first).
  await places(page).getByRole('button', { name: /^Choose/ }).click();
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.locator('[data-testid="v3-ready-badge"][data-ready="ready"]')).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByTestId('v3-ready-badge').first()).toHaveText('Ready to edit');
  expect(errors).toEqual([]);
});

test('with no stand-ins (every model off) Choose works as before: no chips, approximate look-alike groups', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addPhotos(page, ['puffin-1.jpg', 'plane-1.jpg']);
  await expect(page.getByTestId('v3-subject-chips')).toHaveCount(0);
  await page.getByTestId('v3-group-by').selectOption('subjects');
  await expect(page.locator('.v3-group-hint')).not.toContainText('By what each photo shows');
  await page.getByTestId('v3-group-by').selectOption('parts');
  expect(errors).toEqual([]);
});

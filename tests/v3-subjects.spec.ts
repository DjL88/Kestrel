import { expect, test, type Page } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';

// InFlight V3 subject names (owner, 1 Dec 2026): the field shows the plain name ("European Shag", never "may be …")
// with a "Not sure — check" marker beside it when the suggestion is unsure; typing over it makes the name yours and the
// marker goes, with Undo; several photos get one name at once (Set subject…) as one Undo step from its receipt in Jobs;
// Apply edits to selected… offers Light, Colour and Detail, with the crop off unless ticked; and Settings › About holds
// the credits and licences. The model packs are answered by stand-ins (src/v3/engine/modelStubs.ts), as in
// v3-models.spec.ts. Synthetic pictures only; nothing comes from a camera or a person.

const SUBJECT = { x: 0.32, y: 0.45, w: 0.27, h: 0.3 };
const bird = (common: string, share: number, label = 'seabird') => ({
  labels: [{ label, score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'bird' }],
  species: { common, scientific: `${common} (stand-in)`, share },
});
const plane = { labels: [{ label: 'aircraft', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'airplane' }] };
const STUBS = {
  photos: { 'puffin-1.jpg': bird('Atlantic Puffin', 0.95), 'shag-1.jpg': bird('European Shag', 0.7, 'waterbird'), 'plane-1.jpg': plane, 'plane-2.jpg': plane },
  delayMs: 100,
};

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((stubs) => { (window as unknown as { __inflightV3ModelStubs: unknown }).__inflightV3ModelStubs = stubs; }, STUBS);
  await page.goto('/v3.html?v3stubs=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

async function addPhotos(page: Page, names: string[]) {
  const pictures = await page.evaluate(({ n, box }) => Array.from({ length: n }, (_, i) => {
    const width = 1200, height = 800;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a', '#3a2a40'][i % 4]; g.fillRect(0, 0, width, height);
    g.fillStyle = '#10141d';
    g.beginPath(); g.ellipse((box.x + box.w / 2) * width, (box.y + box.h / 2) * height, box.w * width * 0.45, box.h * height * 0.45, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 200; k += 1) { g.fillStyle = k % 2 ? '#3a4a66' : '#f0f0f0'; g.fillRect(400 + ((k * 37) % 200), 380 + ((k * 53) % 120), 3, 3); }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), { n: names.length, box: SUBJECT });
  await page.getByTestId('v3-add-input').setInputFiles(names.map((name, i) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from(pictures[i], 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('v3-choose-summary')).toContainText(/All \d+ measured/, { timeout: 90_000 });
  await page.getByLabel('Stack bursts').uncheck();
  await expect(page.getByTestId('v3-tile')).toHaveCount(names.length, { timeout: 60_000 });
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

/** Pick every photo so the species stand-in runs on them (species run on the best and the picks). */
async function pickAll(page: Page, phone: boolean, names: string[]) {
  await tick(page, phone, names);
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: /pick/i }).click();
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: 'Clear' }).click();
}

test('the subject field: a plain name, "Not sure — check" beside it, typed over to make it yours, and Undo', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  await addPhotos(page, ['puffin-1.jpg', 'shag-1.jpg']);
  await pickAll(page, phone, ['puffin-1.jpg', 'shag-1.jpg']);
  await expect(tile(page, 'shag-1.jpg')).toHaveAttribute('aria-label', /European Shag, Not sure/, { timeout: 30_000 });
  await expect(tile(page, 'puffin-1.jpg')).toHaveAttribute('aria-label', /Atlantic Puffin/);
  await expect(tile(page, 'puffin-1.jpg')).not.toHaveAttribute('aria-label', /not sure|May be/i);

  // Open the unsure one: on a computer it is in This photo; on a phone a tap opens it full screen.
  if (phone) await tile(page, 'shag-1.jpg').tap(); else await tile(page, 'shag-1.jpg').click();
  const field = page.getByTestId('v3-subject').first();
  const input = field.getByTestId('v3-subject-input');
  await expect(input).toHaveValue('European Shag');
  await expect(field).toHaveAttribute('data-sure', 'false');
  const mark = field.getByTestId('v3-subject-not-sure');
  await expect(mark).toBeVisible();
  await expect(mark).toContainText(phone ? 'Not sure' : 'Not sure — check');
  // Read out with the field, and explained by its tooltip; never colour alone (an icon and words).
  await expect(input).toHaveAttribute('aria-describedby', new RegExp(await mark.getAttribute('id') ?? 'missing'));
  await expect(mark).toHaveAttribute('title', /Type over it/);
  await expect(input).not.toHaveValue(/may be|probably/i);

  // Type over it: yours, sure, the marker goes.
  await input.fill('Shag');
  await input.press('Enter');
  await expect(field).toHaveAttribute('data-source', 'person');
  await expect(field).toHaveAttribute('data-sure', 'true');
  await expect(field.getByTestId('v3-subject-not-sure')).toHaveCount(0);
  await expect(input).toHaveValue('Shag');
  await expect(tile(page, 'shag-1.jpg')).toHaveAttribute('aria-label', /, Shag(,|$)/);

  // Undo puts the suggestion back, marked again.
  await field.getByTestId('v3-subject-undo').click();
  await expect(input).toHaveValue('European Shag');
  await expect(field.getByTestId('v3-subject-not-sure')).toBeVisible();
  if (phone) await page.getByTestId('v3-large').getByRole('button', { name: /^Back/ }).click();
  expect(errors).toEqual([]);
});

test('several photos at once: Set subject… names them all as yours, one Undo from Jobs; Apply edits offers the parts', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const errors = await open(page);
  await addPhotos(page, ['plane-1.jpg', 'plane-2.jpg', 'shag-1.jpg']);
  await tick(page, phone, ['plane-1.jpg', 'plane-2.jpg']);
  const bar = page.getByTestId('v3-selection-bar');

  // Apply edits to selected…: Light, Colour and Detail ticked; Crop and format off unless ticked; nothing to copy yet.
  await bar.getByTestId('v3-bulk-edits').click();
  const edits = page.getByTestId('v3-bulk-edits-form');
  for (const part of ['light', 'colour', 'detail']) await expect(edits.locator(`input[data-part="${part}"]`)).toBeChecked();
  for (const part of ['crop', 'masks', 'heal']) await expect(edits.locator(`input[data-part="${part}"]`)).not.toBeChecked();
  await expect(edits.getByTestId('v3-bulk-edits-apply')).toBeDisabled();
  await bar.getByTestId('v3-bulk-edits').click();

  // Set subject…: one name for both, from the keyboard.
  await bar.getByTestId('v3-bulk-subject').click();
  const name = page.getByTestId('v3-bulk-subject-input');
  await expect(name).toBeFocused();
  await name.fill('Spitfire');
  await name.press('Enter');
  for (const one of ['plane-1.jpg', 'plane-2.jpg']) await expect(tile(page, one)).toHaveAttribute('aria-label', /, Spitfire(,|$)/);
  await expect(tile(page, 'shag-1.jpg')).not.toHaveAttribute('aria-label', /Spitfire/);
  await bar.getByRole('button', { name: 'Clear' }).click();

  // The receipt in Jobs: what changed, and one Undo for the whole batch. No Jobs tab (owner, 30 Nov 2026; #2077): the
  // Jobs line on a phone, the Jobs bar's list button on a computer.
  await page.getByTestId(phone ? 'v3-jobs-line' : 'v3-jobs-toggle').click();
  const list = phone ? page.getByTestId('v3-jobs-sheet') : page.getByTestId('v3-jobs-list');
  await expect(list).toBeVisible();
  await list.getByTestId('v3-jobs-done').locator('summary').click();
  const receipt = list.getByTestId('v3-receipt').filter({ hasText: 'Subject: Spitfire' });
  await expect(receipt).toContainText('2 photos changed');
  await receipt.getByTestId('v3-receipt-undo').click();
  await expect(receipt.getByTestId('v3-receipt-undone')).toContainText('2 photos are back');
  for (const one of ['plane-1.jpg', 'plane-2.jpg']) await expect(tile(page, one)).not.toHaveAttribute('aria-label', /Spitfire/);
  expect(errors).toEqual([]);
});

test('Settings › About holds the credits and licences; model names appear there and nowhere else', async ({ page }) => {
  const errors = await open(page);
  // On a phone Settings is in the ⋯ menu.
  if (!(await page.getByTestId('v3-settings-button').isVisible())) await page.getByTestId('v3-more-menu').click();
  await page.getByTestId('v3-settings-button').click();
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await openV3SettingsTab(page, 'account');
  const about = page.getByTestId('v3-about');
  await expect(about.getByRole('heading', { name: 'About' })).toBeVisible();
  await about.getByTestId('v3-credits').locator(':scope > summary').click();
  await expect(about.getByTestId('v3-credits')).toContainText('Models');
  await about.getByTestId('v3-licences').locator(':scope > summary').click();
  await expect(about.getByTestId('v3-licence-entry').first()).toContainText('Code licence');
  await about.getByTestId('v3-open-source-notices').locator(':scope > summary').click();
  await expect(about.getByTestId('v3-open-source-notices')).toContainText('Third-party notices', { timeout: 15_000 });
  // Outside About, Settings uses plain roles, never a model's own name.
  const outside = await page.getByTestId('v3-settings').evaluate((sheet) => {
    const copy = sheet.cloneNode(true) as HTMLElement;
    copy.querySelector('[data-testid="v3-about"]')?.remove();
    return copy.textContent ?? '';
  });
  expect(outside).not.toMatch(/SigLIP|BioCLIP|SAM 2|RF-DETR|ONNX|int8/i);
  expect(errors).toEqual([]);
});

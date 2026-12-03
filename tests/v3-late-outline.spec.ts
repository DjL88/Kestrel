import { openMaskAdd } from './v3-edit-helpers';
import { expect, test, type Page } from '@playwright/test';

// The subject outline pack's outline arrives after Edit opened (as the real SAM 2.1 encoder's 10–13 s in a browser,
// longer than Edit's 4 s wait): it must still become the subject, honestly. If the picture uses Auto's subject masks,
// Masks offers "Use it" (one Undo step; Undo brings the offer back); otherwise it simply becomes the subject Masks uses.
// Stand-ins only (src/v3/engine/modelStubs.ts): the outline stage is held back by `outlineDelayMs`. Synthetic pictures.

const SUBJECT = { x: 0.32, y: 0.45, w: 0.27, h: 0.3 };
const STUBS = {
  photos: { 'heron-1.jpg': { labels: [{ label: 'waterbird', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'bird' }], outline: true } },
  delayMs: 50,
  outlineDelayMs: 7_000,
};

test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'Engine behaviour; the layout is checked elsewhere.'); });

async function openEdit(page: Page) {
  await page.addInitScript((stubs) => { (window as unknown as { __inflightV3ModelStubs: unknown }).__inflightV3ModelStubs = stubs; }, STUBS);
  await page.goto('/v3.html?v3stubs=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const picture = await page.evaluate((box) => {
    const width = 1200, height = 800;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const ground = g.createLinearGradient(0, 0, width, height);
    ground.addColorStop(0, '#2b4a6f'); ground.addColorStop(1, '#d9b37a');
    g.fillStyle = ground; g.fillRect(0, 0, width, height);
    const cx = (box.x + box.w / 2) * width, cy = (box.y + box.h / 2) * height;
    g.fillStyle = '#10141d'; g.beginPath(); g.ellipse(cx, cy, (box.w / 2) * width * 0.9, (box.h / 2) * height * 0.9, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 300; k += 1) {
      g.fillStyle = k % 2 ? '#3a4a66' : '#f0f0f0';
      g.fillRect(cx - width * 0.08 + ((k * 37) % (width * 0.16)), cy - height * 0.08 + ((k * 53) % (height * 0.16)), 3, 3);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }, SUBJECT);
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'heron-1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(picture, 'base64') }]);
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  // Straight to Edit, before the outline is in (it takes 7 s here).
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 90_000 });
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') await sheet.getByRole('tab', { name: /^Auto/ }).click();
  await page.getByRole('tab', { name: /^Masks/ }).click();
}

test('a subject outline that lands after Edit opened becomes the subject, never changing the picture unasked', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openEdit(page);
  const legend = page.getByTestId('v3-mask-legend');
  // First the built-in subject (the outline was not in within Edit's wait).
  await expect(legend).toContainText('Subject found automatically', { timeout: 30_000 });
  // Then the outline lands: either offered (the picture uses Auto's subject) or simply used (it does not).
  const offer = page.getByTestId('v3-better-subject');
  await expect(offer.or(legend.filter({ hasText: 'Subject outlined by the subject outline pack' }))).toBeVisible({ timeout: 30_000 });
  if (await offer.isVisible()) {
    await expect(legend).toContainText('Subject found automatically'); // nothing changed unasked
    await expect(offer).toContainText('A better subject outline is ready (on this device)');
    await page.getByTestId('v3-better-subject-use').click();
    await expect(offer).toHaveCount(0);
    await expect(legend).toContainText('Subject outlined by the subject outline pack');
    // One Undo step: Undo goes back to the built-in subject and offers it again; Redo uses it again.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    await page.keyboard.press('Control+z');
    await expect(offer).toBeVisible();
    await expect(legend).toContainText('Subject found automatically');
    await page.keyboard.press('Control+Shift+z');
    await expect(offer).toHaveCount(0);
    await expect(legend).toContainText('Subject outlined by the subject outline pack');
    test.info().annotations.push({ type: 'path', description: 'offered, used, undone, redone' });
  } else {
    test.info().annotations.push({ type: 'path', description: 'used directly (the picture does not use the subject)' });
  }
  // The one-click Subject now says the outline pack drew it.
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-subject').click();
  await expect(page.getByTestId('v3-mask-drawn-by')).toHaveAttribute('data-drawn-by', 'outline-pack');
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

/**
 * Zoom to eye by pointer: its own button where the photo row has room for it, else the item in the zoom (%) menu (a
 * narrow row keeps the photo its space). Both are named "Zoom to eye" and say E.
 */
async function zoomToEye(page: Page) {
  const button = page.getByTestId('v3-zoom-eye');
  if (await button.isVisible()) {
    await expect(button).toHaveAccessibleName('Zoom to eye');
    await expect(button).toHaveAttribute('aria-keyshortcuts', 'E');
    await button.click();
    return;
  }
  await page.getByTestId('v3-zoom-percent').click();
  const item = page.getByTestId('v3-zoom-eye-item');
  await expect(item).toHaveAccessibleName(/^Zoom to eye/);
  await expect(item).toHaveAttribute('aria-keyshortcuts', 'E');
  await item.click();
}

// InFlight V3 Zoom to eye (E, and its button by the zoom buttons). Owner, 1 Dec 2026: a confident eye from the animal
// eyes pack inside the subject's box; else the camera's focus area; else the middle of the crop or picture. A bird
// never goes to the eye model. The words always say where it went, and why when it is not an eye. Drawn photos only.

const NO_EYE = /^(No subject box to look in|The animal eyes pack is not on this device|No eye found with confidence)\. 100%, centred on the (camera's focus area|middle of the picture|middle of the crop)\.$/;

test('Edit: Zoom to eye goes to 100% and says where it centred; without the eye pack it never claims an eye', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the key and the button row are checked on the computer');
  await openEdit(page, 1);
  const level = page.getByTestId('v3-zoom-level');
  await expect(level).not.toHaveText('Zoom 100%');
  const message = page.getByTestId('v3-message').last();

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('e');
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-edit')).toBeVisible(); // E in Edit zooms; it does not leave for another place
  await expect(message).toHaveText(NO_EYE);

  await page.keyboard.press('0');
  await expect(level).not.toHaveText('Zoom 100%');
  await zoomToEye(page);
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-navigator')).toBeVisible();
  await expect(message).toHaveText(NO_EYE);
  await expect(message).not.toContainText(/found by the animal eyes pack|sharp|in focus/i);
});

const SUBJECT = { x: 0.32, y: 0.45, w: 0.27, h: 0.3 };
const EYE = { x: 0.52, y: 0.5, score: 1.2 };
// The pipeline's and the eye pack's stand-ins (src/v3/engine/modelStubs.ts): a mammal whose eye the pack finds, a bird.
const STUBS = {
  photos: {
    'deer-1.jpg': { labels: [{ label: 'mammal', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'animal' }], eye: EYE },
    'bird-1.jpg': { labels: [{ label: 'bird', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'bird' }], eye: EYE },
  },
};

test('Edit: a mammal\'s eye from the eye pack is centred on; a bird goes to the focus area or middle and says why', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'checked on the computer');
  await page.addInitScript((stubs) => { (window as unknown as { __inflightV3ModelStubs: unknown }).__inflightV3ModelStubs = stubs; }, STUBS);
  await page.goto('/v3.html?v3stubs=1&v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const names = Object.keys(STUBS.photos);
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 800;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#6e8a69', '#5a7aa0'][i % 2]; g.fillRect(0, 0, 1200, 800);
    g.fillStyle = '#3a2a20'; g.beginPath(); g.ellipse(546, 480, 150, 110, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 300; k += 1) { g.fillStyle = k % 2 ? '#806040' : '#f0e0c0'; g.fillRect(450 + ((k * 37) % 190), 420 + ((k * 53) % 120), 3, 3); }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), names.length);
  await page.getByTestId('v3-add-input').setInputFiles(names.map((name, i) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from(pictures[i], 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  // Both photos' kind and subject box have landed before Edit opens.
  await expect.poll(() => page.evaluate(() => (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: { found?: { kind: string | null; subject: unknown } }[] } } } }).__inflightV3
    .engine.snapshot().photos.filter((p) => p.found?.kind && p.found.subject).length), { timeout: 90_000 }).toBe(names.length);
  await page.getByRole('button', { name: new RegExp(`^Edit ${names.length} picks?\\b`) }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();

  const said: Record<string, { on: string; x: number; y: number; text: string }> = {};
  for (let i = 0; i < names.length; i += 1) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    if (i > 0) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('e');
    await expect.poll(() => page.evaluate(() => performance.getEntriesByName('v3:zoom-eye').length), { timeout: 30_000 }).toBe(i + 1);
    const aim = await page.evaluate(() => (performance.getEntriesByName('v3:zoom-eye').at(-1) as PerformanceMark).detail as { photo: string; on: string; x: number; y: number });
    await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
    said[aim.photo] = { ...aim, text: (await page.getByTestId('v3-message').last().textContent()) ?? '' };
  }
  expect(said['deer-1.jpg'].on).toBe('eye');
  expect(said['deer-1.jpg'].x).toBeCloseTo(EYE.x, 5);
  expect(said['deer-1.jpg'].text).toBe('100%, centred on an eye found by the animal eyes pack. Focus is not checked.');
  // The bird's stand-in has an "eye" too, but a bird is never asked: the words say why.
  expect(said['bird-1.jpg'].on).not.toBe('eye');
  expect(said['bird-1.jpg'].text).toMatch(/^The animal eyes pack does not cover birds\. 100%, centred on the (camera's focus area|middle of the picture)\.$/);
  await expect(page.getByTestId('v3-message').last()).not.toContainText(/sharp|in focus/i);
});

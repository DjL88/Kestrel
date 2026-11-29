import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Shoot moments (preview, off by default): the project list says what is left to review, and the launch welcome's
 * "pick up" card says how many are still to review and opens on the next one. With the preview off both are unchanged.
 */

const PREVIEW_KEY = 'kestrel.preview.shoot-moments.v1';
const PROFILE = { signedIn: true, displayName: 'Sam', initial: 'S' };
const PHOTOS = [
  { name: 'DSC_0001.jpg', file: 'tests/fixtures/exif-photo.jpg' },
  // Two photos taken far apart, so they never stack as a burst.
  { name: 'DSC_0002.jpg', file: 'tests/fixtures/gps-london.jpg' },
];

const setPreview = (page: Page, on: boolean) => page.evaluate(([key, value]) => {
  if (value) localStorage.setItem(key, '1'); else localStorage.removeItem(key);
}, [PREVIEW_KEY, on] as const);

/**
 * Makes a real project of two photos through the app. With flagFirst (desktop: the phone's tile controls are another
 * screen's), flags the first in the order shown and leaves it open: the photo they had open has a decision, and one photo
 * is still to review. Returns the photo ids in order.
 */
async function twoPhotos(page: Page, name: string, flagFirst: boolean): Promise<string[]> {
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project', exact: true }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Create project', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: /^Import/ }).first().click();
  await (await chooser).setFiles(PHOTOS.map((photo) => ({ name: photo.name, mimeType: 'image/jpeg', buffer: readFileSync(photo.file) })));
  const options = root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option');
  await expect(options).toHaveCount(2, { timeout: 30_000 });
  const ids = await options.evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('data-photo-id') ?? ''));
  if (flagFirst) {
    const tile = root.getByRole('listbox', { name: 'Project photographs' }).locator(`[data-photo-id="${ids[0]}"]`);
    await tile.click();
    await expect(tile).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('f');
    await expect(root.getByRole('button', { name: 'Unflag DSC_0001.jpg' })).toHaveCount(1);
    await tile.click();
    await expect(tile).toHaveAttribute('aria-selected', 'true');
  }
  // Stored before the next launch: closing no longer asks first (as in v2-welcome), and the welcome remembered it.
  const closeIsBlocked = () => page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await expect.poll(closeIsBlocked, { timeout: 20_000 }).toBe(false);
  return ids;
}

const remembered = (page: Page) => page.evaluate(() => {
  try { return JSON.parse(localStorage.getItem('inflight.launch.lastProject') ?? 'null') as { name?: string; toReview?: number } | null; } catch { return null; }
});

test('the project list says what is left to review only with the preview on, on its own line, without pushing the page wider', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const desktop = testInfo.project.name === 'desktop';
  await page.goto('/?v2');
  await twoPhotos(page, 'Heron pool', desktop);
  await expect.poll(async () => (await remembered(page))?.name, { timeout: 10_000 }).toBe('Heron pool');

  // Off (the default): the row reads as it always has.
  await page.goto('/?v2');
  const row = page.getByTestId('project-row').filter({ hasText: 'Heron pool' });
  await expect(row).toBeVisible({ timeout: 20_000 });
  const meta = desktop ? '2 photos · 1 flagged' : '2 photos · 0 flagged';
  await expect(row).toContainText(meta);
  await expect(row.getByTestId('project-progress')).toHaveCount(0);
  // The photo count and date line, word for word, and whether it fits its box, to compare with the preview on.
  const metaLine = row.locator('p').first();
  const metaText = await metaLine.textContent();
  const metaFits = () => metaLine.evaluate((line) => line.scrollWidth <= line.clientWidth);
  expect(await metaFits()).toBe(true);

  // On: what is left, in words, on a line of its own under the photo count.
  await setPreview(page, true);
  await page.goto('/?v2');
  await expect(row.getByTestId('project-progress')).toHaveText(desktop ? '1 to review' : '2 to review', { timeout: 20_000 });
  await expect(row).toContainText(meta);
  // The line above is untouched: the same words, and still not cut off.
  expect(await metaLine.textContent()).toBe(metaText);
  expect(await metaFits()).toBe(true);
  // Plain text: no progress bar, no meter.
  await expect(row.locator('progress, [role="progressbar"], [role="meter"]')).toHaveCount(0);
  // Nothing runs off the side, on a phone included.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Desktop (flagging by key needs the desktop photo grid): with every photo decided the row says so, in words.
  if (!desktop) return;
  const root = page.locator('.inflight-v2');
  await row.getByRole('button', { name: 'Heron pool', exact: true }).click();
  const grid = root.getByRole('listbox', { name: 'Project photographs' });
  const second = grid.getByRole('option').nth(1);
  await expect(second).toBeVisible({ timeout: 20_000 });
  await second.click();
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('f');
  await expect(root.getByRole('button', { name: 'Unflag DSC_0002.jpg' })).toHaveCount(1);
  await root.getByRole('button', { name: 'Back to projects' }).first().click();
  await expect(row.getByTestId('project-progress')).toHaveText('All decided', { timeout: 20_000 });
  await expect(row).toContainText('2 photos · 2 flagged');
});

test('the pick-up card says how many are still to review and opens on the next one; with the preview off it is unchanged', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Flagging a photo by key needs the desktop photo grid; the phone card is checked from a remembered count below.');
  test.setTimeout(120_000);
  await page.goto('/?v2');
  await setPreview(page, true);
  await page.goto('/?v2');
  const ids = await twoPhotos(page, 'Marsh at first light', true);
  await expect.poll(async () => (await remembered(page))?.toReview, { timeout: 10_000 }).toBe(1);
  await page.evaluate((profile) => localStorage.setItem('inflight.launch.profile', JSON.stringify(profile)), PROFILE);

  const root = page.locator('.inflight-v2');
  const selected = root.getByRole('listbox', { name: 'Project photographs' }).locator('[role="option"][aria-selected="true"]');

  // On: the card says what is left, in words, and opens on the photo still to review rather than the one left open.
  await page.goto('/?v2&splash=1');
  const splash = page.getByTestId('splash');
  const card = splash.getByTestId('welcome-last-project');
  await expect(card).toContainText('Marsh at first light');
  await expect(splash.getByTestId('welcome-last-project-progress')).toHaveText('1 photo still to review · Opens on the next photo to review');
  await expect(card).toHaveAccessibleDescription('1 photo still to review · Opens on the next photo to review');
  await card.click();
  await expect(splash).toHaveCount(0, { timeout: 10_000 });
  await expect(selected).toHaveCount(1, { timeout: 20_000 });
  await expect(selected).toHaveAttribute('data-photo-id', ids[1]);

  // Back on the project list and in again by name: only the card carries on reviewing, so nothing else jumps.
  // (The photo now open is the one still to review, so put the decided one back first.)
  const tile = (id: string) => root.getByRole('listbox', { name: 'Project photographs' }).locator(`[data-photo-id="${id}"]`);
  await tile(ids[0]).click();
  await expect(tile(ids[0])).toHaveAttribute('aria-selected', 'true');
  await root.getByRole('button', { name: 'Back to projects' }).first().click();
  await page.getByTestId('project-row').filter({ hasText: 'Marsh at first light' }).getByRole('button', { name: 'Marsh at first light', exact: true }).click();
  await expect(selected).toHaveAttribute('data-photo-id', ids[0], { timeout: 20_000 });
  const closeIsBlocked = () => page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await expect.poll(closeIsBlocked, { timeout: 20_000 }).toBe(false);

  // Off: the card is as it always was, and opens on the photo they had open.
  await setPreview(page, false);
  await page.goto('/?v2&splash=1');
  await expect(card).toContainText('Marsh at first light');
  await expect(splash.getByTestId('welcome-last-project-progress')).toHaveCount(0);
  await expect(card).toContainText('2 photos');
  await card.click();
  await expect(splash).toHaveCount(0, { timeout: 10_000 });
  await expect(selected).toHaveAttribute('data-photo-id', ids[0], { timeout: 20_000 });
});

test('the pick-up card says what is left on every screen, in a long language too, without running off the side', async ({ page }) => {
  // A remembered count, as the app writes it (the project need not exist: the card is not pressed here).
  await page.addInitScript(([key, profile]) => {
    if (sessionStorage.getItem('test-seeded')) return;
    sessionStorage.setItem('test-seeded', '1');
    localStorage.setItem(key, '1');
    localStorage.setItem('inflight.launch.profile', JSON.stringify(profile));
    localStorage.setItem('inflight.launch.lastProject', JSON.stringify({
      id: 'loch-at-dusk', name: 'Loch at dusk', photoCount: 12, editedAt: '2026-11-20T08:00:00.000Z', toReview: 2,
    }));
  }, [PREVIEW_KEY, PROFILE] as const);
  const splash = page.getByTestId('splash');
  const card = splash.getByTestId('welcome-last-project');
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await page.goto('/?v2&stub=1&splash=1');
  await expect(card).toContainText('Loch at dusk');
  await expect(splash.getByTestId('welcome-last-project-progress')).toHaveText('2 photos still to review · Opens on the next photo to review');
  await expect(card).toHaveAccessibleDescription('2 photos still to review · Opens on the next photo to review');
  await expect(card).toContainText('12 photos');
  expect(await fits()).toBe(true);

  // German, among the longest drafts: the line wraps inside the card rather than pushing the page wider.
  await page.evaluate(() => localStorage.setItem('kestrel-language', 'de'));
  await page.goto('/?v2&stub=1&splash=1');
  await expect(splash.getByTestId('welcome-last-project-progress')).toHaveText('2 Fotos noch zu prüfen · Öffnet beim nächsten Foto, das zu prüfen ist');
  await expect(card).toHaveAccessibleDescription('2 Fotos noch zu prüfen · Öffnet beim nächsten Foto, das zu prüfen ist');
  expect(await fits()).toBe(true);
  expect(await card.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);

  // Nothing left to review: the card is as it is without the preview.
  await page.evaluate(() => {
    const last = JSON.parse(localStorage.getItem('inflight.launch.lastProject')!);
    localStorage.setItem('inflight.launch.lastProject', JSON.stringify({ ...last, toReview: 0 }));
    localStorage.setItem('kestrel-language', 'en-GB');
  });
  await page.goto('/?v2&stub=1&splash=1');
  await expect(card).toContainText('Loch at dusk');
  await expect(splash.getByTestId('welcome-last-project-progress')).toHaveCount(0);
});

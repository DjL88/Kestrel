import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos, openEdit, openMaskAdd } from './v3-edit-helpers';

// Owner, 5 Dec 2026: going between Choose, Edit and Share holds your position for the selected photo. Each state is set,
// the person leaves to another place and returns, and also moves to another photo and back. Synthetic photos only.
// (Share's tab and video area across places is covered by v3-share-keep-place.spec.ts.)

async function go(page: Page, place: 'choose' | 'edit' | 'share') {
  const name = { choose: /^Choose/, edit: /^Edit/, share: /^Export/ }[place];
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe(place);
}

async function view(page: Page) {
  const box = await page.getByTestId('v3-navigator').locator('.v3-navigator-box').evaluate((el) => {
    const s = (el as HTMLElement).style;
    return { x: parseFloat(s.left), y: parseFloat(s.top), w: parseFloat(s.width), h: parseFloat(s.height) };
  });
  return { cx: box.x + box.w / 2, cy: box.y + box.h / 2, w: box.w };
}

test('Edit keeps zoom and pan, the tab, the selected area and Compare through another place and another photo', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'reads the computer canvas navigator');
  test.setTimeout(240_000);
  await openEdit(page, 2);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  const rows = page.getByTestId('v3-mask-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('aria-pressed', 'true');

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('1');
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
  const navBox = page.getByTestId('v3-navigator').locator('.v3-navigator-box');
  await navBox.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  const zoomed = await view(page);
  expect(zoomed.w).toBeLessThan(100);

  await page.getByTestId('v3-compare').click();
  await expect(page.getByTestId('v3-compare-range')).toBeVisible();

  const same = async () => {
    await expect(page.getByRole('tab', { name: /^Masks/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('v3-mask-row').first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('v3-compare-range')).toBeVisible();
    await expect.poll(async () => Math.abs((await view(page)).cx - zoomed.cx), { timeout: 30_000 }).toBeLessThan(2);
    await expect.poll(async () => Math.abs((await view(page)).cy - zoomed.cy)).toBeLessThan(2);
    expect(Math.abs((await view(page)).w - zoomed.w)).toBeLessThan(1);
  };

  // To Choose and back.
  await go(page, 'choose');
  await go(page, 'edit');
  await same();
  // To Share and back.
  await go(page, 'share');
  await go(page, 'edit');
  await same();
  // To the next photo and back: each photo keeps its own view.
  await page.getByTestId('v3-edit-next').click();
  await expect(page.getByTestId('v3-edit-next')).toBeDisabled();
  await page.getByTestId('v3-edit-prev').click();
  await same();
});

test('Choose keeps its scroll position and the open burst through Edit and back', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'desktop grid');
  test.setTimeout(240_000);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const images = await page.evaluate(() => Array.from({ length: 96 }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 120; canvas.height = 80;
    const g = canvas.getContext('2d')!;
    g.fillStyle = `hsl(${i * 137.5 % 360} 35% 45%)`;
    g.fillRect(0, 0, 120, 80);
    for (let bit = 0; bit < 7; bit += 1) { g.fillStyle = (i & (1 << bit)) ? '#eee' : '#111'; g.fillRect(5 + bit * 12, 25, 8, 30); }
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }));
  await page.getByTestId('v3-add-input').setInputFiles(images.map((data, i) => ({
    name: `memory-${String(i).padStart(3, '0')}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64'),
  })));
  await expect(page.getByTestId('v3-choose-summary')).toContainText('All 96 measured', { timeout: 120_000 });
  await page.getByLabel('Stack bursts').uncheck();
  await page.getByTestId('v3-choose-filter').selectOption('all');
  const grid = page.getByTestId('v3-grid');
  await grid.focus();
  await page.keyboard.press('Home');
  await grid.evaluate((el) => { el.scrollTop = 1200; });
  const top = () => grid.evaluate((el) => {
    const t = el.getBoundingClientRect().top;
    const tile = [...el.querySelectorAll<HTMLElement>('[data-photo-id]')].find((p) => p.getBoundingClientRect().bottom > t + 2);
    return tile ? { id: tile.dataset.photoId, offset: Math.round(tile.getBoundingClientRect().top - t) } : { id: undefined, offset: 0 };
  });
  await expect.poll(async () => (await top()).id).toBeTruthy();
  const before = await top();
  await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(500);

  // Leaving Choose unmounts the grid; the view choices (Stack bursts, Show) and the top row come back with it.
  await grid.focus();
  await page.keyboard.press('Enter'); // opens the selected photo in Edit (added to the picks first)
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await go(page, 'choose');
  await expect(page.getByLabel('Stack bursts')).not.toBeChecked();
  await expect.poll(async () => (await top()).id).toBe(before.id);
  await expect.poll(async () => Math.abs((await top()).offset - before.offset)).toBeLessThan(3);
});

test('Choose keeps an expanded burst open through Edit and back', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'desktop grid');
  test.setTimeout(240_000);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading').or(page.getByTestId('v3-tabbar')).first()).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 6);
  await expect(page.getByRole('button', { name: /^Edit 6 picks?\b/ }).first()).toBeVisible({ timeout: 90_000 });
  const stack = page.getByTestId('v3-tile').filter({ has: page.getByTestId('v3-burst-expand') });
  await expect(stack).toHaveCount(1, { timeout: 30_000 });
  await stack.getByTestId('v3-burst-expand').click();
  await expect(page.getByTestId('v3-tile')).toHaveCount(6);
  await page.getByTestId('v3-tile').first().click();
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await go(page, 'choose');
  await expect(page.getByTestId('v3-tile')).toHaveCount(6);
});

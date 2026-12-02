import { expect, test, type Locator, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Owner, 1 Dec (six NEFs of a dipper): a burst stack tile showed only "×6" on a blank tile, and there was no way to open
// the burst to choose or to check the decision. Six drawn photos (no one's photo) make one burst. This checks that the
// stack tile shows its picture under the All and Good filters, that one click shows the picture beside the grid, and
// that the burst opens in place (the ×6 badge, or "Show all 6" by keyboard): every frame with its rank, "Best" and
// Keep / Set aside, then folds again (Fold, or Escape).

async function pictureOnScreen(img: Locator, uncovered = true) {
  await expect(img).toBeVisible({ timeout: 30_000 });
  await expect(img).toHaveJSProperty('complete', true, { timeout: 30_000 });
  expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth), 'the picture has pixels').toBeGreaterThan(0);
  if (!uncovered) return;
  const onTop = await img.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el;
  });
  expect(onTop, 'the picture itself is what is on screen at its centre').toBe(true);
}

async function sixInABurst(page: Page) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading').or(page.getByTestId('v3-tabbar')).first()).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 6);
  await expect(page.getByRole('button', { name: /^Edit 6 picks?\b/ }).first()).toBeVisible({ timeout: 90_000 });
  const stack = page.getByTestId('v3-tile').filter({ has: page.getByTestId('v3-burst-expand') });
  await expect(stack).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByTestId('v3-tile')).toHaveCount(1);
  await expect(stack.getByTestId('v3-burst-expand')).toHaveText('×6');
  return stack;
}

test('Choose: a stacked burst shows its picture (All and Good), one click shows it, and it opens in place with every frame', async ({ page }, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const stack = await sixInABurst(page);

  // The stack tile's picture is on screen under All, and under Good when the drawn frames count as good.
  await pictureOnScreen(stack.locator('[data-testid="v3-tile-picture"] img'));
  const filter = page.getByRole('combobox', { name: 'Show', exact: true });
  const good = filter.locator('option[value="good"]');
  const goodCount = Number((await good.textContent())?.replace(/\D/g, '') || '0');
  await filter.selectOption('good');
  if (goodCount > 0) await pictureOnScreen(page.getByTestId('v3-tile').first().locator('[data-testid="v3-tile-picture"] img'));
  testInfo.annotations.push({ type: 'good-filter', description: `${goodCount} good` });
  await filter.selectOption('all');
  await expect(page.getByTestId('v3-tile')).toHaveCount(1);

  // One click (a tap on a phone) shows the picture: beside the grid on a computer, full screen on a phone.
  await stack.click();
  if (phone) {
    // The large view lays its zoom and focus marks over the picture, so only its pixels are checked here.
    await pictureOnScreen(page.getByTestId('v3-large').locator('img').first(), false);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('v3-large')).toBeHidden();
  } else {
    await pictureOnScreen(page.getByTestId('v3-loupe-image'));
  }

  // The bar above the grid offers "Show all 6"; pressed with the keyboard, every frame is shown in place.
  const bar = page.getByTestId('v3-bx-bar');
  const toggle = bar.getByTestId('v3-bx-toggle');
  await expect(toggle).toHaveText('Show all 6');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const frames = bar.getByTestId('v3-bx-frame');
  await expect(frames).toHaveCount(6);
  await expect(page.getByTestId('v3-tile')).toHaveCount(6);
  // Best first, then "2 of 6" … "6 of 6", in words, never colour alone.
  await expect(frames.getByTestId('v3-bx-rank')).toHaveText([/^Best/, /^2 of 6/, /^3 of 6/, /^4 of 6/, /^5 of 6/, /^6 of 6/]);
  await expect(page.getByTestId('v3-tile-rank')).toHaveCount(6);
  await expect(page.getByTestId('v3-tile-rank').filter({ hasText: /^Best$/ })).toHaveCount(1);
  await pictureOnScreen(frames.first().locator('img'));

  // Keep one frame and set another aside, per frame; each says so in words, and pressing again undoes it.
  // Keeping a frame gives it the first rank. Capture identities before decisions reorder the list,
  // otherwise a later nth() refers to a different photo, particularly on slower touch runs.
  const keptId = await frames.nth(1).getAttribute('data-photo-id');
  const asideId = await frames.nth(2).getAttribute('data-photo-id');
  expect(keptId).toBeTruthy();
  expect(asideId).toBeTruthy();
  const second = frames.and(page.locator(`[data-photo-id="${keptId}"]`));
  const third = frames.and(page.locator(`[data-photo-id="${asideId}"]`));
  await second.getByTestId('v3-bx-keep').click();
  await expect(second).toHaveAttribute('data-decision', 'keep');
  await expect(second.getByTestId('v3-bx-decision')).toHaveText('Kept');
  await expect(second.getByTestId('v3-bx-keep')).toHaveAttribute('aria-pressed', 'true');
  await expect(second).toHaveAttribute('data-rank', '1');
  expect(await frames.nth(1).getAttribute('data-photo-id')).not.toBe(keptId);
  await third.getByTestId('v3-bx-aside').click();
  await expect(third).toHaveAttribute('data-decision', 'reject');
  await expect(third.getByTestId('v3-bx-decision')).toHaveText('Set aside');
  await third.getByTestId('v3-bx-aside').click();
  await expect(third).toHaveAttribute('data-decision', 'none');
  await expect(third.getByTestId('v3-bx-decision')).toHaveText('Undecided');
  // The decision shows on the frame's tile in the grid too.
  await expect(page.locator(`[data-testid="v3-tile"][data-photo-id="${keptId}"]`)).toContainText('Kept');

  // Touch-size targets on a phone.
  if (phone) {
    for (const button of [toggle, second.getByTestId('v3-bx-keep'), second.getByTestId('v3-bx-aside')]) {
      expect((await button.boundingBox())!.height, 'a 44 px target on touch').toBeGreaterThanOrEqual(44);
    }
  }

  // Fold the burst: one tile again.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(frames).toHaveCount(0);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1);

  // The ×6 badge opens it too (a click or a tap, without opening the large view); Escape folds it.
  await page.getByTestId('v3-burst-expand').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('v3-large')).toHaveCount(0);
  await expect(page.getByTestId('v3-tile')).toHaveCount(6);
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Escape');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('v3-tile')).toHaveCount(1);
});

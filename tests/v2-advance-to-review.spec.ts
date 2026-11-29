import { openV2Settings } from './helpers';
import { expect, test, type Page } from '@playwright/test';

/**
 * Settings > Keyboard > "Move to the next photo after rating", with "The next photo still to review" chosen: after a
 * decision the photo shown moves past photos already flagged or set aside. The sample project (?stub=1) has photos 1, 2,
 * 3, 5, 8 and 12 flagged; the rest have no decision yet.
 */
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'Culling from the keyboard with the filmstrip is a desktop layout.');
});

const shownId = (page: Page) => page.locator('.inflight-v2 [role="option"][data-photo-id][aria-selected="true"]').first().getAttribute('data-photo-id');

async function stepTo(page: Page, id: string) {
  for (let i = 0; i < 25 && (await shownId(page)) !== id; i++) {
    await page.keyboard.press('ArrowRight');
  }
  await expect.poll(() => shownId(page)).toBe(id);
}

test('?v2 after a decision, the next photo still to review is shown, quick presses lose no step, and the end is said in words', async ({ page }) => {
  await page.goto('/?v2&stub=1&autostart=1');
  const root = page.locator('.inflight-v2');
  await expect(root.locator('[role="option"][data-photo-id]').first()).toBeVisible();

  await openV2Settings(page);
  await root.getByRole('tab', { name: 'Keyboard' }).or(root.getByRole('button', { name: 'Keyboard' })).first().click();
  // The choice of where to move only appears once moving after a decision is on (off by default).
  await expect(root.getByRole('radiogroup', { name: 'Which photo comes next' })).toHaveCount(0);
  await root.getByRole('switch', { name: 'Move to the next photo after rating' }).click();
  const group = root.getByRole('radiogroup', { name: 'Which photo comes next' });
  await expect(group.getByRole('radio', { name: 'The next photo', exact: true })).toHaveAttribute('aria-checked', 'true');
  // Keyboard: the arrow keys move between the two choices.
  await group.getByRole('radio', { name: 'The next photo', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  const toReview = group.getByRole('radio', { name: 'The next photo still to review' });
  await expect(toReview).toHaveAttribute('aria-checked', 'true');
  await expect(toReview).toBeFocused();
  await expect(root.getByText('Photos already flagged or set aside are skipped.', { exact: false })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(group).toHaveCount(0);

  // Photo 4 has no decision. Setting it aside (X) skips photo 5, which is flagged, and shows photo 6.
  await stepTo(page, 'photo-4');
  await page.keyboard.press('x');
  await expect.poll(() => shownId(page)).toBe('photo-6');

  // Two quick presses: photos 6 and 7 are set aside, photo 8 (flagged) is skipped, and photo 9 is shown.
  await page.keyboard.press('x');
  await page.keyboard.press('x');
  await expect.poll(() => shownId(page)).toBe('photo-9');
  await expect(root.getByTestId('decision-filter-set-aside').first()).toContainText('3');

  // The last photo: nothing is left ahead, so the photo stays and a note says so.
  await stepTo(page, 'photo-20');
  await page.keyboard.press('x');
  await expect(root.getByTestId('action-notice')).toContainText('No more photos to review after this one in the photos shown.');
  expect(await shownId(page)).toBe('photo-20');
});

test('?v2 with "The next photo" (the starting choice), a decision moves to the neighbour even when it is already flagged', async ({ page }) => {
  await page.goto('/?v2&stub=1&autostart=1');
  const root = page.locator('.inflight-v2');
  await expect(root.locator('[role="option"][data-photo-id]').first()).toBeVisible();
  await openV2Settings(page);
  await root.getByRole('tab', { name: 'Keyboard' }).or(root.getByRole('button', { name: 'Keyboard' })).first().click();
  await root.getByRole('switch', { name: 'Move to the next photo after rating' }).click();
  await page.keyboard.press('Escape');

  await stepTo(page, 'photo-4');
  await page.keyboard.press('x');
  await expect.poll(() => shownId(page)).toBe('photo-5');
});

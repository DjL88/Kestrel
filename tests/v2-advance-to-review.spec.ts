import { openV2Settings } from './helpers';
import { expect, test, type Page } from '@playwright/test';

/**
 * Settings > Keyboard > "Move to the next photo after rating", with "The next photo still to review" chosen: after a
 * decision the photo shown moves past photos already flagged or set aside. The choice follows the next-to-review
 * feature (as N and Shift+N do): it is on in the app's own workspace, and off in the sample project (?stub=1), which
 * stands in for an admin switching it off.
 */
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'Culling from the keyboard with the filmstrip is a desktop layout.');
});

const shownId = (page: Page) => page.locator('.inflight-v2 [role="option"][data-photo-id][aria-selected="true"]').first().getAttribute('data-photo-id');

/** Six small distinct PNGs, so each import is its own photo. */
async function pngs(page: Page): Promise<string[]> {
  return page.evaluate(() => ['#a05030', '#3070a0', '#40a060', '#a0a040', '#7040a0', '#30a0a0'].map((colour) => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 48;
    const g = c.getContext('2d')!; g.fillStyle = colour; g.fillRect(0, 0, 64, 48);
    return c.toDataURL('image/png').split(',')[1];
  }));
}

async function openKeyboardSettings(page: Page) {
  const root = page.locator('.inflight-v2');
  await openV2Settings(page);
  await root.getByRole('tab', { name: 'Keyboard' }).or(root.getByRole('button', { name: 'Keyboard' })).first().click();
}

test('?v2 after a decision, the next photo still to review is shown, two decisions in a row each move on, and the end is said in words', async ({ page }) => {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel(/name/i).first().fill('Advance to review');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const files = await pngs(page);
  const chooser = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: /^Import/ }).first().click();
  await (await chooser).setFiles(files.map((data, i) => ({ name: `walk_${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(data, 'base64') })));
  const options = root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option');
  await expect(options).toHaveCount(6, { timeout: 30000 });
  const selected = () => options.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-selected') === 'true'));

  // Flag the second and fourth photos while moving after a decision is still off (its starting state).
  await options.nth(1).click();
  await page.keyboard.press('f');
  await options.nth(3).click();
  await page.keyboard.press('f');

  await openKeyboardSettings(page);
  // The choice of where to move only appears once moving after a decision is on.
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

  // The first photo has no decision. Setting it aside (X) skips the second, which is flagged, and shows the third.
  await options.nth(0).click();
  await expect.poll(selected).toBe(0);
  await page.keyboard.press('x');
  await expect.poll(selected).toBe(2);

  // Two decisions in a row: the third and fifth photos are set aside, the fourth (flagged) is skipped, the sixth is shown.
  await page.keyboard.press('x');
  await expect.poll(selected).toBe(4);
  await page.keyboard.press('x');
  await expect.poll(selected).toBe(5);

  // The last photo: nothing is left ahead, so the photo stays and a note says so.
  await page.keyboard.press('x');
  await expect(root.getByText('No more photos to review after this one in the photos shown.')).toBeVisible();
  await expect.poll(selected).toBe(5);
});

test('?v2 with the next-to-review feature off, the choice is not offered and a decision moves to the neighbour even when it is already flagged', async ({ page }) => {
  await page.goto('/?v2&stub=1&autostart=1');
  const root = page.locator('.inflight-v2');
  await expect(root.locator('[role="option"][data-photo-id]').first()).toBeVisible();
  await openKeyboardSettings(page);
  await root.getByRole('switch', { name: 'Move to the next photo after rating' }).click();
  await expect(root.getByRole('switch', { name: 'Move to the next photo after rating' })).toHaveAttribute('aria-checked', 'true');
  await expect(root.getByRole('radiogroup', { name: 'Which photo comes next' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The sample project has photo 5 flagged and photo 4 with no decision yet.
  await root.locator('[role="option"][data-photo-id="photo-4"]').click();
  await expect.poll(() => shownId(page)).toBe('photo-4');
  await page.keyboard.press('x');
  await expect.poll(() => shownId(page)).toBe('photo-5');
});

import { expect, test, type Page } from '@playwright/test';

// A project card swiped left on a touch screen shows Remove (owner, 2 Dec: "Just Remove"): the same Remove as the ⋯
// menu, which asks first and goes to Recently deleted with Restore. An up-and-down move stays the page's scrolling.
// Synthetic pictures drawn in the page; nothing comes from a camera or a person.

async function addDrawn(page: Page, count: number) {
  const data = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 320;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a'][i % 3]; g.fillRect(0, 0, 480, 320);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(data.map((d, i) => ({ name: `swipe-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(d, 'base64') })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
}

/** A finger moving across the card: pointer events as a touch screen sends them. */
async function drag(page: Page, selector: string, dx: number, dy: number) {
  await page.evaluate(({ selector, dx, dy }) => {
    const el = document.querySelector(selector)!;
    const box = el.getBoundingClientRect();
    const x = box.left + box.width * 0.7, y = box.top + box.height / 2;
    const fire = (type: string, px: number, py: number) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 7, clientX: px, clientY: py, isPrimary: true }));
    fire('pointerdown', x, y);
    for (let i = 1; i <= 6; i += 1) fire('pointermove', x + (dx * i) / 6, y + (dy * i) / 6);
    fire('pointerup', x + dx, y + dy);
  }, { selector, dx, dy });
}

test('phone: swiping a project left shows Remove, which asks first; an up-and-down move never swipes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'a touch gesture; the computer uses the ⋯ menu and right-click');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-add-input')).toBeAttached({ timeout: 30_000 });
  await addDrawn(page, 2);
  await page.locator('[data-place="add"]').first().click();
  const card = page.getByTestId('v3-project').first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const remove = card.getByTestId('v3-project-swipe-remove');
  await expect(remove).toHaveAttribute('aria-hidden', 'true');

  // Mostly downwards: the page's scroll, not a swipe.
  await drag(page, '[data-testid="v3-project"] .v3-project-open', -20, 90);
  await expect(card).not.toHaveAttribute('data-swiped', 'true');

  // Clearly left: the card slides and Remove is offered, reachable and named.
  await drag(page, '[data-testid="v3-project"] .v3-project-open', -150, 4);
  await expect(card).toHaveAttribute('data-swiped', 'true');
  await expect(remove).not.toHaveAttribute('aria-hidden', 'true');
  await expect(remove).toHaveText(/Remove from list/);
  await remove.click();
  // The ⋯ menu's own question: nothing goes until it is answered.
  await expect(card.getByRole('group', { name: 'Remove from list' })).toBeVisible();
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toBeVisible();
  await expect(card).not.toHaveAttribute('data-swiped', 'true');
  expect(errors).toEqual([]);
});

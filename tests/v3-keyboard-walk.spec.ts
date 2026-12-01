import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Keyboard only, Choose → Edit → Share (owner's Neurodivergent review: "visible focus ring", "dialogs take focus"; WCAG
// 2.4.3 focus order, 2.4.7 focus visible, 2.4.11 focus not obscured). Every Tab stop must be on screen, not hidden under
// something else, and show a focus ring (an outline or a ring shadow). Drawn photos; only the file picker is not keyboard.

type Stop = { name: string; visible: boolean; ring: boolean; covered: boolean; by?: string };

async function focused(page: Page): Promise<Stop> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { name: '(page)', visible: false, ring: false, covered: false };
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2) || (s.boxShadow !== 'none' && s.boxShadow !== '');
    const visible = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && s.visibility !== 'hidden';
    // Not obscured: the middle of the element (or of its visible part) is the element or inside it.
    const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(r.top + Math.min(r.height / 2, 20), 1), innerHeight - 1);
    const top = document.elementFromPoint(x, y);
    const covered = visible && !!top && !el.contains(top) && !top.contains(el);
    const name = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
    const by = covered && top ? `${top.tagName.toLowerCase()}.${String((top as HTMLElement).className).slice(0, 60)}` : undefined;
    return { by, name: `${el.tagName.toLowerCase()}${el.getAttribute('role') ? `[${el.getAttribute('role')}]` : ''} "${name}"`, visible, ring, covered };
  });
}

/** Press Tab until `want` matches the focused stop; every stop on the way is checked. */
async function tabTo(page: Page, want: RegExp, problems: string[], where: string, max = 60) {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    let stop = await focused(page);
    // A message can arrive in the same instant as the Tab; the app scrolls the control clear on the next frame. Judge
    // "hidden" as a person would see it, a moment later.
    if (stop.covered) { await page.waitForTimeout(250); stop = await focused(page); }
    if (stop.name === '(page)') continue; // Tab went past the end of the page (to the browser) and comes round again
    if (!stop.visible) problems.push(`${where}: focus on something off screen or hidden: ${stop.name}`);
    else if (!stop.ring) problems.push(`${where}: no visible focus ring on ${stop.name}`);
    else if (stop.covered) problems.push(`${where}: focus hidden under something else: ${stop.name} (under ${stop.by})`);
    if (want.test(stop.name)) return stop;
  }
  throw new Error(`${where}: ${want} not reached in ${max} Tab presses`);
}

test('Keyboard only: Choose → Edit → Share, every Tab stop is on screen with a visible focus ring', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'keyboard walk on the computer layout');
  test.setTimeout(180_000);
  const problems: string[] = [];
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  await expect(page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first()).toBeVisible({ timeout: 90_000 });

  // Choose: from the top of the page, the skip link comes first and takes you to the photos.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Tab');
  expect((await focused(page)).name).toMatch(/Skip to/);
  await tabTo(page, /\[listbox\]/, problems, 'Choose');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-testid="v3-tile"][aria-selected="true"]')).toHaveCount(1);
  // Enter opens the selected photo in Edit.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });

  // Edit: Tab reaches the panel's tabs; arrows choose Adjust; Tab reaches its first slider, and arrows move it.
  await tabTo(page, /\[tab\] "Auto/, problems, 'Edit');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /^Adjust/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: /^Adjust/ })).toBeFocused();
  await tabTo(page, /^input/, problems, 'Edit › Adjust');
  const slider = page.locator('input[type="range"]:focus');
  const before = await slider.inputValue();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => slider.inputValue()).not.toBe(before);

  // To Share: the "Share this photo" button is reached by Tab, and Enter opens Share.
  await tabTo(page, /Export this photo/, problems, 'Edit → Share');
  await page.keyboard.press('Enter');
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', 'share');
  await tabTo(page, /^button.*\b(Save|Export)\b/, problems, 'Share', 80);

  testInfo.annotations.push({ type: 'keyboard walk', description: problems.length ? problems.join(' · ') : 'every stop visible, ringed and uncovered' });
  expect(problems).toEqual([]);
});

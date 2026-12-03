import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// The top bar in three parts (owner, 2 Dec 2026: "place navigation centre … give it some symmetry … don't allow overlap
// or falling off the page"): the place and project on the left, the place's navigation in the middle of the bar, its
// actions on the right. Measured in Edit, where the bar is fullest, at four widths of the computer layout.

test.skip(({ isMobile }) => isMobile, 'the three-part bar is the computer and tablet layout');

async function openEditAt(page: Page, width: number, height = 800) {
  await page.setViewportSize({ width, height });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2);
  await page.getByRole('button', { name: /^Edit 2 picks\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  // On narrow touch layouts the regression below measures the navigation separately.
  if (height === 800) await expect(page.getByTestId('v3-edit-position')).toBeVisible();
  // Measure after real photo save feedback appears; it must not steal space from desktop header actions.
  if (width >= 1100) {
    const notice = page.getByTestId('v3-jobs-bar').getByTestId('v3-photo-save-state');
    await expect(notice).toHaveAttribute('data-state', 'saved');
    await expect(notice).toBeVisible();
  }
}

const parts = (page: Page) => page.evaluate(() => {
  const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
  const bar = box('.v3-topbar'), title = box('.v3-topbar-title'), slot = box('.v3-topbar-slot'), end = box('.v3-topbar-end');
  const offPage = [...document.querySelectorAll<HTMLElement>('.v3-topbar button')].filter((button) => {
    const r = button.getBoundingClientRect();
    return r.width > 0 && (r.left < bar.left - 1 || r.right > bar.right + 1);
  }).length;
  return {
    centreOffset: (slot.left + slot.right) / 2 - (bar.left + bar.right) / 2,
    titleToSlot: slot.left - title.right,
    slotToEnd: end.left - slot.right,
    endPastBar: end.right - bar.right,
    offPage,
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    underline: getComputedStyle(document.querySelector('.v3-topbar .v3-project-name') ?? document.body).textDecorationLine,
  };
});

for (const width of [1440, 1280, 1100]) {
  test(`top bar at ${width}: the navigation sits in the middle, with room either side, nothing overlapping or off the page`, async ({ page }) => {
    await openEditAt(page, width);
    const m = await parts(page);
    expect(Math.abs(m.centreOffset), 'the navigation is in the middle of the bar').toBeLessThanOrEqual(2);
    expect(m.titleToSlot, 'room between the project and the navigation').toBeGreaterThanOrEqual(16);
    expect(m.slotToEnd, 'room between the navigation and the actions').toBeGreaterThanOrEqual(16);
    expect(m.endPastBar, 'the actions stay inside the bar').toBeLessThanOrEqual(0);
    expect(m.offPage, 'no button leaves the bar').toBe(0);
    expect(m.sideways, 'no sideways scroll').toBe(0);
    expect(m.underline, 'the project name has no underline at rest').toBe('none');
  });
}

test('top bar at 900 wide: the parts give way in turn, never overlap, and the main button stays whole', async ({ page }) => {
  await openEditAt(page, 900);
  const m = await parts(page);
  expect(m.titleToSlot, 'the project never runs under the navigation').toBeGreaterThanOrEqual(0);
  expect(m.slotToEnd, 'the navigation never runs under the actions').toBeGreaterThanOrEqual(0);
  expect(m.endPastBar).toBeLessThanOrEqual(0);
  expect(m.offPage).toBe(0);
  expect(m.sideways).toBe(0);
  const main = (await page.getByTestId('v3-primary-slot').locator('button').first().boundingBox())!;
  expect(main.x + main.width, 'the main button is whole').toBeLessThanOrEqual(900);
});

test('top bar at 1280: the ⋯ menu drops whole from the middle part, and its items can be pressed', async ({ page }) => {
  // The middle part once clipped sideways (to stop overlap), which cut the wider menu off: its items sat under the photo.
  await openEditAt(page, 1280);
  await page.getByTestId('v3-edit-menu').click();
  const whole = await page.getByTestId('v3-edit-menu-list').evaluate((menu) => {
    const r = menu.getBoundingClientRect();
    const inside = (x: number, y: number) => menu.contains(document.elementFromPoint(x, y));
    return {
      onPage: r.left >= 0 && r.right <= document.documentElement.clientWidth,
      corners: inside(r.left + 4, r.top + 4) && inside(r.right - 4, r.top + 4) && inside(r.left + 4, r.bottom - 4) && inside(r.right - 4, r.bottom - 4),
    };
  });
  expect(whole).toEqual({ onPage: true, corners: true });
});

test.describe('tablet project name', () => {
  test.use({ hasTouch: true });

  for (const [width, height, place] of [[820, 1180, 'edit'], [1024, 768, 'edit'], [820, 1180, 'export']] as const) {
    test(`at ${width} × ${height} in ${place}, the name and rename form can be pressed`, async ({ page }) => {
      await openEditAt(page, width, height);
      if (place === 'export') {
        await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).tap();
      }
      await expect(page.locator('.v3-shell')).toHaveAttribute('data-layout', 'tablet');
      await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', place === 'export' ? 'share' : 'edit');
      const rename = page.getByTestId('v3-header-project');
      await expect(rename).toBeVisible();
      const bounds = (await rename.boundingBox())!;
      expect(bounds.width, 'enough width to see and press the name').toBeGreaterThanOrEqual(48);
      expect(bounds.height, 'tablet touch target').toBeGreaterThanOrEqual(48);
      await rename.tap();

      const form = page.getByTestId('v3-header-project-edit');
      const field = form.getByRole('textbox');
      const save = form.getByRole('button', { name: 'Save', exact: true });
      const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
      for (const control of [field, save, cancel]) {
        const hit = await control.evaluate((element) => {
          const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
          return { width, height, covered: [left + 8, right - 8].flatMap((x) => [top + 8, bottom - 8].map((y) => document.elementFromPoint(x, y)))
            .filter((target) => !element.contains(target)).map((target) => target?.outerHTML.slice(0, 80)) };
        });
        expect(hit.width, JSON.stringify(hit)).toBeGreaterThanOrEqual(48);
        expect(hit.height, JSON.stringify(hit)).toBeGreaterThanOrEqual(48);
        expect(hit.covered, JSON.stringify(hit)).toEqual([]);
      }
      const original = await field.inputValue();
      await field.fill('Name to cancel');
      await cancel.tap();
      await expect(rename).toHaveText(original);
      await expect(rename).toBeFocused();
      await rename.press('Enter');
      await field.fill('Robins by the river at first light');
      await save.tap();
      await expect(rename).toHaveAccessibleName(/Robins by the river at first light/);
      await expect(rename).toBeFocused();
      const m = await parts(page);
      expect(m.titleToSlot).toBeGreaterThanOrEqual(0);
      expect(m.endPastBar).toBeLessThanOrEqual(0);
      if (place === 'edit') {
        await expect(page.getByTestId('v3-edit-position')).toBeVisible();
        await page.getByTestId('v3-edit-next').tap();
        await expect(page.getByTestId('v3-edit-position')).toContainText('2 of 2');
      }
      expect(m.offPage).toBe(0);
      expect(m.sideways).toBe(0);
    });
  }
});

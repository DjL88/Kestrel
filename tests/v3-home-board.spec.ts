import { expect, test } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// The home screen as on the owner's board "Add (home)" (1 Dec 2026): the open shoot as one card with its best photo, more
// photos and Carry on in Edit beside Choose; "Your subjects" lists only names a person typed, and See all opens Choose
// grouped by subject. Drawn photos only (tests/v3-edit-helpers.ts).

const places = (page: import('@playwright/test').Page) => page.getByRole('navigation', { name: 'Places' });
const goAdd = (page: import('@playwright/test').Page) => places(page).getByRole('button', { name: /^Add/ }).click();

test('Carry on card: a cover and more photos; Carry on in Edit once there are picks, Choose beside it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 4);
  await expect(page.getByText('All 4 measured', { exact: true }).first()).toBeAttached({ timeout: 60_000 });

  await goAdd(page);
  const card = page.getByTestId('v3-carry-on');
  await expect(card).toBeVisible();
  await expect(card.locator('.v3-carry-on-cover img')).toHaveCount(1);
  await expect(card.locator('.v3-carry-on-thumbs img')).toHaveCount(3);
  // The photos are decoration beside the words: hidden from screen readers, never reached by Tab.
  await expect(card.locator('.v3-carry-on-cover')).toHaveAttribute('aria-hidden', 'true');
  await expect(card.locator('.v3-carry-on-cover')).toHaveAttribute('tabindex', '-1');
  // No picks yet: no Carry on in Edit; Carry on goes to Choose.
  await expect(page.getByTestId('v3-carry-on-edit')).toHaveCount(0);

  // Pick them (Choose's Edit 4 picks), come back: Carry on in Edit leads, Choose beside it.
  await places(page).getByRole('button', { name: /^Choose/ }).click();
  await page.getByRole('button', { name: /^Edit 4 picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await goAdd(page);
  const toEdit = page.getByTestId('v3-carry-on-edit');
  await expect(toEdit).toHaveText(/Carry on in Edit/);
  await expect(card.getByRole('button', { name: 'Choose', exact: true })).toBeVisible();
  await toEdit.click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  expect(errors).toEqual([]);
});

test('Your subjects: only a name a person typed is listed; See all opens Choose grouped by subject', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the subject field is typed in This photo on a computer; the phone list is the same component');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2);
  await expect(page.getByText('All 2 measured', { exact: true }).first()).toBeAttached({ timeout: 60_000 });

  // Nothing typed yet: no empty headings on the home screen.
  await goAdd(page);
  await expect(page.getByTestId('v3-home-subjects')).toHaveCount(0);

  await places(page).getByRole('button', { name: /^Choose/ }).click();
  await page.getByTestId('v3-tile').first().click();
  const input = page.getByTestId('v3-subject').first().getByTestId('v3-subject-input');
  await input.fill('Barn owl');
  await input.press('Enter');
  await expect(page.getByTestId('v3-subject').first()).toHaveAttribute('data-source', 'person');

  await goAdd(page);
  const subjects = page.getByTestId('v3-home-subjects');
  await expect(subjects).toContainText('Your subjects');
  await expect(subjects.locator('.v3-home-row')).toHaveCount(1);
  await expect(subjects.locator('.v3-home-row')).toContainText('Barn owl');
  await expect(subjects.locator('.v3-home-row')).toContainText('1 photo');
  await expect(subjects).toContainText('Only names you typed or confirmed.');
  await subjects.getByRole('button', { name: 'See all subjects in Choose' }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('choose');
  await expect(page.locator('[data-group-by="subjects"][aria-pressed="true"]').first()).toBeVisible();
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Edit › More › Styles with areas and the Styles Library (owner, 1 Dec 2026). Drawn photos only (v3-edit-helpers.ts).
// The Library's address in the test build is VITE_KESTREL_STYLE_LIBRARY_URL (playwright.config.ts): this spec answers it
// itself, so nothing leaves the machine. Sharing needs a sign-in, which the test build has not got, so Share stops there
// and says so (nothing is sent).

const LIBRARY = '**/test-style-library/v1/styles/library';
const listed = {
  available: true, day: '2026-12-01',
  styles: [{ id: 'a'.repeat(24), day: '2026-12-01', name: 'Soft blue', genres: ['landscape'], delta: { warmth: -0.2, contrast: 0.1 }, areas: [{ area: 'sky', edit: { exposure: -0.2 } }] }],
};

async function openStyles(page: Page) {
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Tools/ }).click();
  await page.getByTestId('v3-more-styles').click();
  await expect(page.getByTestId('v3-tool-styles')).toBeVisible();
}

/** The style's button, opening "Other styles" first when it is in there. */
async function styleButton(page: Page, id: string) {
  const button = page.locator(`[data-testid="v3-tool-styles"] button[data-style-id="${id}"]`).first();
  if (!(await button.isVisible())) {
    const more = page.getByTestId('v3-tool-styles').locator('.v3-style-more > summary');
    if (await more.count()) await more.click();
  }
  await expect(button).toBeVisible();
  return button;
}

async function undo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+z');
}

test('Dramatic sky says what it adjusts in words, goes on as one Undo step, and says the sky is approximate', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openStyles(page);
  await expect(page.getByTestId('v3-tool-styles')).toContainText('Some also adjust the subject, background or sky');

  const sky = await styleButton(page, 'built-in:areas:dramatic-sky');
  await expect(sky).toContainText('Dramatic sky');
  await expect(sky).toContainText('Adjusts: sky (approximate)');
  await sky.click();
  await expect(sky).toHaveAttribute('data-applied', 'true');
  await expect(page.getByTestId('v3-style-strength')).toContainText('Sky means the top of the frame, bright parts only');
  await expect(page.getByTestId('v3-style-area-skipped')).toHaveCount(0); // the sky needs no subject

  await undo(page);
  await expect(page.getByTestId('v3-style-applied')).toHaveCount(0);

  // Subject pop: placed on a subject the photo has, or each step skipped with its reason in words (never guessed).
  const pop = await styleButton(page, 'built-in:areas:subject-pop');
  await expect(pop).toContainText('Adjusts: subject, background');
  await pop.click();
  await expect(page.getByTestId('v3-style-strength')).toBeVisible();
  const skipped = page.getByTestId('v3-style-area-skipped');
  for (const note of await skipped.allTextContents()) expect(note).toMatch(/^The (subject|background) step was skipped: .+\.$/);
  expect(errors).toEqual([]);
});

test('Library: nothing is fetched until asked; reviewed styles apply; offline it shows the kept list and says so', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let reads = 0;
  const posts: string[] = [];
  await page.route(LIBRARY, async (route) => {
    if (route.request().method() === 'POST') { posts.push(route.request().url()); await route.fulfill({ status: 500, body: '{}' }); return; }
    reads += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(listed) });
  });
  await openStyles(page);
  const library = page.getByTestId('v3-style-library');
  await expect(library).toContainText('Styles other people shared, checked before they are listed.');
  expect(reads).toBe(0);

  await library.getByTestId('v3-library-check').click();
  await expect(library.getByTestId('v3-library-status')).toHaveText('1 shared styles.');
  const soft = library.locator(`button[data-style-id="library:${'a'.repeat(24)}"]`);
  await expect(soft).toContainText('Soft blue');
  await expect(soft).toContainText('Library · Landscape');
  await soft.click();
  await expect(soft).toHaveAttribute('data-applied', 'true');
  await expect(page.getByTestId('v3-style-strength')).toContainText('Soft blue');

  await page.context().setOffline(true);
  await library.getByTestId('v3-library-check').click();
  await expect(library.getByTestId('v3-library-status')).toHaveText(
    "Can't reach the Library just now. Showing the styles kept on this device from 2026-12-01.",
  );
  await expect(soft).toBeVisible();
  await page.context().setOffline(false);

  // Sharing asks first, says exactly what is sent, and sends nothing without a sign-in.
  await page.getByTestId('v3-style-name').fill('Quiet evening');
  await page.getByTestId('v3-style-save').click();
  await expect(page.getByTestId('v3-style-note')).toHaveText('Saved "Quiet evening".');
  await library.getByTestId('v3-library-share').click();
  const ask = library.getByTestId('v3-library-share-ask');
  await expect(ask).toContainText('Share "Quiet evening" to the Library?');
  await expect(ask).toContainText('Never your photos, your name, camera or places.');
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId('v3-tool-styles')).toBeVisible(); // Esc closed only the question
  await library.getByTestId('v3-library-share').click();
  await library.getByTestId('v3-library-share-agree').click();
  await expect(library.getByTestId('v3-library-note')).toHaveText('Sign in first (Settings › Account). Nothing was sent.');
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});

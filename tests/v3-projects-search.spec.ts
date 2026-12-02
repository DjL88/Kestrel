import { expect, test } from '@playwright/test';

// Projects home › Search projects (owner's board "Add (home)", 1 Dec 2026): shown once there are more than three
// shoots; case and accents ignored; a search with nothing found says so in words. Shoot names are made up here.

const shoot = (id: string, title: string, at: number) => ({ id, title, createdAt: at, lastUpdatedAt: at, photoCount: 12, picks: 3, edited: 2, cover: null });

async function seed(page: import('@playwright/test').Page, titles: string[]) {
  const projects = titles.map((title, i) => shoot(`p${i}`, title, Date.UTC(2026, 10, 20 + i)));
  await page.addInitScript((state) => { localStorage.setItem('inflight-v3-projects', JSON.stringify(state)); }, { projects, activeId: null });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
}

test('Search projects: only with more than three; accents and case ignored; nothing found is said in words', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await seed(page, ['Café shoot, Lyon', 'Garden birds', 'Estuary waders', 'Bempton puffins']);
  const search = page.getByTestId('v3-projects-search');
  await expect(search).toBeVisible();
  await expect(search).toHaveAttribute('aria-label', 'Search projects');
  const cards = page.getByTestId('v3-projects').locator('.v3-project-list > li');
  await expect(cards).toHaveCount(4);

  await search.fill('CAFE');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Café shoot, Lyon');

  await search.fill('owls');
  await expect(cards).toHaveCount(0);
  await expect(page.getByTestId('v3-projects-search-none')).toHaveText('No project name has “owls” in it.');

  await search.fill('');
  await expect(cards).toHaveCount(4);
  expect(errors).toEqual([]);
});

test('Search projects: not shown for three shoots or fewer', async ({ page }) => {
  await seed(page, ['Garden birds', 'Estuary waders', 'Bempton puffins']);
  await expect(page.getByTestId('v3-projects').locator('.v3-project-list > li')).toHaveCount(3);
  await expect(page.getByTestId('v3-projects-search')).toHaveCount(0);
});

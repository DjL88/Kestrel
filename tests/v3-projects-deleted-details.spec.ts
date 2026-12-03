import { expect, test } from '@playwright/test';

test('same-name deleted projects are distinguishable and Restore returns only the chosen one', async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.getItem('inflight-v3-projects')) return;
    const now = Date.now();
    const project = (id: string, photoCount: number, age: number) => ({
      id, title: 'Shoot 2 Dec', createdAt: now - age, lastUpdatedAt: now - age, photoCount, picks: 0, edited: 0, cover: null,
    });
    const early = { ...project('early', 1, 3_600_000), deletedAt: now - 10_000 };
    const later = { ...project('later', 24, 1_800_000), deletedAt: now - 10_000 };
    localStorage.setItem('inflight-v3-projects', JSON.stringify({ activeId: null, projects: [project('live', 5, 1000)], deleted: [early, later] }));
  });
  await page.goto('/v3.html');
  const deleted = page.getByTestId('v3-projects-deleted');
  await expect(deleted.locator('summary')).toHaveText('Recently deleted (2)');
  await deleted.locator('summary').click();
  const rows = deleted.getByTestId('v3-project-deleted');
  await expect(rows.locator('.v3-project-name')).toHaveText(['Shoot 2 Dec', 'Shoot 2 Dec']);
  const first = rows.nth(0), second = rows.nth(1);
  await expect(first).toContainText('1 photo');
  await expect(second).toContainText('24 photos');
  await expect(first).toContainText('Created:');
  await expect(second).toContainText('Created:');
  expect(await first.locator('time').getAttribute('datetime')).not.toEqual(await second.locator('time').getAttribute('datetime'));
  await expect(first.getByRole('button', { name: 'Restore' })).toHaveAccessibleDescription(/Shoot 2 Dec.*1 photo.*Created:/);
  await expect(second.getByRole('button', { name: 'Delete now' })).toHaveAccessibleDescription(/Shoot 2 Dec.*24 photos.*Created:/);
  await second.getByRole('button', { name: 'Restore' }).click();
  await expect(deleted.locator('summary')).toHaveText('Recently deleted (1)');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('1 photo');
  await expect(page.getByTestId('v3-project').filter({ hasText: '24 photos' })).toHaveCount(1);
  await expect(page.getByTestId('v3-project').filter({ hasText: '5 photos' })).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('inflight-v3-projects') ?? '{}');
    return { active: state.projects?.map(({ id }: { id: string }) => id).sort(), deleted: state.deleted?.map(({ id }: { id: string }) => id) };
  })).toEqual({ active: ['later', 'live'], deleted: ['early'] });
});

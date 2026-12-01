import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// V3 Add and Projects, V2's parts brought back in V3's simple style: XMP sidecars read when they come in with the photos
// and saved for other apps from the open shoot, Recently deleted (30 days, Restore, Delete now) and Sort on Projects
// home. Synthetic pictures are drawn in the page and sidecars written here; nothing comes from a camera or a person.

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  return errors;
}

const places = (page: Page) => page.getByRole('navigation', { name: 'Places' });
const placeButton = (page: Page, name: string) => places(page).getByRole('button', { name: new RegExp(`^${name}`) });
const currentPlace = (page: Page) => page.locator('.v3-shell').getAttribute('data-place');

const sidecar = (rating: number, pick: number) => Buffer.from(
  '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">'
  + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about=""'
  + ' xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:xmpDM="http://ns.adobe.com/xmp/1.0/DynamicMedia/"'
  + ` xmp:Rating="${rating}" xmpDM:pick="${pick}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`,
);

async function drawn(page: Page, count: number): Promise<string[]> {
  return page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = 400;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#2b4a6f', '#1f3b2a', '#5a3a2a'][i % 3]; g.fillRect(0, 0, 600, 400);
    g.fillStyle = '#c86a2a'; g.beginPath(); g.arc(200 + i * 70, 200, 60, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
}

test('XMP sidecars added with the photos bring in stars and picks, never a reject; Save XMP writes them back', async ({ page }, testInfo) => {
  const errors = await open(page);
  const pictures = await drawn(page, 3);
  await page.getByTestId('v3-add-input').setInputFiles([
    ...pictures.map((data, i) => ({ name: `heron-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })),
    { name: 'heron-1.xmp', mimeType: 'application/rdf+xml', buffer: sidecar(4, 1) },
    { name: 'heron-2.xmp', mimeType: 'application/rdf+xml', buffer: sidecar(0, -1) },
    { name: 'orphan.xmp', mimeType: 'application/rdf+xml', buffer: sidecar(5, 1) },
  ]);
  await expect.poll(() => currentPlace(page)).toBe('choose');
  // The sidecars are not photos: three tiles, nothing "could not be opened".
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 60_000 });
  await expect(page.getByText('All 3 measured', { exact: true }).first()).toBeAttached({ timeout: 60_000 });
  // One message says what the sidecars did (one message shows at a time, so it is read in Jobs › Recent messages).
  // No Jobs tab: the Jobs line opens the list on a phone, the Jobs list button in the Jobs bar on a computer.
  const jobs = page.getByTestId(testInfo.project.name === 'phone' ? 'v3-jobs-line' : 'v3-jobs-toggle');
  await jobs.click();
  const recent = page.locator('.v3-recent-list');
  await expect(recent).toContainText(
    'XMP files read: 2. Stars and picks came in where you had not chosen yet. Rejected in another app: 1. Left for you to decide. '
    + 'XMP files not used: 1. No single photo has that name.', { timeout: 30_000 });
  await expect(recent).not.toContainText('could not be opened');
  await page.keyboard.press('Escape');
  // Recent messages sit in the folded Done list, so the list's presence says whether Jobs is open.
  if (await recent.count()) await jobs.click();
  await expect(recent).toHaveCount(0);

  // Save XMP on the open shoot: only heron-1 has stars or a decision (heron-2's reject was not applied).
  await placeButton(page, 'Add').click();
  const save = page.getByTestId('v3-save-xmp');
  await expect(save).toHaveAttribute('title', /Your originals are not changed/);
  const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
  expect(download.suggestedFilename()).toBe('heron-1.xmp');
  const text = await readFile((await download.path())!, 'utf8');
  expect(text).toContain('xmp:Rating="4"');
  expect(text).toContain('xmpDM:pick="1"');
  await jobs.click();
  await expect(recent).toContainText('XMP saved: 1, as heron-1.xmp. Put them beside your photos.');
  expect(errors).toEqual([]);
});

test('Projects home: Sort is kept; Remove goes to Recently deleted, Restore brings it back, Delete now asks first', async ({ page }, testInfo) => {
  const errors = await open(page);
  const day = 24 * 3600_000;
  await page.evaluate((d) => {
    const now = Date.now();
    const shoot = (id: string, title: string, created: number, edited: number) =>
      ({ id, title, createdAt: now - created, lastUpdatedAt: now - edited, photoCount: 12, picks: 3, edited: 1, cover: null });
    localStorage.setItem('inflight-v3-projects', JSON.stringify({
      projects: [shoot('a', 'Shoot 10', 3 * d, 3_600_000), shoot('b', 'Avocets', d, 2 * 3_600_000), shoot('c', 'shoot 9', 2 * d, 3 * 3_600_000)],
      activeId: null,
      // Deleted 31 days ago: gone for good when the app starts.
      deleted: [{ ...shoot('old', 'Old gulls', 40 * d, 40 * d), deletedAt: now - 31 * d }],
    }));
  }, day);
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const names = page.getByTestId('v3-project').locator('.v3-project-name');
  await expect(names).toHaveText(['Shoot 10', 'Avocets', 'shoot 9']);
  await expect(page.getByTestId('v3-projects-deleted')).toHaveCount(0);

  // Sort by name (numbers as numbers), kept after a reload; Newest by when the shoot began.
  const sort = page.getByTestId('v3-projects-sort');
  await expect(page.getByLabel('Sort', { exact: true })).toBeVisible();
  await sort.selectOption('name');
  await expect(names).toHaveText(['Avocets', 'shoot 9', 'Shoot 10']);
  await page.reload();
  await expect(names).toHaveText(['Avocets', 'shoot 9', 'Shoot 10']);
  await sort.selectOption('created');
  await expect(names).toHaveText(['Avocets', 'shoot 9', 'Shoot 10']);
  await sort.selectOption('edited');
  await expect(names).toHaveText(['Shoot 10', 'Avocets', 'shoot 9']);

  // Remove: asked in words, then in Recently deleted with the days left.
  const avocets = page.getByTestId('v3-project').filter({ hasText: 'Avocets' });
  await avocets.getByTestId('v3-project-menu').click();
  await page.getByRole('menuitem', { name: 'Remove from list' }).click();
  await expect(avocets).toContainText('It stays in Recently deleted for 30 days.');
  await avocets.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(names).toHaveText(['Shoot 10', 'shoot 9']);
  await expect(page.getByTestId('v3-message').filter({ hasText: 'Avocets moved to Recently deleted.' })).toHaveCount(1);
  const deleted = page.getByTestId('v3-projects-deleted');
  await expect(deleted.locator('summary')).toHaveText('Recently deleted (1)');
  await deleted.locator('summary').click();
  await expect(deleted.getByTestId('v3-project-deleted')).toContainText('Days left: 30');
  if (testInfo.project.name === 'phone') {
    for (const target of [deleted.locator('summary'), deleted.getByTestId('v3-project-restore')]) {
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    expect((await sort.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways).toBe(0);
  }

  // Restore: back on the list with its counts.
  await deleted.getByTestId('v3-project-restore').click();
  await expect(names).toHaveText(['Shoot 10', 'Avocets', 'shoot 9']);
  await expect(avocets).toContainText('12 photos');
  await expect(deleted).toHaveCount(0);

  // Delete now: asked first (cannot be undone), by keyboard too; Cancel keeps it.
  await avocets.getByTestId('v3-project-menu').click();
  await page.getByRole('menuitem', { name: 'Remove from list' }).click();
  await avocets.getByRole('button', { name: 'Remove', exact: true }).click();
  await deleted.locator('summary').click();
  await deleted.getByRole('button', { name: 'Delete now' }).click();
  await expect(deleted).toContainText('This cannot be undone. Your photos and originals are not touched.');
  await page.keyboard.press('Enter'); // focus starts on Cancel
  await expect(deleted.getByTestId('v3-project-deleted')).toHaveCount(1);
  await deleted.getByRole('button', { name: 'Delete now' }).click();
  await deleted.getByRole('button', { name: 'Delete for good' }).click();
  await expect(deleted).toHaveCount(0);
  await page.reload();
  await expect(names).toHaveText(['Shoot 10', 'shoot 9']);
  await expect(page.getByTestId('v3-projects-deleted')).toHaveCount(0);
  expect(errors).toEqual([]);
});

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';
import { addEditPhotos } from './v3-edit-helpers';

// Accessibility scan of every V3 place with axe-core (WCAG 2.2 A and AA rules), on the computer and the phone: Add,
// Choose (and a burst opened, where the build has it), Edit with every tab, Share, the Jobs list, Settings and Keys.
// Fails on serious or critical findings; every finding is printed with where it was seen. Drawn photos (no one's photo).

type Seen = { where: string; id: string; impact: string; help: string; nodes: string[] };

async function scan(page: Page, where: string, seen: Seen[]) {
  await page.waitForTimeout(250); // let a just-opened sheet or tab settle
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  for (const v of result.violations) {
    seen.push({ where, id: v.id, impact: v.impact ?? 'unknown', help: v.help, nodes: v.nodes.slice(0, 4).map((n) => n.target.join(' ') + (process.env.AXE_DETAIL ? ` {{${n.html.slice(0, 260)} :: ${(n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 200)}}}` : '')) });
  }
}

async function place(page: Page, name: 'Add' | 'Choose' | 'Edit' | 'Share') {
  const nav = page.locator('.v3-rail, [data-testid="v3-tabbar"]').first();
  await nav.locator(`[data-place="${name.toLowerCase()}"]`).first().click();
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-place', name.toLowerCase());
}

async function openSettingsOrKeys(page: Page, which: 'Settings' | 'Keyboard shortcuts') {
  if (await page.getByTestId('v3-more-menu').count()) {
    await page.getByTestId('v3-more-menu').click();
    await page.getByRole('menuitem', { name: which }).click();
  } else {
    await page.locator('.v3-rail').getByRole('button', { name: which }).first().click();
  }
}

test('axe: no serious or critical accessibility findings in any V3 place', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const seen: Seen[] = [];
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await scan(page, 'Add (empty)', seen);

  await addEditPhotos(page, 4);
  await expect(page.getByRole('button', { name: /^Edit 4 picks?\b/ }).first()).toBeVisible({ timeout: 90_000 });
  await scan(page, 'Choose', seen);
  const tile = page.getByTestId('v3-tile').first();
  await tile.click();
  if (testInfo.project.name === 'phone') {
    await expect(page.getByTestId('v3-large')).toBeVisible();
    await scan(page, 'Choose · large view', seen);
    await page.keyboard.press('Escape');
  } else {
    await scan(page, 'Choose · photo selected', seen);
  }
  const show = page.getByTestId('v3-bx-toggle');
  if (await show.count()) {
    await show.click();
    await scan(page, 'Choose · burst open in place', seen);
    await show.click();
  }

  await page.getByRole('button', { name: /^Edit 4 picks?\b/ }).first().click();
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  for (const tab of ['Auto', 'Adjust', 'Masks', 'Frame', 'Tools']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).first().click();
    await scan(page, `Edit · ${tab}`, seen);
  }

  await place(page, 'Share');
  await scan(page, 'Share', seen);
  // Jobs is the bar along the bottom (owner, 30 Nov): its toggle on a computer, its one line on a phone.
  const jobs = page.getByTestId('v3-jobs-toggle').or(page.getByTestId('v3-jobs-line')).or(page.getByTestId('v3-jobs-button')).filter({ visible: true }).first();
  await jobs.click({ timeout: 10_000 });
  await expect(page.getByTestId('v3-jobs-list').first()).toBeVisible();
  await scan(page, 'Jobs list', seen);
  await page.keyboard.press('Escape');

  await place(page, 'Add');
  await scan(page, 'Add (with a shoot)', seen);
  await openSettingsOrKeys(page, 'Settings');
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await scan(page, 'Settings', seen);
  // Every tab of Settings this device shows (Shortcuts appears with a keyboard: the Escape above was one).
  for (const tab of ['appearance', 'shortcuts', 'peripherals', 'own'] as const) {
    if (!(await page.getByTestId(`v3-settings-tab-${tab}`).count()) && !(await page.getByTestId('v3-sheet-back').count())) continue;
    await openV3SettingsTab(page, tab);
    await expect(page.getByTestId(`v3-settings-panel-${tab}`)).toBeVisible();
    await scan(page, `Settings › ${tab}`, seen);
  }
  await page.keyboard.press('Escape');

  // One line per rule and place, so the report reads as a list of things to fix.
  const lines = seen.map((s) => `[${s.impact}] ${s.id} @ ${s.where}: ${s.help} — ${s.nodes.join(' | ')}`);
  console.log(`axe (${testInfo.project.name}): ${seen.length} findings\n${lines.join('\n')}`);
  testInfo.annotations.push({ type: 'axe findings', description: String(seen.length) });
  const blocking = seen.filter((s) => s.impact === 'serious' || s.impact === 'critical');
  expect(blocking.map((s) => `${s.id} @ ${s.where}: ${s.nodes.join(' | ')}`), 'serious or critical axe findings').toEqual([]);
});

// The light theme (Settings › Theme): the owner's audits measured its text below 4.5:1 in V2. Same rules, the main
// places, with the theme chosen in Settings before the page opens.
test('axe: the light theme has no serious or critical findings (contrast included)', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    try { localStorage.setItem('inflight.v3.settings', JSON.stringify({ theme: 'light' })); } catch { /* fails soft */ }
  });
  const seen: Seen[] = [];
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.v3-shell')).toHaveAttribute('data-v2-theme', 'light');
  await scan(page, 'light · Add', seen);
  await addEditPhotos(page, 3);
  await expect(page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first()).toBeVisible({ timeout: 90_000 });
  await page.getByTestId('v3-tile').first().click();
  if (testInfo.project.name === 'phone') await page.keyboard.press('Escape');
  await scan(page, 'light · Choose', seen);
  await page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first().click();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  for (const tab of ['Auto', 'Adjust']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).first().click();
    await scan(page, `light · Edit · ${tab}`, seen);
  }
  await place(page, 'Share');
  await scan(page, 'light · Share', seen);
  const lines = seen.map((s) => `[${s.impact}] ${s.id} @ ${s.where}: ${s.help} — ${s.nodes.join(' | ')}`);
  console.log(`axe light (${testInfo.project.name}): ${seen.length} findings\n${lines.join('\n')}`);
  const blocking = seen.filter((s) => s.impact === 'serious' || s.impact === 'critical');
  expect(blocking.map((s) => `${s.id} @ ${s.where}: ${s.nodes.join(' | ')}`), 'serious or critical axe findings (light theme)').toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';
import { openV3Settings } from './v3-menu-helpers';

/**
 * V3 on Windows laptops at their display scaling (ROADMAP P0.1): a 1920 × 1080 screen at 100%, 125%, 150% and 156%
 * (the CSS sizes Windows gives the app window) and a 1366 × 768 laptop. On every place: nothing makes the page scroll
 * sideways, no control is out of the window, and messages never sit on the pick bar's controls. In Edit the photo keeps
 * at least half the window, and the source words under it ("From the file · 1,200 × 800") are never cut.
 */
const SIZES = [
  { name: '1920 × 1080 at 100%', width: 1920, height: 1080, dsf: 1 },
  { name: '1920 × 1080 at 125%', width: 1536, height: 864, dsf: 1.25 },
  { name: '1920 × 1080 at 150%', width: 1280, height: 720, dsf: 1.5 },
  { name: '1920 × 1080 at 156%', width: 1229, height: 691, dsf: 1.5625 },
  { name: '1366 × 768 at 100%', width: 1366, height: 768, dsf: 1 },
] as const;

async function addPhotos(page: Page, count: number) {
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const g = c.getContext('2d')!;
    g.fillStyle = '#26324a'; g.fillRect(0, 0, 1200, 800); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1200, 180);
    g.fillStyle = '#1b2233'; g.beginPath(); g.ellipse(500 + i * 30, 480, 140, 110, 0, 0, Math.PI * 2); g.fill();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({ name: `scale-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
}

/** Problems on the screen as it is: sideways scroll, and controls that cannot be seen or scrolled to. */
async function layoutProblems(page: Page, where: string): Promise<string[]> {
  return page.evaluate((where) => {
    const problems: string[] = [];
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    const sideways = document.scrollingElement!.scrollWidth - vw;
    if (sideways > 0) problems.push(`${where}: the page scrolls sideways by ${sideways}px`);
    const root = [...document.querySelectorAll('dialog[open]')].pop() ?? document;
    const controls = [...root.querySelectorAll<HTMLElement>('button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=switch], [role=slider]')];
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || el.closest('[inert], [hidden], [aria-hidden="true"], .v3-sr-only')) continue;
      // A skip link waits off screen until it has the focus.
      if (el.matches('.v3-skip-link, [href^="#"]') && el !== document.activeElement) continue;
      if (r.right <= vw + 1 && r.bottom <= vh + 1 && r.left >= -1 && r.top >= -1) continue;
      let scroller: HTMLElement | null = el.parentElement;
      while (scroller) {
        const cs = getComputedStyle(scroller);
        if (/(auto|scroll)/.test(cs.overflowX + cs.overflowY) && (scroller.scrollHeight > scroller.clientHeight + 1 || scroller.scrollWidth > scroller.clientWidth + 1)) break;
        scroller = scroller.parentElement;
      }
      if (!scroller) problems.push(`${where}: "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)}" is out of the window`);
    }
    return problems;
  }, where);
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.dsf });

    test(`V3 at ${size.name}: no sideways scroll or lost controls; the photo and its source words keep their room`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'Windows laptop windows; the phone layout has its own specs');
      test.setTimeout(240_000);
      const problems: string[] = [];
      await page.goto('/v3.html');
      await expect(page.getByTestId('v3-heading').first()).toBeVisible({ timeout: 30_000 });
      problems.push(...await layoutProblems(page, 'Add'));
      await addPhotos(page, 4);

      // Choose: a message waits above the pick bar, never over its stepper and switches.
      await expect(page.getByTestId('v3-pickbar')).toBeVisible({ timeout: 30_000 });
      problems.push(...await layoutProblems(page, 'Choose'));
      const message = page.locator('.v3-message').first();
      if (await message.isVisible()) {
        const [m, bar] = [await message.boundingBox(), await page.getByTestId('v3-pickbar').boundingBox()];
        expect(m!.y + m!.height, 'the message ends above the pick bar').toBeLessThanOrEqual(bar!.y + 1);
      }

      // Edit, every tab and the More tools.
      await page.getByRole('button', { name: /^Edit \d+ picks?\b/ }).click({ timeout: 60_000 });
      await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
      const source = page.getByTestId('v3-source');
      await expect(source).toContainText('1,200');
      // The source words show in full in View › This photo (owner, 2 Dec: out of the bar under the photo).
      await page.getByTestId('v3-view-menu').click();
      await expect(source).toBeVisible();
      expect(await source.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth + 0.5),
        'the source words are not cut').toBe(true);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('v3-view-panel')).toBeHidden();
      const share = await page.evaluate(() => {
        const r = document.querySelector('[data-testid="v3-edit-picture"], .v3-edit-canvas')!.getBoundingClientRect();
        return (r.width * r.height) / (innerWidth * innerHeight);
      });
      expect(share, 'the photo keeps at least half the window').toBeGreaterThanOrEqual(0.5);
      for (const tab of ['Auto', 'Adjust', 'Masks', 'Frame', 'Tools']) {
        await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).first().click();
        problems.push(...await layoutProblems(page, `Edit › ${tab}`));
      }
      const more = page.getByTestId('v3-more');
      await expect(more.getByRole('button')).toHaveCount(9);
      const tools = await more.locator('[data-more-tool]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-more-tool')!));
      for (const tool of tools) {
        await test.step(`Check More › ${tool}`, async () => {
          const row = more.locator(`[data-more-tool="${tool}"]`);
          await row.click();
          // Check that the pointer click actually opened the tool, including rows by the histogram.
          const back = page.getByTestId('v3-tool-back');
          await expect(back).toBeVisible();
          problems.push(...await layoutProblems(page, `Edit › More › ${tool}`));
          await back.click();
          await expect(row).toBeFocused();
        });
      }

      // Share, Jobs and Settings.
      await page.locator('[data-place="share"]').first().click();
      problems.push(...await layoutProblems(page, 'Share'));
      // No Jobs tab (owner, 30 Nov 2026): the Jobs bar's list button, or the rail's Jobs button where the bar steps aside.
      const railJobs = page.getByTestId('v3-jobs-button');
      await (await railJobs.isVisible() ? railJobs : page.getByTestId('v3-jobs-toggle')).click();
      problems.push(...await layoutProblems(page, 'Jobs'));
      await page.keyboard.press('Escape');
      await openV3Settings(page);
      await expect(page.getByTestId('v3-settings')).toBeVisible();
      problems.push(...await layoutProblems(page, 'Settings'));
      await page.keyboard.press('Escape');

      expect(problems).toEqual([]);
    });
  });
}

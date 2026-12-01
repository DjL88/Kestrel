import { expect, test, type Page } from '@playwright/test';

/**
 * V3 has one icon set: its own inline line drawings (src/v3/ui/Icons.tsx, ShellIcons.tsx), never V2's icon files drawn
 * through a CSS mask (an icon file that does not load left an empty box: the owner's report of 1 Dec 2026). Every button
 * V3 shows has visible words or a drawn icon, and the histogram is shown in Edit on a computer from the start.
 */
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'one computer pass covers the shared screens; the phone shows the same icons');
});

async function addPhotos(page: Page, count: number) {
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
    const g = c.getContext('2d')!;
    g.fillStyle = '#26324a'; g.fillRect(0, 0, 1200, 800); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1200, 180);
    g.fillStyle = '#1b2233'; g.beginPath(); g.ellipse(500 + i * 30, 480, 140, 110, 0, 0, Math.PI * 2); g.fill();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({ name: `icon-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
}

/** Buttons on screen with neither visible words nor a drawn icon, and any V2 mask icon. */
async function emptyButtons(page: Page, where: string): Promise<string[]> {
  return page.evaluate((where) => {
    const out: string[] = [];
    for (const masked of document.querySelectorAll('[data-icon]')) {
      if (masked.closest('.v3-shell') && masked.tagName !== 'svg') out.push(`${where}: a V2 file icon "${masked.getAttribute('data-icon')}"`);
    }
    const root = [...document.querySelectorAll('dialog[open]')].pop() ?? document;
    for (const button of root.querySelectorAll<HTMLElement>('button, [role="tab"], a[href]')) {
      const r = button.getBoundingClientRect();
      const s = getComputedStyle(button);
      if (r.width === 0 || r.height === 0 || s.visibility === 'hidden' || Number(s.opacity) === 0 || button.closest('[hidden], [inert], .v3-sr-only')) continue;
      if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
      // Words a person can see (not only an accessible name).
      const words = [...button.querySelectorAll<HTMLElement>('*'), button].some((el) => {
        const text = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? '').join('').trim();
        if (!text) return false;
        const box = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return box.width > 1 && box.height > 1 && cs.visibility !== 'hidden' && cs.clip !== 'rect(0px, 0px, 0px, 0px)';
      });
      // A drawn icon: an svg with at least one shape, a stroke or fill that is not transparent, and room on screen.
      const icon = [...button.querySelectorAll('svg')].some((svg) => {
        const box = svg.getBoundingClientRect();
        if (box.width < 6 || box.height < 6 || getComputedStyle(svg).display === 'none') return false;
        const shapes = svg.querySelectorAll('path, circle, rect, polyline, polygon, line, ellipse');
        if (!shapes.length) return false;
        const cs = getComputedStyle(svg);
        return cs.stroke !== 'none' || cs.fill !== 'none';
      });
      const picture = !!button.querySelector('img, canvas, picture');
      if (!words && !icon && !picture) out.push(`${where}: "${button.getAttribute('aria-label') ?? button.getAttribute('data-testid') ?? button.outerHTML.slice(0, 60)}" shows neither words nor an icon`);
    }
    return out;
  }, where);
}

test('V3 has one icon set: every button shows words or a drawn icon, never an empty box, on every place', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const problems: string[] = [];
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading').first()).toBeVisible({ timeout: 30_000 });
  problems.push(...await emptyButtons(page, 'Add'));
  await addPhotos(page, 3);
  problems.push(...await emptyButtons(page, 'Choose'));

  await page.getByRole('button', { name: /^Edit \d+ picks?\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  // The histogram is shown from the start on a computer, even a 720 px tall one, and can still be hidden.
  const histogram = page.getByTestId('v3-histogram').getByRole('button').first();
  await expect(histogram).toHaveAttribute('aria-expanded', 'true');
  for (const tab of ['Auto', 'Adjust', 'Masks', 'Frame', 'More']) {
    await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).first().click();
    problems.push(...await emptyButtons(page, `Edit › ${tab}`));
  }
  const tools = await page.locator('[data-more-tool]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-more-tool')!));
  for (const tool of tools) {
    await page.getByRole('tab', { name: /^More/ }).first().click();
    const row = page.locator(`[data-more-tool="${tool}"]`);
    if (!(await row.isVisible())) continue;
    await row.click();
    problems.push(...await emptyButtons(page, `Edit › More › ${tool}`));
    const back = page.getByTestId('v3-tool-back');
    if (await back.isVisible()) await back.click(); else await page.keyboard.press('Escape');
  }
  await histogram.click();
  await expect(histogram).toHaveAttribute('aria-expanded', 'false');

  await page.locator('[data-place="share"]').first().click();
  problems.push(...await emptyButtons(page, 'Share'));
  // No Jobs tab (owner, 30 Nov 2026): the Jobs bar's list button opens the Jobs list on a computer.
  await page.getByTestId('v3-jobs-toggle').click();
  problems.push(...await emptyButtons(page, 'Jobs'));
  await page.keyboard.press('Escape');

  expect(problems).toEqual([]);
});

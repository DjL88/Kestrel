import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';
import { mosaic, withPreview } from './rawFixture';

/**
 * No control's words are cut (owner's test of the installed app on a 1366-class laptop, 1 Dec 2026: "there's shortened
 * text", e.g. "C…" on every Choose tile and "Show on ph…" in Edit). At 1280×800 and 1440×900, in Choose and in Edit
 * (with the View panel open), every visible button, tab, menu item, list box and chip shows its words in full: no element
 * on it, or inside it, is narrower than its own text. Status lines that are allowed to end in "…" are not controls.
 */

// The row under the photo's status words count too (2 Dec: "Full detail t…" was a status span, so the walk missed it).
const CONTROLS = 'button, [role="tab"], [role="menuitem"], [role="menuitemradio"], a[href], select, .v3-badge-word, .v3-tier, .v3-tile-source, .v3-place-badge, .v3-picture-status > span';

/** Every control (or a part inside it) whose words do not fit, with a short description of each. */
async function clippedLabels(page: Page): Promise<string[]> {
  return page.evaluate((selector) => {
    const out: string[] = [];
    const visible = (el: Element) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && (el as HTMLElement).offsetParent !== null;
    };
    const ruler = document.createElement('span');
    ruler.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;left:-9999px;top:0';
    document.body.appendChild(ruler);
    const name = (el: Element) => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
    for (const control of document.querySelectorAll(selector)) {
      if (!visible(control) || control.closest('.v3-sr-only, [aria-hidden="true"]')) continue;
      if (control instanceof HTMLSelectElement) {
        // A list box: its chosen words against its own width, less room for the arrow.
        const words = control.selectedOptions[0]?.textContent ?? '';
        const style = getComputedStyle(control);
        ruler.style.font = style.font;
        ruler.textContent = words;
        const room = control.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 16;
        if (words && ruler.getBoundingClientRect().width > room + 1) out.push(`${name(control)}: "${words}" does not fit`);
        continue;
      }
      for (const el of [control, ...control.querySelectorAll('*')]) {
        if (!visible(el) || el.closest('.v3-sr-only')) continue;
        const style = getComputedStyle(el);
        const hides = style.overflowX !== 'visible' || style.textOverflow === 'ellipsis';
        const hasWords = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
        if (hides && hasWords && el.scrollWidth > el.clientWidth + 1) out.push(`${name(control)}: cut (${el.scrollWidth}px of words in ${el.clientWidth}px)`);
      }
      // The row under the photo's status words can also be cut by the row itself (2 Dec: "Full detail t…" fitted its own
      // box, but the row's overflow hid its end): their right edge must be inside every clipping box around them.
      if (control.matches('.v3-picture-status > span')) {
        const right = control.getBoundingClientRect().right;
        for (let box = control.parentElement; box; box = box.parentElement) {
          if (getComputedStyle(box).overflowX !== 'hidden') continue;
          const edge = box.getBoundingClientRect().right;
          if (right > edge + 1) { out.push(`${name(control)}: cut by its row (${Math.round(right - edge)}px past the edge)`); break; }
        }
      }
    }
    ruler.remove();
    return out;
  }, CONTROLS);
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
  test(`no control's words are cut in Choose and Edit at ${viewport.width}×${viewport.height}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'computer sizes; the phone has its own layout specs');
    test.setTimeout(240_000);
    await page.setViewportSize(viewport);
    await openEdit(page, 3, { rest: true });
    const edit = await clippedLabels(page);
    await page.getByTestId('v3-view-menu').click();
    await expect(page.getByTestId('v3-view-panel')).toBeVisible();
    const view = await clippedLabels(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('v3-view-panel')).toBeHidden();
    await expect(page.getByTestId('v3-picks-grid')).toHaveCount(0); // Esc closed the panel only, never Back
    await page.locator('.v3-rail [data-place="choose"]').first().click();
    await expect(page.getByTestId('v3-tile').first()).toBeVisible();
    const choose = await clippedLabels(page);
    expect({ edit, view, choose }).toEqual({ edit: [], view: [], choose: [] });
  });
}

test('a long subject name and its camera-preview cue fit on Choose at 1280×800', async ({ page }, testInfo) => {
  // Species on Choose tiles (#2278): the owner's dippers are named "White-throated dipper". A name may end in "…" (its
  // title has it whole); the named tile keeps a compact camera-preview cue when there is not room for both labels.
  test.skip(testInfo.project.name === 'phone', 'computer sizes; the phone has its own layout specs');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const preview = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1620; canvas.height = 1080;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#5a7a96'; g.fillRect(0, 0, 1620, 1080);
    g.fillStyle = '#2b2b2b'; g.beginPath(); g.ellipse(810, 560, 140, 90, 0, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  }), 'base64');
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'DSC_0001.dng', mimeType: 'application/octet-stream', buffer: withPreview(mosaic, preview) }]);
  const tile = page.getByTestId('v3-tile').first();
  await expect(tile).toBeVisible({ timeout: 60_000 });
  await tile.click();
  const field = page.getByTestId('v3-subject-input');
  await field.fill('White-throated dipper');
  await field.press('Enter');
  const subject = tile.getByTestId('v3-tile-subject');
  await expect(subject).toBeVisible({ timeout: 30_000 });
  await expect(subject).toHaveAttribute('title', /White-throated dipper/);
  const source = tile.locator('.v3-tile-source');
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('title', 'Camera preview');
  await expect(tile).toHaveAccessibleName(/Camera preview.*White-throated dipper/);
  const crowded = await tile.locator('.v3-tile-named').evaluate((row) => {
    const caption = row.getBoundingClientRect();
    return [...row.children].some((child) => {
      const rect = child.getBoundingClientRect();
      return rect.left < caption.left - 1 || rect.right > caption.right + 1;
    });
  });
  expect(crowded).toBe(false);
  expect(await clippedLabels(page)).toEqual([]);
});

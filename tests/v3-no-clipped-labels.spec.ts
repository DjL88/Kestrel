import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

/**
 * No control's words are cut (owner's test of the installed app on a 1366-class laptop, 1 Dec 2026: "there's shortened
 * text", e.g. "C…" on every Choose tile and "Show on ph…" in Edit). At 1280×800 and 1440×900, in Choose and in Edit
 * (with the View panel open), every visible button, tab, menu item, list box and chip shows its words in full: no element
 * on it, or inside it, is narrower than its own text. Status lines that are allowed to end in "…" are not controls.
 */

const CONTROLS = 'button, [role="tab"], [role="menuitem"], [role="menuitemradio"], a[href], select, .v3-badge-word, .v3-tier, .v3-tile-source, .v3-place-badge';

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
    await page.locator('.v3-rail [data-place="choose"]').first().click();
    await expect(page.getByTestId('v3-tile').first()).toBeVisible();
    const choose = await clippedLabels(page);
    expect({ edit, view, choose }).toEqual({ edit: [], view: [], choose: [] });
  });
}

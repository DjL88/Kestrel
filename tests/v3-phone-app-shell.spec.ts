import { expect, test, type Page } from '@playwright/test';
import { openV3Settings } from './v3-menu-helpers';

/**
 * V3 inside the phone and tablet apps (Tauri on Android and iOS), as the page sees them: the real page with a fake Tauri
 * bridge and a phone's user agent, so `isMobileShell()` is true. Two things the app shells do differently from a browser:
 *
 * 1. Saving. Their web views have no download manager, so every file goes through the system's own Save dialog
 *    (`plugin:dialog|save`, which hands back an opaque link to a new, empty file) and is written there. The receipt says
 *    "Saved where you chose", never "Handed to your browser's downloads" (there is none, and before this nothing was saved).
 * 2. Android's Back pops the web view's history; with none to pop it closes the app. Back closes an open sheet first, then
 *    does what the top bar's Back does (in Edit: the picks grid; in Choose: back to Add), and on Add it is left to Android
 *    (providers/overlayBack.ts).
 *
 * Phone project only: the shells are phones and tablets. Nothing leaves the machine.
 */
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

type Log = { commands: string[]; asked: string[]; written: number; opened: string[] };

/** A fake app bridge, installed before the page loads. Unknown commands fail, as a missing native command would. */
async function phoneBridge(page: Page, answers: { save: 'link' | 'cancel' }) {
  await page.addInitScript((a: { save: 'link' | 'cancel' }) => {
    const w = window as unknown as Record<string, unknown>;
    const log: Log = { commands: [], asked: [], written: 0, opened: [] };
    w.__bridgeLog = log;
    let next = 1;
    let made = 0;
    const invoke = async (command: string, args: unknown) => {
      log.commands.push(command);
      const p = (args ?? {}) as Record<string, unknown>;
      switch (command) {
        case 'plugin:dialog|save': {
          log.asked.push(String((p.options as { defaultPath?: string } | undefined)?.defaultPath ?? ''));
          if (a.save === 'cancel') return null;
          made += 1;
          return `content://com.android.externalstorage.documents/document/primary%3APictures%2Finflight-${made}`;
        }
        case 'plugin:fs|open': log.opened.push(String(p.path)); return next++;
        case 'plugin:fs|fstat': return { size: 0, isFile: true, isDirectory: false, isSymlink: false, mtime: null, atime: null, birthtime: null, readonly: false };
        case 'plugin:fs|write': { const d = p.data as ArrayLike<number> | ArrayBuffer; const n = d instanceof ArrayBuffer ? d.byteLength : d.length; log.written += n; return n; }
        case 'plugin:fs|close': case 'plugin:resources|close': return;
        default: throw new Error(`no native command ${command} in this test`);
      }
    };
    w.__TAURI_INTERNALS__ = { invoke, transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } } };
  }, answers);
}

const place = (page: Page) => page.locator('.v3-shell').getAttribute('data-place');
const bridgeLog = (page: Page) => page.evaluate(() => (window as unknown as { __bridgeLog: Log }).__bridgeLog);

/** Open V3, add one drawn JPEG (no RAW: a fake bridge cannot develop one natively) and open it in Edit. */
async function toEdit(page: Page) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1600; canvas.height = 1067;
    const g = canvas.getContext('2d')!;
    for (let y = 0; y < 1067; y += 8) for (let x = 0; x < 1600; x += 8) {
      g.fillStyle = `rgb(${(x * 7 + y) % 256},${(x + y * 3) % 256},${(x * y) % 256})`;
      g.fillRect(x, y, 8, 8);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'PHONE_1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') }]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 120_000 });
  await expect.poll(() => place(page)).toBe('choose');
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 240_000 });
  await expect.poll(() => place(page)).toBe('edit');
}

/** The newest Share receipt, once its job has finished. */
async function receipt(page: Page) {
  const line = page.getByTestId('v3-jobs-line');
  await (await line.isVisible() ? line : page.getByTestId('v3-jobs-toggle')).click();
  const done = page.getByTestId('v3-jobs-done').first();
  if ((await done.getAttribute('open')) === null) await done.locator(':scope > summary').click();
  const card = done.getByTestId('v3-receipt').filter({ has: page.locator('.v3-receipt-title', { hasText: /^Export/ }) }).first();
  await expect(card).toBeVisible({ timeout: 300_000 });
  return card;
}

test.describe('V3 in the phone and tablet app shells', () => {
  test.use({ userAgent: ANDROID });
  test.beforeEach(({}, info) => { test.skip(info.project.name !== 'phone', 'the app shells are phones and tablets'); });
  test.setTimeout(420_000);

  test("Android's Back closes the open sheet first, then does the top bar's Back, and never leaves the app from Edit", async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await phoneBridge(page, { save: 'link' });
    await toEdit(page);

    // A sheet (Settings, a native <dialog>) open on Edit: Back closes it and stays in Edit.
    await openV3Settings(page);
    await expect(page.getByTestId('v3-settings')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('v3-settings')).toBeHidden();
    expect(await place(page)).toBe('edit');

    // With no sheet open, Back does what the top bar's Back does. In Edit that opens the picks grid (never Choose, by
    // design), and the next Back closes the grid again: still in Edit, and the app is not closed.
    await page.goBack();
    await expect(page.getByTestId('v3-picks-grid')).toBeVisible();
    expect(await place(page)).toBe('edit');
    await page.goBack();
    await expect(page.getByTestId('v3-picks-grid')).toHaveCount(0);
    expect(await place(page)).toBe('edit');

    // A quick double Back: the second press comes before the page has drawn the first. It must still find an entry
    // (CI caught it leaving the app when the entries were only put back on the next frame).
    await page.evaluate(() => new Promise<void>((resolve) => {
      addEventListener('popstate', () => setTimeout(() => { history.back(); resolve(); }, 0), { once: true });
      history.back();
    }));
    await expect.poll(() => page.evaluate(() => document.querySelector('.v3-shell')?.getAttribute('data-place') ?? 'left the app')).toBe('edit');
    await expect(page.getByTestId('v3-picks-grid')).toHaveCount(0);

    // In Choose, Back goes back a place, to Add.
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Choose/ }).click();
    await expect.poll(() => place(page)).toBe('choose');
    await page.goBack();
    await expect.poll(() => place(page)).toBe('add');
    // On Add nothing is held: the next Back is Android's own (it leaves the app). The page is still this one.
    expect(new URL(page.url()).pathname).toBe('/v3.html');
    expect(errors).toEqual([]);
  });

  test('a Back traversal that skips a sheet entry still leaves a Back step for Edit', async ({ page }) => {
    await phoneBridge(page, { save: 'link' });
    await toEdit(page);
    const cdp = await page.context().newCDPSession(page);
    const position = async () => (await cdp.send('Page.getNavigationHistory')).currentIndex;
    const edit = await position();
    await openV3Settings(page);
    await expect.poll(position).toBe(edit + 1);

    // A rapid traversal can land below both the sheet and place entries in a single popstate.
    // The first Back still closes the sheet; the app must restore its place entry before the next Back.
    await page.evaluate(() => history.go(-2));
    await expect(page.getByTestId('v3-settings')).toBeHidden();
    expect(await place(page)).toBe('edit');
    await expect.poll(position).toBe(edit);
    await page.goBack();
    await expect(page.getByTestId('v3-picks-grid')).toBeVisible();
    expect(await place(page)).toBe('edit');
  });

  test('Share saves through the system Save dialog, writes the file, and the receipt says "Saved where you chose"', async ({ page }) => {
    await phoneBridge(page, { save: 'link' });
    page.on('download', () => { throw new Error('the phone app has no download manager: nothing may be handed to one'); });
    await toEdit(page);
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
    await expect.poll(() => place(page)).toBe('share');
    await expect(page.getByRole('radio', { name: 'All 1 ready' })).toBeVisible({ timeout: 300_000 });
    await page.getByTestId('v3-share-save').click();
    const card = await receipt(page);
    await expect(card).toContainText('Saved where you chose');
    await expect(card).not.toContainText("Handed to your browser's downloads");
    await expect(card).not.toContainText('Nothing was saved.');
    const log = await bridgeLog(page);
    expect(log.asked).toHaveLength(1);
    expect(log.asked[0]).toMatch(/^PHONE_1[^/]*\.jpg$/);
    expect(log.opened).toEqual(['content://com.android.externalstorage.documents/document/primary%3APictures%2Finflight-1']);
    expect(log.written).toBeGreaterThan(50_000);
    expect(log.commands.some((c) => c.startsWith('plugin:opener|') || c.startsWith('plugin:path|'))).toBe(false);
  });

  test('a cancelled Save dialog saves nothing and says so, never a tick', async ({ page }) => {
    await phoneBridge(page, { save: 'cancel' });
    await toEdit(page);
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
    await expect.poll(() => place(page)).toBe('share');
    await expect(page.getByRole('radio', { name: 'All 1 ready' })).toBeVisible({ timeout: 300_000 });
    await page.getByTestId('v3-share-save').click();
    const card = await receipt(page);
    await expect(card).not.toContainText('Saved where you chose');
    const log = await bridgeLog(page);
    expect(log.asked).toHaveLength(1);
    expect(log.opened).toHaveLength(0);
    expect(log.written).toBe(0);
  });
});

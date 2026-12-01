import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * V3 Share end to end on a real camera RAW: the Jobs receipt says "saved" only for files really written, and where
 * (D1, the desktop app once said "✓ Share · 1 photos" with no file). A CC0 Nikon Z 8 NEF from raw.pixls.us, fetched by
 * `node scripts/fetch-raw-samples.mjs --raw-gate` into ./raw-samples (never committed). Skipped when it is not there.
 *
 * The desktop app is the real page with a fake Tauri bridge: the folder question answers, and each written file is
 * counted in memory. Nothing is uploaded anywhere.
 */
const NEF = join(process.cwd(), 'raw-samples', 'Nikon_Z8_raw_14_bit_lossless_compression.NEF');
const have = existsSync(NEF);

type Bridge = { folder: string | null; failMkdir?: boolean };

/** A fake desktop bridge, installed before the page loads. Unknown commands fail, as a missing native command would. */
async function desktopBridge(page: Page, bridge: Bridge) {
  await page.addInitScript((b: Bridge) => {
    const w = window as unknown as Record<string, unknown>;
    const log = { commands: [] as string[], opened: [] as string[], written: 0, revealed: [] as string[] };
    w.__bridgeLog = log;
    let next = 1;
    const invoke = async (command: string, args: unknown) => {
      log.commands.push(command);
      const a = (args ?? {}) as Record<string, unknown>;
      switch (command) {
        case 'plugin:dialog|open': return b.folder;
        case 'plugin:path|join': return (a.paths as string[]).join('/');
        case 'plugin:fs|mkdir': if (b.failMkdir) throw new Error('read-only volume'); return;
        case 'plugin:fs|open': log.opened.push(String(a.path)); return next++;
        case 'plugin:fs|write': { const d = a.data as ArrayLike<number> | ArrayBuffer; const n = d instanceof ArrayBuffer ? d.byteLength : d.length; log.written += n; return n; }
        case 'plugin:fs|close': case 'plugin:resources|close': return;
        case 'plugin:opener|reveal_item_in_dir': log.revealed.push(JSON.stringify(a)); return;
        default: throw new Error(`no native command ${command} in this test`);
      }
    };
    w.__TAURI_INTERNALS__ = { invoke, transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } } };
  }, bridge);
}

/** Add the NEF, edit it, open Share and press Save (Your frame, full size). */
async function saveFromShare(page: Page) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles(NEF);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 120_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 240_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Share/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  await expect(page.getByRole('radio', { name: 'All 1 ready' })).toBeVisible({ timeout: 300_000 });
  await page.getByTestId('v3-share-save').click();
}

/** The newest receipt, once its job has finished. */
async function receipt(page: Page) {
  await page.getByTestId('v3-jobs-button').click();
  const done = page.getByTestId('v3-jobs-done').first();
  if ((await done.getAttribute('open')) === null) await done.locator(':scope > summary').click();
  // The Share save's own receipt (the import has one too).
  const card = done.getByTestId('v3-receipt').filter({ has: page.locator('.v3-receipt-title', { hasText: /^Share/ }) }).first();
  await expect(card).toBeVisible({ timeout: 300_000 });
  return card;
}

test.describe('V3 Share receipts on a real Z 8 NEF', () => {
  test.skip(!have, 'raw-samples/Nikon_Z8_raw_14_bit_lossless_compression.NEF is not here (node scripts/fetch-raw-samples.mjs --raw-gate)');
  test.beforeEach(({}, info) => { test.skip(info.project.name !== 'desktop', 'one run is enough: the phone layout is covered by v3-share'); });
  test.setTimeout(600_000);

  test('web: the file is a real download, and the receipt says it was handed to the browser', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const download = page.waitForEvent('download', { timeout: 300_000 });
    await saveFromShare(page);
    const file = await download;
    const size = readFileSync(await file.path()).byteLength;
    console.log(`[receipts] web download ${file.suggestedFilename()} ${size} bytes`);
    expect(size).toBeGreaterThan(1_000_000);
    const card = await receipt(page);
    await expect(card).toContainText("Handed to your browser's downloads");
    await expect(card).not.toContainText('Nothing was saved.');
    await expect(card.getByTestId('v3-receipt-show')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('desktop app: one folder question, the file written there, "Saved in …" with Show in folder', async ({ page }) => {
    await desktopBridge(page, { folder: '/Users/test/Pictures' });
    await saveFromShare(page);
    const card = await receipt(page);
    await expect(card).toContainText(/Saved in \/Users\/test\/Pictures\/InFlight Exports\/\S+/);
    const log = await page.evaluate(() => (window as unknown as { __bridgeLog: { commands: string[]; opened: string[]; written: number } }).__bridgeLog);
    console.log(`[receipts] desktop wrote ${log.opened.join(', ')} (${log.written} bytes)`);
    expect(log.commands.filter((c) => c === 'plugin:dialog|open')).toHaveLength(1);
    expect(log.opened).toHaveLength(1);
    expect(log.opened[0]).toMatch(/^\/Users\/test\/Pictures\/InFlight Exports\/[^/]+\/[^/]+\.jpg$/);
    expect(log.written).toBeGreaterThan(1_000_000);
    await card.getByTestId('v3-receipt-show').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __bridgeLog: { revealed: string[] } }).__bridgeLog.revealed.length)).toBe(1);
  });

  test('desktop app: a folder that cannot be written says "Nothing was saved.", never a tick', async ({ page }) => {
    await desktopBridge(page, { folder: '/Volumes/Locked', failMkdir: true });
    await saveFromShare(page);
    const card = await receipt(page);
    await expect(card).toContainText('Nothing was saved.');
    await expect(card).not.toContainText('Saved in');
    const log = await page.evaluate(() => (window as unknown as { __bridgeLog: { opened: string[] } }).__bridgeLog);
    expect(log.opened).toHaveLength(0);
  });
});

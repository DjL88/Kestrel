import { existsSync, readFileSync } from 'node:fs';
import { expectExportReady } from './v3-share-helpers';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * V3 Share end to end on a real camera RAW: the Jobs receipt says "saved" only for files really written, and where
 * (D1, the desktop app once said "✓ Share · 1 photos" with no file). A CC0 Nikon Z 8 NEF from raw.pixls.us, fetched by
 * `node scripts/fetch-raw-samples.mjs --raw-gate` into ./raw-samples (never committed). Skipped when it is not there.
 *
 * The desktop app is the real page with a fake Tauri bridge: the folder question answers, and each written file is
 * counted in memory. Since #2065 the desktop app develops RAWs natively, which a fake bridge cannot do, so the desktop
 * cases save a drawn JPEG; the browser case uses the NEF. Nothing is uploaded anywhere.
 */
const NEF = join(process.cwd(), 'raw-samples', 'Nikon_Z8_raw_14_bit_lossless_compression.NEF');
const have = existsSync(NEF);

type Bridge = { folder: string | null; failOpen?: boolean };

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
        case 'plugin:fs|mkdir': throw new Error('V3 should not make a subfolder for this save');
        case 'plugin:fs|open':
          if (b.failOpen) throw new Error('read-only volume');
          log.opened.push(String(a.path));
          return next++;
        case 'plugin:fs|write': { const d = a.data as ArrayLike<number> | ArrayBuffer; const n = d instanceof ArrayBuffer ? d.byteLength : d.length; log.written += n; return n; }
        case 'plugin:fs|close': case 'plugin:resources|close': return;
        case 'plugin:opener|reveal_item_in_dir': log.revealed.push(JSON.stringify(a)); return;
        default: throw new Error(`no native command ${command} in this test`);
      }
    };
    w.__TAURI_INTERNALS__ = { invoke, transformCallback: () => 0, metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } } };
  }, bridge);
}

/**
 * Add one photo, edit it, open Share and press Save (Your frame, full size). `nef`: the real Z 8 NEF (the browser case).
 * `jpeg`: a drawn 3000 x 2000 JPEG for the desktop cases. In the desktop app a RAW is developed by the native command
 * (`develop_raw_rgb16`, #2065), which a fake bridge cannot run; these cases test saving, so they use a photo that needs
 * no RAW develop.
 */
async function saveFromShare(page: Page, photo: 'nef' | 'jpeg') {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  if (photo === 'nef') {
    await page.getByTestId('v3-add-input').setInputFiles(NEF);
  } else {
    const data = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 3000; canvas.height = 2000;
      const g = canvas.getContext('2d')!;
      for (let y = 0; y < 2000; y += 8) for (let x = 0; x < 3000; x += 8) {
        g.fillStyle = `rgb(${(x * 7 + y) % 256},${(x + y * 3) % 256},${(x * y) % 256})`;
        g.fillRect(x, y, 8, 8);
      }
      return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
    });
    await page.getByTestId('v3-add-input').setInputFiles([{ name: 'DESKTOP_1.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') }]);
  }
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 120_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 240_000 });
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('edit');
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place')).toBe('share');
  await expectExportReady(page, 1, 300_000);
  await page.getByTestId('v3-share-save').click();
}

/** The newest receipt, once its job has finished. */
async function receipt(page: Page) {
  // No Jobs tab (owner, 30 Nov 2026): the Jobs line on a phone, the Jobs bar's list button on a computer.
  const line = page.getByTestId('v3-jobs-line');
  await (await line.isVisible() ? line : page.getByTestId('v3-jobs-toggle')).click();
  const done = page.getByTestId('v3-jobs-done').first();
  if ((await done.getAttribute('open')) === null) await done.locator(':scope > summary').click();
  // The Share save's own receipt (the import has one too).
  const card = done.getByTestId('v3-receipt').filter({ has: page.locator('.v3-receipt-title', { hasText: /^Export/ }) }).first();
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
    await saveFromShare(page, 'nef');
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
    await saveFromShare(page, 'jpeg');
    const card = await receipt(page);
    await expect(card).toContainText('Saved in /Users/test/Pictures');
    await expect(card).not.toContainText('InFlight Exports');
    const log = await page.evaluate(() => (window as unknown as { __bridgeLog: { commands: string[]; opened: string[]; written: number } }).__bridgeLog);
    console.log(`[receipts] desktop wrote ${log.opened.join(', ')} (${log.written} bytes)`);
    expect(log.commands.filter((c) => c === 'plugin:dialog|open')).toHaveLength(1);
    expect(log.commands).not.toContain('plugin:fs|mkdir');
    expect(log.opened).toHaveLength(1);
    expect(log.opened[0]).toMatch(/^\/Users\/test\/Pictures\/DESKTOP_1[^/]*\.jpg$/);
    expect(log.written).toBeGreaterThan(100_000);
    await card.getByTestId('v3-receipt-show').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __bridgeLog: { revealed: string[] } }).__bridgeLog.revealed.length)).toBe(1);
  });

  test('desktop app: a folder that cannot be written says "Nothing was saved.", never a tick', async ({ page }) => {
    await desktopBridge(page, { folder: '/Volumes/Locked', failOpen: true });
    await saveFromShare(page, 'jpeg');
    const card = await receipt(page);
    await expect(card).toContainText('Nothing was saved.');
    await expect(card).not.toContainText('Saved in');
    // Nothing was saved because the folder could not be written, not because the photo could not be made.
    await expect(card).not.toContainText('could not be developed');
    const log = await page.evaluate(() => (window as unknown as { __bridgeLog: { commands: string[]; opened: string[]; written: number } }).__bridgeLog);
    expect(log.commands).toContain('plugin:fs|open');
    expect(log.commands).not.toContain('plugin:fs|mkdir');
    expect(log.opened).toHaveLength(0);
    expect(log.written).toBe(0);
  });
});

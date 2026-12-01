import { expect, test, type Page } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';

// Edit learning (owner, 30 Nov 2026): a record of Auto vs final with the camera, kept on the device; Auto tuned to the
// person's own consistent corrections (the shared style model), said on the Auto tab with a Reset; Settings shows, saves and deletes the history.
// Photos are drawn here (synthetic) and given a made-up EXIF Make and Model; the history is synthetic too.

/** A minimal EXIF APP1 segment (little-endian TIFF, IFD0 with Make and Model only), spliced in after the JPEG's SOI. */
function withCamera(jpeg: Buffer, make: string, model: string): Buffer {
  const strings = [Buffer.from(`${make}\0`, 'ascii'), Buffer.from(`${model}\0`, 'ascii')];
  const ifdOffset = 8;
  const entries = 2;
  const dataStart = ifdOffset + 2 + entries * 12 + 4;
  const tiff = Buffer.alloc(dataStart + strings[0].length + strings[1].length);
  tiff.write('II', 0, 'ascii'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(ifdOffset, 4);
  tiff.writeUInt16LE(entries, ifdOffset);
  let at = dataStart;
  [0x010f, 0x0110].forEach((tag, i) => {
    const e = ifdOffset + 2 + i * 12;
    tiff.writeUInt16LE(tag, e); tiff.writeUInt16LE(2, e + 2); tiff.writeUInt32LE(strings[i].length, e + 4); tiff.writeUInt32LE(at, e + 8);
    strings[i].copy(tiff, at); at += strings[i].length;
  });
  tiff.writeUInt32LE(0, ifdOffset + 2 + entries * 12);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const app1 = Buffer.alloc(4); app1.writeUInt16BE(0xffe1, 0); app1.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), app1, body, jpeg.subarray(2)]);
}

async function seedHistory(page: Page, count: number) {
  await page.evaluate(async (n) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('inflight-v3-edit-history', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('records');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('records', 'readwrite');
    for (let i = 0; i < n; i += 1) {
      const key = `aaaaaaaaaaaaaaa${i.toString(16)}`.slice(-16);
      tx.objectStore('records').put({
        key, ref: key, record: {
          v: 1, day: '2026-11-20', appVersion: '26.12.0', camera: { make: 'Nikon', model: 'Z 8' }, lens: null, iso: 1600, shutter: null,
          subjectKind: null, scene: null, strength: 1, action: 'edited', proposal: { exposure: 0.4, warmth: 0.1 }, final: { exposure: 0.9, warmth: 0.1 },
        },
      }, key);
    }
    await new Promise((resolve) => { tx.oncomplete = resolve; });
    db.close();
    // The one personal style model (src/core/editStyle.ts, shared with V2): this person keeps 1.5× Auto's brightening on a Nikon Z 8.
    const keys = ['exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'warmth', 'tint', 'colour', 'vibrance'];
    const samples = keys.flatMap((key) => Array.from({ length: n }, (_, i) => ({ key, kept: 1.5, outcome: 'corrected', at: i + 1, camera: 'nikon|z 8' })));
    localStorage.setItem('kestrel.edit-style.v1', JSON.stringify({ version: 1, samples }));
  }, count);
}

async function addCameraPhotos(page: Page, count: number) {
  // The same drawing as tests/v3-edit-helpers.ts: a dark subject under a white sky with a cool cast, so Auto has changes to make.
  const pictures = await page.evaluate((n) => Array.from({ length: n }, (_, i) => {
    const width = 1200, height = 800;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const ground = g.createLinearGradient(0, height * 0.35, 0, height);
    ground.addColorStop(0, '#26324a'); ground.addColorStop(1, '#0d1524');
    g.fillStyle = ground; g.fillRect(0, 0, width, height);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, width, height * 0.22);
    const sky = g.createLinearGradient(0, height * 0.22, 0, height * 0.36);
    sky.addColorStop(0, '#f2f6ff'); sky.addColorStop(1, '#26324a');
    g.fillStyle = sky; g.fillRect(0, height * 0.22, width, height * 0.14);
    const cx = width * (0.45 + 0.05 * (i % 3)), cy = height * 0.6;
    g.fillStyle = '#1b2233'; g.beginPath(); g.ellipse(cx, cy, width * 0.12, height * 0.14, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 400; k += 1) {
      g.fillStyle = k % 2 ? '#3a4a66' : '#0a0e16';
      g.fillRect(cx - width * 0.1 + ((k * 37) % (width * 0.2)), cy - height * 0.1 + ((k * 53) % (height * 0.2)), 3, 3);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), count);
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({
    name: `learn-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: withCamera(Buffer.from(data, 'base64'), 'NIKON CORPORATION', 'NIKON Z 8'),
  })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(count, { timeout: 60_000 });
}

async function openSettings(page: Page) {
  if (await page.getByTestId('v3-more-menu').count()) await page.getByTestId('v3-more-menu').click(); // phone: the ⋯ menu
  await page.getByTestId('v3-settings-button').first().click();
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await openV3SettingsTab(page, 'account');
}

test('Edit learning: Auto tuned to the person\'s own edits on this camera, said on the Auto tab, Reset takes it off; Settings keeps, saves and deletes the history', async ({ page }) => {
  test.setTimeout(240_000);
  // Seeded from another page of the same site, so V3 opens for the first time with the history already there.
  await page.goto('/manifest.webmanifest');
  await seedHistory(page, 6);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  await addCameraPhotos(page, 2);
  await page.getByRole('button', { name: /^Edit 2 picks\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') await sheet.getByRole('tab', { name: /^Auto/ }).click();

  const tuned = page.getByTestId('v3-auto-tuned');
  await expect(tuned).toBeVisible({ timeout: 30_000 });
  await expect(tuned).toContainText('Tuned to your last 6 edits on Nikon Z 8');
  // Reset says what it resets to keyboard and screen-reader users too, not only in a mouse tooltip.
  await expect(page.getByTestId('v3-auto-tuned-reset')).toHaveAccessibleDescription('Take your personal tuning off this photo (one Undo step)');
  await page.getByTestId('v3-auto-tuned-reset').click();
  await expect(tuned).toBeHidden();

  await openSettings(page);
  const section = page.getByTestId('v3-learning');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('switch', { name: /Learn from my edits/ })).toBeChecked();
  // Sharing is never offered without a server, and is off by default.
  await expect(page.getByTestId('v3-learn-share')).toHaveCount(0);
  await expect(page.getByTestId('v3-learn-count')).toHaveText(/Edits kept on this device: [67]/, { timeout: 15_000 });

  const download = page.waitForEvent('download');
  await page.getByTestId('v3-learn-export').click();
  const saved = await download;
  const text = await (await saved.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString('utf8'));
  const json = JSON.parse(text) as { kind: string; records: { camera: unknown }[] };
  expect(json.kind).toBe('inflight-edit-history');
  expect(json.records.length).toBeGreaterThanOrEqual(6);
  expect(text).not.toContain('learn-1.jpg');

  // The browser saves it as a download, and the receipt says so (only once it was handed over).
  await expect(page.getByText("Handed to your browser's downloads")).toBeVisible();

  // Keyboard: the confirmation takes focus on Cancel (the safe choice); Escape closes only it, not Settings, and focus
  // goes back to Delete. After deleting, focus lands on the count, never lost to the top of the page.
  await page.getByTestId('v3-learn-delete').click();
  await expect(page.getByTestId('v3-learn-delete-cancel')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-learn-delete-confirm')).toHaveCount(0);
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await expect(page.getByTestId('v3-learn-delete')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('v3-learn-delete-cancel')).toBeFocused();
  await page.getByTestId('v3-learn-delete-confirm').click();
  await expect(page.getByTestId('v3-learn-count')).toHaveText('Edits kept on this device: 0');
  await expect(page.getByTestId('v3-learn-count')).toBeFocused();
  await expect(page.getByTestId('v3-learn-export')).toBeDisabled();
});

test('Edit learning: switched off, Auto is left as Auto', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/manifest.webmanifest');
  await seedHistory(page, 6);
  await page.evaluate(() => localStorage.setItem('inflight.v3.learning', JSON.stringify({ learnFromEdits: false, shareEdits: false })));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addCameraPhotos(page, 2);
  await page.getByRole('button', { name: /^Edit 2 picks\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') await sheet.getByRole('tab', { name: /^Auto/ }).click();
  await expect(page.getByTestId('v3-auto-verdict')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('v3-auto-tuned')).toHaveCount(0);
});

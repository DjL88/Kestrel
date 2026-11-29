import { expect, test, type Page } from '@playwright/test';
import { openHubSettings } from './hubSettings';

/**
 * Import timings (preview, off by default): release builds have no developer tools, so Settings → Build information
 * copies the last import's step timings as a plain table. Synthetic JPEGs only; the clipboard is replaced in the page
 * so the copied text can be read back (and, in one test, refuses the copy, as a locked-down webview might).
 */
const COUNT = 3;
const PREVIEW_KEY = 'kestrel.preview.import-timings.v1';

async function setUp(page: Page, options: { preview: boolean; clipboard: 'works' | 'refuses' }) {
  await page.addInitScript(({ key, preview, clipboard }) => {
    if (preview) localStorage.setItem(key, '1');
    const copied: string[] = [];
    (window as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { if (clipboard === 'refuses') throw new Error('Not allowed'); copied.push(text); } },
    });
  }, { key: PREVIEW_KEY, ...options });
}

async function importPhotos(page: Page) {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill('Import timings');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
  await root.evaluate(async (target, count) => {
    const transfer = new DataTransfer();
    for (let n = 0; n < count; n += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 214;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = `hsl(${(n * 97) % 360} 50% 45%)`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
      transfer.items.add(new File([blob], `TIMING_${n + 1}.jpg`, { type: 'image/jpeg', lastModified: Date.UTC(2025, 5, 14, 6) + n * 600_000 }));
    }
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, COUNT);
  await expect(root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option')).toHaveCount(COUNT, { timeout: 60_000 });
  await expect(root.getByRole('button', { name: 'Back to projects' })).toBeVisible();
  await root.getByRole('button', { name: 'Back to projects' }).click();
}

async function buildInformation(page: Page) {
  await openHubSettings(page);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByRole('tab', { name: 'Privacy' }).click();
  return settings.getByTestId('v2-build-information');
}

test('?v2 import timings are not shown while the preview is off', async ({ page }) => {
  await setUp(page, { preview: false, clipboard: 'works' });
  await page.goto('/?v2');
  const section = await buildInformation(page);
  await expect(section.getByRole('heading', { name: 'Build information' })).toBeVisible();
  await expect(section.getByRole('button', { name: 'Copy import timings' })).toHaveCount(0);
});

test('?v2 before any import, the button is there but cannot copy, and says why in words', async ({ page }) => {
  await setUp(page, { preview: true, clipboard: 'works' });
  await page.goto('/?v2');
  const section = await buildInformation(page);
  await expect(section.getByTestId('v2-import-timings-summary')).toHaveText('Nothing has been imported since the app was opened.');
  await expect(section.getByRole('button', { name: 'Copy import timings' })).toBeDisabled();
});

test.describe('after an import', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Import by dropping files is the desktop layout; the readout is the same on a phone.');
  });

  test('?v2 Copy import timings copies a table of every step, without file names', async ({ page }) => {
    test.setTimeout(120_000);
    await setUp(page, { preview: true, clipboard: 'works' });
    await importPhotos(page);
    const section = await buildInformation(page);
    await expect(section.getByTestId('v2-import-timings-summary')).toHaveText(/^Last import: 3 photos added in \d+\.\d seconds\.$/);
    const copy = section.getByRole('button', { name: 'Copy import timings' });
    await copy.focus();
    await page.keyboard.press('Enter');
    await expect(section.getByRole('status')).toHaveText('Import timings copied.');
    const [text] = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
    expect(text).toContain('Kestrel import timings');
    expect(text).toMatch(/^route: browser$/m);
    expect(text).toMatch(/^photos: 3 picked, 3 added$/m);
    expect(text).toMatch(/^outcome: done$/m);
    expect(text).toMatch(/^paused or waiting for other tasks: \d+\.\d s$/m);
    expect(text).toMatch(/^photos per minute: \d+\.\d( \(not counting paused or waiting time\))?$/m);
    for (const step of ['load-one', 'take-wait', 'read', 'fingerprint', 'exif', 'idb-copy']) {
      expect(text, step).toMatch(new RegExp(`^${step}\\s+3\\s+\\d+\\s+\\d+\\s+\\d+\\s+\\d+\\.\\d$`, 'm'));
    }
    expect(text).not.toContain('TIMING_');
    expect(text).toContain('step totals can add up to more than the elapsed time');
    // The same steps are in the browser's own timeline too, for a trace.
    const measured = await page.evaluate(() => performance.getEntriesByType('measure').filter((entry) => entry.name.startsWith('inflight:import:')).length);
    expect(measured).toBeGreaterThanOrEqual(COUNT * 6);
  });

  test('?v2 when the copy is refused, the timings are shown to select by hand', async ({ page }) => {
    test.setTimeout(120_000);
    await setUp(page, { preview: true, clipboard: 'refuses' });
    await importPhotos(page);
    const section = await buildInformation(page);
    await section.getByRole('button', { name: 'Copy import timings' }).click();
    await expect(section.getByRole('status')).toHaveText('Could not copy. Select the timings below and copy them.');
    const shown = section.getByRole('textbox', { name: 'Import timings' });
    await expect(shown).toBeVisible();
    await expect(shown).toHaveValue(/photos: 3 picked, 3 added/);
  });
});

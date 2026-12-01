import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';

// Owner's report, 30 Nov: on a 45 MP Nikon NEF, zooming in showed the camera's embedded JPEG while the line under the
// photo said "From the sensor · Refining detail · 0%" for minutes. This drives the real V3 Edit with the CC0 Nikon Z 8
// lossless NEF (`node scripts/fetch-raw-samples.mjs --raw-gate`; never committed) and checks that the words under the
// photo move (what it waits for, then seconds developing / preparing) and end on full detail, timing each step.
// Skipped when the file is not there (CI without the samples).

const NEF = 'raw-samples/Nikon_Z8_raw_14_bit_lossless_compression.NEF';

test('Z 8 NEF: 100% full detail says what it is doing, moves, and completes', async ({ page }, testInfo) => {
  test.skip(!existsSync(NEF), `${NEF} not fetched`);
  test.skip(testInfo.project.name === 'phone', 'measured on the computer');
  test.setTimeout(15 * 60_000);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles(NEF);
  await expect(page.getByTestId('v3-tile')).toHaveCount(1, { timeout: 120_000 });
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 120_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  // The edit is developed from the sensor first (half size for the review picture), then shown exact.
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 6 * 60_000 });
  await expect(page.getByTestId('v3-source')).toContainText(/sensor/i);

  // Double-click: 100% of the pixels.
  const started = Date.now();
  await page.getByTestId('v3-edit').locator('.v3-frame').first().dblclick();
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');

  // Sample the words under the photo once a second until every visible tile of full detail has landed.
  const said: { s: number; word: string; screen: string }[] = [];
  const screen = page.getByTestId('v3-screen-word');
  for (;;) {
    const word = (await page.getByTestId('v3-render-state').textContent()) ?? '';
    const shown = (await screen.count()) ? ((await screen.textContent()) ?? '') : '';
    said.push({ s: Math.round((Date.now() - started) / 100) / 10, word, screen: shown });
    if ((await screen.count()) && (await screen.getAttribute('data-covered')) === 'yes') break;
    expect(word, 'never a frozen percentage').not.toMatch(/\b0%/);
    expect(await page.getByTestId('v3-detail-retry').count(), `full detail failed: ${word}`).toBe(0);
    expect(Date.now() - started, 'full detail within 10 min').toBeLessThan(10 * 60_000);
    await page.waitForTimeout(1_000);
  }
  const total = (Date.now() - started) / 1000;
  const words = [...new Set(said.map((s) => s.word))];
  testInfo.annotations.push({ type: 'detail-seconds', description: total.toFixed(1) });
  testInfo.annotations.push({ type: 'words', description: words.join(' | ') });
  console.log(JSON.stringify({ totalSeconds: total, samples: said }, null, 1));
  // It moved: at least one "… s" count was seen rising, or it was quick enough to need none.
  const seconds = said.map((s) => /(\d+) s\b/.exec(s.word)?.[1]).filter(Boolean).map(Number);
  if (total > 5) expect(Math.max(...seconds, 0)).toBeGreaterThan(0);
  // A RAW's full detail is from the sensor, and a high-density screen's enlargement is said (owner, 1 Dec).
  await expect(screen).toHaveText(/^On screen: sensor detail(, each pixel shown ×[\d.]+ by this screen)?$/);

  // Zoom out and in again: the full develop is kept where the device has room (Chromium reports 8 GB here or not).
  const memory = await page.evaluate(() => (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null);
  await page.getByTestId('v3-edit').locator('.v3-frame').first().dblclick();
  await expect(page.getByTestId('v3-zoom-level')).not.toHaveText('Zoom 100%');
  const again = Date.now();
  await page.getByTestId('v3-edit').locator('.v3-frame').first().dblclick();
  await expect(screen).toHaveAttribute('data-covered', 'yes', { timeout: 10 * 60_000 });
  const second = (Date.now() - again) / 1000;
  testInfo.annotations.push({ type: 'second-zoom-seconds', description: `${second.toFixed(1)} (deviceMemory ${memory})` });
  console.log(JSON.stringify({ secondZoomSeconds: second, deviceMemory: memory }));
  if (memory !== null && memory >= 8) expect(second).toBeLessThan(15);
});

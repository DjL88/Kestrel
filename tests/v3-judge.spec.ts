import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Edit best → "Send to Swipe to judge": one pack file in Swipe's cards format, downloaded, nothing uploaded; and Swipe's
// export read back into the Results table. Synthetic pictures only.

test('V3 sends its automatic edits to Swipe as one pack file, and reads Swipe\'s verdicts back', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const uploads: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') uploads.push(`${r.method()} ${r.url()}`); });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  const drawn = async (seed: number) => Buffer.from(await page.evaluate((s) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 320;
    const g = canvas.getContext('2d')!;
    const gradient = g.createLinearGradient(0, 0, 480, 320);
    gradient.addColorStop(0, `hsl(${s * 40}, 40%, 18%)`); gradient.addColorStop(1, `hsl(${s * 40 + 30}, 30%, 35%)`);
    g.fillStyle = gradient; g.fillRect(0, 0, 480, 320);
    g.fillStyle = '#c9a27a'; g.beginPath(); g.arc(240, 160, 60, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, seed), 'base64');
  await page.getByTestId('v3-add-input').setInputFiles([
    { name: 'DSC_0001.jpg', mimeType: 'image/jpeg', buffer: readFileSync('tests/fixtures/exif-photo.jpg') },
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: await drawn(1) },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: await drawn(4) },
  ]);
  await expect(page.getByTestId('v3-tile')).toHaveCount(3, { timeout: 60_000 });

  await page.getByRole('button', { name: /^Choose$/ }).first().click();
  // A tile shows before its photo is measured, and the Edit button offers only measured photos (it says how many):
  // wait until it offers all of them, or a slow run picks fewer.
  await page.getByRole('button', { name: /^Edit 3 picks?\b/ }).click({ timeout: 120_000 });
  // Edit's summary of all picks (and Send to Swipe) lives under the picks grid (G).
  await page.getByTestId('v3-picks-open').click();
  const send = page.getByRole('button', { name: 'Send to Swipe to judge' });
  await expect(send).toBeVisible({ timeout: 30_000 });
  // wait until nothing is still being edited
  await expect(page.locator('.v3-summary')).not.toContainText('Editing', { timeout: 180_000 });

  const [download] = await Promise.all([page.waitForEvent('download'), send.click()]);
  expect(download.suggestedFilename()).toMatch(/^inflight-v3-judge-\d{8}-\d{4}\.json$/);
  const pack = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(pack.format).toBe('inflight-swipe-cards/1');
  expect(pack.items.length).toBeGreaterThan(0);
  for (const it of pack.items) {
    expect(it.task).toBe('edit');
    expect(it.candidate.kind).toBe('before_after');
    expect(it.candidate.source).toBe('inflight-v3-auto');
    expect(pack.files[it.image]).toMatch(/^data:image\/jpeg;base64,/);
    expect(pack.files[it.candidate.before]).toMatch(/^data:image\/jpeg;base64,/);
  }
  expect(JSON.stringify(pack)).not.toContain('DSC_0001');
  await expect(page.locator('.v3-judge-status')).toContainText('Nothing was uploaded');

  // Swipe's export of one verdict per card, as Swipe writes it
  const header = { type: 'header', format: 'inflight-swipe/1', appVersion: '1.3.0', exportedAt: '2026-11-29T21:00:00.000Z', records: pack.items.length };
  const rows = pack.items.map((it: { item_id: string; candidate_id: string; candidate: Record<string, unknown> }, i: number) => ({
    type: 'verdict', id: `r_${i}`, ts: `2026-11-29T20:00:0${i}.000Z`, mode: 'edit', task: 'edit', item_id: it.item_id,
    candidate: { candidate_id: it.candidate_id, ...it.candidate }, verdict: i === 0 ? 'good' : 'too_strong',
  }));
  const jsonl = [header, ...rows].map((r) => JSON.stringify(r)).join('\n') + '\n';
  await page.locator('.v3-judge input[type=file]').setInputFiles({ name: 'inflight-swipe-20261129-210000.jsonl', mimeType: 'text/plain', buffer: Buffer.from(jsonl) });
  const table = page.locator('.v3-judge-results table');
  await expect(table).toBeVisible();
  await expect(table.locator('caption')).toContainText(`Your verdicts on ${pack.items.length} edits`);
  await expect(table.getByRole('rowheader', { name: 'All edits' })).toBeVisible();

  // a broken export is refused whole, and the table goes
  await page.locator('.v3-judge input[type=file]').setInputFiles({ name: 'bad.jsonl', mimeType: 'text/plain', buffer: Buffer.from(jsonl + '{oops\n') });
  await expect(page.locator('.v3-judge-status')).toContainText('could not be read');
  await expect(table).toHaveCount(0);

  expect(uploads, 'nothing is sent anywhere').toEqual([]);
  expect(errors, 'no uncaught page errors').toEqual([]);
});

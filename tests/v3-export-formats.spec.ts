import { expect, test, type Download } from '@playwright/test';
import { readFileSync } from 'node:fs';

// InFlight V3 Export: several ready-to-post formats of one photo in one go. A synthetic photo drawn in the page goes
// through Add → Choose → Edit best → Export with three formats ticked; every download is captured by Playwright into
// its own output folder (never an owner folder) and checked: one file per format, sensible names, the right shapes,
// never enlarged, and each file's framing said in words on the screen.

/** Width and height from a JPEG's start-of-frame marker. */
function jpegSize(bytes: Buffer): { width: number; height: number } {
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) { at += 1; continue; }
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + length;
  }
  throw new Error('no JPEG frame');
}

test('V3 exports the whole picture, a 4:5 post and a 9:16 story of one photo in one go', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const downloads: Download[] = [];
  page.on('download', (download) => downloads.push(download));

  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  // 1500 × 1000, a soft background and a sharp, textured dark subject on the right third.
  const drawn = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1500; canvas.height = 1000;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, 1000);
    sky.addColorStop(0, '#6f8fb3'); sky.addColorStop(1, '#c9d6e3');
    g.fillStyle = sky; g.fillRect(0, 0, 1500, 1000);
    for (let y = 380; y < 620; y += 6) for (let x = 940; x < 1120; x += 6) {
      g.fillStyle = (x + y) % 12 === 0 ? '#101010' : '#f0e6d0';
      g.fillRect(x, y, 6, 6);
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles([{ name: 'SYNTH_0001.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(drawn, 'base64') }]);
  await expect(page.getByTestId('v3-tile').first()).toBeVisible({ timeout: 60_000 });

  // Choose → Edit best: the pick is made and edited.
  await page.getByRole('button', { name: /^Edit my best/ }).click({ timeout: 60_000 });
  await expect(page.getByText(/^(Ready|Left as shot)$/).first()).toBeVisible({ timeout: 120_000 });

  // Export: whole picture (ticked by default), plus a 4:5 post and a story.
  await page.getByRole('button', { name: /^Export$/ }).first().click();
  const formats = page.getByTestId('v3-export-formats');
  await expect(formats.getByLabel(/Whole picture, full size/)).toBeChecked();
  await formats.getByLabel(/Instagram post, 4:5/).check();
  await formats.getByLabel(/Story or reel, 9:16/).check();
  await expect(page.getByText('3 files in all')).toBeVisible();
  await page.getByRole('button', { name: /^Export 1 photo$/ }).click();

  const saved = page.getByTestId('v3-export-files');
  await expect(saved.getByRole('listitem')).toHaveCount(3, { timeout: 120_000 });
  await expect(page.getByText(/^Done\. Exported: 1\.$/).first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => downloads.length, { timeout: 15_000 }).toBe(3);

  const names = downloads.map((download) => download.suggestedFilename());
  expect(names).toEqual(['SYNTH_0001-inflight.jpg', 'SYNTH_0001-inflight-4x5.jpg', 'SYNTH_0001-inflight-9x16.jpg']);

  const sizes: Record<string, { width: number; height: number }> = {};
  for (const download of downloads) {
    const path = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(path);
    sizes[download.suggestedFilename()] = jpegSize(readFileSync(path));
  }
  expect(sizes['SYNTH_0001-inflight.jpg']).toEqual({ width: 1500, height: 1000 });

  // A shaped file is its shape and never larger than the photo allows; or, when the subject would not fit, the whole
  // picture — and the screen then says so.
  const fitText = await saved.innerText();
  for (const [name, aspect, most] of [['SYNTH_0001-inflight-4x5.jpg', 4 / 5, [1080, 1350]], ['SYNTH_0001-inflight-9x16.jpg', 9 / 16, [1080, 1920]]] as const) {
    const { width, height } = sizes[name];
    expect(width).toBeLessThanOrEqual(most[0]);
    expect(height).toBeLessThanOrEqual(Math.min(most[1], 1000));
    if (Math.abs(width / height - 1.5) < 0.01) expect(fitText).toContain('Whole picture kept');
    else expect(Math.abs(width / height - aspect)).toBeLessThan(0.01);
  }
  // Every file's framing is in words.
  expect(fitText).toMatch(/Whole picture/);
  expect(fitText).toMatch(/Cropped round the subject|No subject found|Whole picture kept/);
  expect(errors, 'no uncaught page errors').toEqual([]);
});

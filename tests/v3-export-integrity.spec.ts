import { openMaskAdd } from './v3-edit-helpers';
import { createHash } from 'node:crypto';
import { closeSaveSettings, expectExportReady, openSaveSettings } from './v3-share-helpers';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Download, type Page } from '@playwright/test';
import exifr from 'exifr';
import { readColourTag } from '../src/core/iccEmbed';

/**
 * ROADMAP P0.6, full-resolution export integrity, on a real camera RAW in V3 (opt-in: the CC0 Nikon Z 8 lossless NEF from
 * raw.pixls.us, fetched by `node scripts/fetch-raw-samples.mjs --raw-gate` into ./raw-samples; never committed).
 *   (a) the exported JPEG and 16-bit TIFF are the full size (8256 × 5504), and a 4:5 frame exports at exactly the size the
 *       Frame tool showed;
 *   (b) an Oval mask's change is in the export where it is on screen (the export, shrunk, against the editor's picture);
 *   (c) the colour tag: an embedded sRGB ICC profile; no camera EXIF unless "Include camera details" is on, and then the
 *       original's own (camera, exposure, capture time as written, Orientation 1, never GPS);
 *   (d) a save stopped as it starts leaves no half-written file and an honest receipt;
 *   (e) the original's SHA-256 is the same afterwards.
 * Every number is printed ([export-integrity]) for the report.
 */
const NEF = join(process.cwd(), 'raw-samples', 'Nikon_Z8_raw_14_bit_lossless_compression.NEF');
const FULL = { width: 8256, height: 5504 };
const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const log = (line: string) => console.log(`[export-integrity] ${line}`);

/** Width and height from a JPEG's frame header. */
function jpegSize(bytes: Buffer): { width: number; height: number } {
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    const length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + length;
  }
  throw new Error('no JPEG frame header');
}

/** Whether a JPEG carries an EXIF block (APP1 "Exif"). */
function jpegHasExif(bytes: Buffer): boolean {
  let at = 2;
  while (at + 4 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xda) break;
    const length = bytes.readUInt16BE(at + 2);
    if (marker === 0xe1 && bytes.subarray(at + 4, at + 10).toString('latin1') === 'Exif\0\0') return true;
    at += 2 + length;
  }
  return false;
}

/** Width, height, bits per sample and whether an ICC profile (tag 34675) is embedded, from a TIFF's first IFD. */
function tiffFacts(bytes: Buffer): { width: number; height: number; bits: number[]; icc: Buffer | null } {
  const le = bytes.toString('latin1', 0, 2) === 'II';
  const u16 = (o: number) => (le ? bytes.readUInt16LE(o) : bytes.readUInt16BE(o));
  const u32 = (o: number) => (le ? bytes.readUInt32LE(o) : bytes.readUInt32BE(o));
  const ifd = u32(4);
  const n = u16(ifd);
  const facts = { width: 0, height: 0, bits: [] as number[], icc: null as Buffer | null };
  for (let i = 0; i < n; i += 1) {
    const e = ifd + 2 + i * 12;
    const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
    const value = type === 3 && count === 1 ? u16(e + 8) : u32(e + 8);
    if (tag === 256) facts.width = value;
    if (tag === 257) facts.height = value;
    if (tag === 258) facts.bits = count === 1 ? [u16(e + 8)] : Array.from({ length: count }, (_, k) => u16(value + k * 2));
    if (tag === 34675) facts.icc = bytes.subarray(value, value + count);
  }
  return facts;
}

// No click waits for ever: a missing or switched-off control fails within two minutes and names itself.
test.use({ actionTimeout: 120_000 });

/** Keep the editor's picture as it is now, 640 px wide, in the page (its blob URL is let go when the next one comes). */
const keepShown = (page: Page, key: string) => page.evaluate(async (name) => {
  const img = document.querySelector('img[data-testid="v3-edit-image"]') as HTMLImageElement;
  await img.decode().catch(() => {});
  const W = 640, H = Math.round((W * img.naturalHeight) / img.naturalWidth);
  const canvas = new OffscreenCanvas(W, H);
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, W, H);
  (window as unknown as Record<string, unknown>)[name] = { H, data: g.getImageData(0, 0, W, H).data };
}, key);

/** Wait until the editor's picture holds still for 3 s (an exact picture can be followed by one more refinement). */
async function settled(page: Page): Promise<number> {
  const img = page.getByTestId('v3-edit-image');
  let last = await img.getAttribute('src');
  let since = Date.now(), changes = 0;
  const start = Date.now();
  while (Date.now() - since < 3_000) {
    if (Date.now() - start > 180_000) throw new Error('the picture never settled');
    await page.waitForTimeout(250);
    const now = await img.getAttribute('src');
    if (now !== last) { last = now; since = Date.now(); changes += 1; }
  }
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact');
  return changes;
}

const place = (page: Page) => page.locator('.v3-shell').getAttribute('data-place');
const tab = async (page: Page, name: string) => {
  const t = page.getByRole('tab', { name: new RegExp(`^${name}`) });
  await t.click();
  await expect(t).toHaveAttribute('aria-selected', 'true');
};

async function toShare(page: Page) {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
  await expect.poll(() => place(page)).toBe('share');
  await expectExportReady(page, 1, 600_000);
}

async function toEdit(page: Page) {
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Edit/ }).click();
  await expect.poll(() => place(page)).toBe('edit');
}

/** Save this photo full size as `file` and return the file's bytes. */
async function save(page: Page, file: 'JPEG' | 'TIFF'): Promise<{ bytes: Buffer; name: string }> {
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click({ timeout: 60_000 });
  // The buttons read "JPEG" and "16-bit TIFF".
  await page.getByRole('radio', { name: file === 'JPEG' ? 'JPEG' : /TIFF/ }).click({ timeout: 60_000 });
  await closeSaveSettings(page);
  const button = page.getByTestId('v3-share-save');
  const enabled = await button.isEnabled({ timeout: 1_000 }).catch(() => false)
    || await expect(button).toBeEnabled({ timeout: 300_000 }).then(() => true, () => false);
  if (!enabled) {
    await page.screenshot({ path: test.info().outputPath('save-disabled.png') });
    throw new Error(`Save stayed off: "${(await page.locator('.v3-share-save').textContent())?.replace(/\s+/g, ' ').slice(0, 300)}"`);
  }
  const download = page.waitForEvent('download', { timeout: 900_000 });
  await button.click();
  // While it saves, say what the screen says each minute (a stall is then visible in the log, not a silent wait).
  let waiting = true;
  void download.finally(() => { waiting = false; }).catch(() => {});
  void (async () => {
    for (let minute = 1; waiting && minute <= 15; minute += 1) {
      await page.waitForTimeout(60_000).catch(() => {});
      if (!waiting) break;
      const words = await page.locator('.v3-share-save').textContent().catch(() => '');
      const jobs = await page.getByTestId('v3-jobs-button').textContent().catch(() => '');
      log(`${file} save, minute ${minute}: "${words?.replace(/\s+/g, ' ').slice(0, 200)}" | jobs "${jobs?.replace(/\s+/g, ' ')}"`);
      if (minute === 3) await page.screenshot({ path: test.info().outputPath(`${file}-saving.png`) }).catch(() => {});
    }
  })();
  const got: Download = await download;
  return { bytes: readFileSync(await got.path()), name: got.suggestedFilename() };
}

test('V3 full-resolution export integrity on a real Z 8 NEF (P0.6)', async ({ page }, info) => {
  test.skip(!existsSync(NEF), 'raw-samples/Nikon_Z8_raw_14_bit_lossless_compression.NEF is not here (node scripts/fetch-raw-samples.mjs --raw-gate)');
  test.skip(info.project.name !== 'desktop', 'one run is enough');
  test.setTimeout(3_600_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const before = sha(NEF);
  log(`original sha256 ${before}`);

  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles(NEF);
  await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 300_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 300_000 });

  // (a) + (c): JPEG, full size, sRGB, no EXIF.
  await toShare(page);
  const jpeg = await save(page, 'JPEG');
  const jsize = jpegSize(jpeg.bytes);
  const jtag = readColourTag(new Uint8Array(jpeg.bytes));
  log(`JPEG ${jpeg.name}: ${jsize.width}×${jsize.height}, ${jpeg.bytes.length} bytes, colour tag ${jtag.kind}${jtag.kind === 'icc' ? ` "${jtag.description}"` : ''}, EXIF ${jpegHasExif(jpeg.bytes) ? 'present' : 'none'}`);
  expect(jsize).toEqual(FULL);
  expect(jtag.kind, 'the JPEG says it is sRGB').toBe('icc');
  expect(jtag.kind === 'icc' && /sRGB/i.test(jtag.description ?? '')).toBe(true);
  expect(jpegHasExif(jpeg.bytes), 'no camera EXIF without an opt-in').toBe(false);

  // (c) camera details only when opted in: the same save with "Include camera details" carries the original's own EXIF.
  await openSaveSettings(page);
  const details = page.getByTestId('v3-share-camera-details');
  await expect(details, 'off unless the person turns it on').not.toBeChecked();
  await details.check();
  await closeSaveSettings(page);
  const withDetails = await save(page, 'JPEG');
  await openSaveSettings(page);
  await details.uncheck();
  await closeSaveSettings(page);
  const nef = await exifr.parse(NEF, { tiff: true, exif: true, translateValues: false, reviveValues: false });
  const got = await exifr.parse(withDetails.bytes, { tiff: true, exif: true, gps: true, translateValues: false, reviveValues: false });
  log(`JPEG with camera details: Model "${got?.Model}", lens "${got?.LensModel}", ${got?.ExposureTime} s f/${got?.FNumber} ISO ${got?.ISO} ${got?.FocalLength} mm, taken ${got?.DateTimeOriginal}${got?.OffsetTimeOriginal ? ` ${got.OffsetTimeOriginal}` : ''} (NEF says ${nef?.DateTimeOriginal}), Orientation ${got?.Orientation}, GPS ${got?.GPSLatitude === undefined ? 'none' : 'PRESENT'}, ICC ${readColourTag(new Uint8Array(withDetails.bytes)).kind}`);
  expect(jpegSize(withDetails.bytes)).toEqual(FULL);
  expect(got?.Model).toContain('Z 8');
  expect(got?.DateTimeOriginal, 'the capture time exactly as the camera wrote it').toBe(nef?.DateTimeOriginal);
  expect(got?.ISO).toBe(nef?.ISO);
  expect(got?.ExposureTime).toBeCloseTo(nef?.ExposureTime, 6);
  expect(got?.Orientation).toBe(1);
  expect(got?.GPSLatitude, 'never where it was taken').toBeUndefined();
  expect(readColourTag(new Uint8Array(withDetails.bytes)).kind).toBe('icc');

  // (a) + (c): 16-bit TIFF, full size, ICC embedded.
  const tiff = await save(page, 'TIFF');
  const t = tiffFacts(tiff.bytes);
  const tdesc = t.icc ? (readColourTag(new Uint8Array(jpegWithIcc(t.icc))) as { description?: string | null }).description : null;
  log(`TIFF ${tiff.name}: ${t.width}×${t.height}, bits ${t.bits.join('/')}, ICC ${t.icc ? `${t.icc.length} bytes "${tdesc}"` : 'none'}, ${tiff.bytes.length} bytes`);
  expect({ width: t.width, height: t.height }).toEqual(FULL);
  expect(t.bits.every((b) => b === 16)).toBe(true);
  expect(t.icc && /sRGB/i.test(tdesc ?? '')).toBe(true);

  // (b) mask: an Oval mask, +1 stop; the export shrunk matches the editor's picture, inside the mask's box too.
  await toEdit(page);
  const shownBefore = await page.getByTestId('v3-edit-image').getAttribute('src');
  // The baseline is the exact picture, not a draft shown while it renders.
  const state = page.getByTestId('v3-render-state');
  await expect(state).toHaveAttribute('data-render', 'exact', { timeout: 300_000 });
  await expect(state).toHaveAttribute('data-draft', 'no');
  await settled(page);
  const seqBefore = Number(await state.getAttribute('data-seq'));
  await keepShown(page, '__unmasked');
  // The export's own baseline, saved now (not the first JPEG minutes ago: the edit may have been refined since).
  await toShare(page);
  const unmaskedExport = await save(page, 'JPEG');
  log(`mask: the first JPEG and one saved now, unmasked, are ${jpeg.bytes.equals(unmaskedExport.bytes) ? 'byte-identical' : `different files (${jpeg.bytes.length} vs ${unmaskedExport.bytes.length} bytes)`}`);
  await toEdit(page);
  await expect(state).toHaveAttribute('data-render', 'exact', { timeout: 300_000 });
  log('mask: opening Masks, adding an Oval');
  await tab(page, 'Masks');
  // An Oval mask: it needs no subject finder, which this build honestly does not offer on this photo ("Not sure where
  // the subject is"), so the check does not depend on a model being present.
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  const exposure = page.getByTestId('v3-mask-detail').getByRole('slider', { name: /^Exposure/ });
  await exposure.focus();
  await page.keyboard.press('End'); // the most it lifts, so the change stands well above JPEG noise
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  log(`mask: Oval exposure set to ${await exposure.inputValue()}`);
  await expect.poll(async () => page.getByTestId('v3-edit-image').getAttribute('src'), { timeout: 120_000 }).not.toBe(shownBefore);
  // A newer exact picture than the baseline's, with no draft over it, and settled (the same picture a second later).
  await expect.poll(async () => Number(await state.getAttribute('data-seq')), { timeout: 300_000 }).toBeGreaterThan(seqBefore);
  await expect(state).toHaveAttribute('data-render', 'exact', { timeout: 300_000 });
  await expect(state).toHaveAttribute('data-draft', 'no');
  const changes = await settled(page);
  log(`mask: the picture settled after ${changes} more update(s)`);
  await keepShown(page, '__shown');
  await toShare(page);
  const masked = await save(page, 'JPEG');
  // What the mask changed on screen against what it changed in the export (the export before the mask is the first
  // JPEG): the preview's own small difference from the full-size file cancels out, so only the mask's placing counts.
  const parity = await page.evaluate(async ({ after, before }) => {
    const W = 640;
    const pixels = async (b64: string) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));
      const H = Math.round((W * bitmap.height) / bitmap.width);
      const canvas = new OffscreenCanvas(W, H);
      const g = canvas.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(bitmap, 0, 0, W, H);
      return { H, data: g.getImageData(0, 0, W, H).data };
    };
    type Kept = { H: number; data: Uint8ClampedArray };
    const kept = window as unknown as Record<string, Kept>;
    const screenAfter = kept.__shown, screenBefore = kept.__unmasked;
    const exportAfter = await pixels(after), exportBefore = await pixels(before);
    const H = Math.min(screenAfter.H, exportAfter.H);
    const luma = (d: Uint8ClampedArray, i: number) => (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
    // Compared over 8 × 8 blocks: the on-screen preview differs from render to render by fine texture everywhere (seen in
    // the saved change pictures), which is not where the mask is; block means keep the mask's shape and strength.
    const B = 8, BW = Math.floor(W / B), BH = Math.floor(H / B);
    const blockChange = (after: Uint8ClampedArray, before: Uint8ClampedArray) => {
      const out = new Float32Array(BW * BH);
      for (let by = 0; by < BH; by += 1) for (let bx = 0; bx < BW; bx += 1) {
        let sum = 0;
        for (let y = by * B; y < by * B + B; y += 1) for (let x = bx * B; x < bx * B + B; x += 1) sum += luma(after, y * W + x) - luma(before, y * W + x);
        out[by * BW + bx] = sum / (B * B);
      }
      return out;
    };
    const screenChange = blockChange(screenAfter.data, screenBefore.data);
    const exportChange = blockChange(exportAfter.data, exportBefore.data);
    let outsideScreen = 0, outsideExport = 0;
    let inside = 0, sumScreen = 0, sumExport = 0, sumGap = 0, outsideGap = 0, outside = 0, agree = 0;
    for (let i = 0; i < BW * BH; i += 1) {
      const onScreen = screenChange[i], inExport = exportChange[i];
      if (onScreen > 8) {
        inside += 1; sumScreen += onScreen; sumExport += inExport; sumGap += Math.abs(onScreen - inExport);
        if (inExport > 4) agree += 1;
      } else { outside += 1; outsideGap += Math.abs(inExport - onScreen); outsideScreen += Math.abs(onScreen); outsideExport += Math.abs(inExport); }
    }
    // The four pictures and the two differences, as PNGs, for a person to look at when parity fails.
    const png = async (data: Uint8ClampedArray) => {
      const canvas = new OffscreenCanvas(W, H);
      canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data.subarray(0, W * H * 4)), W, H), 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let text = ''; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    };
    const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      const out = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < W * H; i += 1) { const d = 128 + 4 * (luma(a, i) - luma(b, i)); out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = d; out[i * 4 + 3] = 255; }
      return out;
    };
    const pictures: Record<string, string> = {
      'screen-before': await png(screenBefore.data), 'screen-after': await png(screenAfter.data),
      'export-before': await png(exportBefore.data), 'export-after': await png(exportAfter.data),
      'screen-change': await png(difference(screenAfter.data, screenBefore.data)), 'export-change': await png(difference(exportAfter.data, exportBefore.data)),
    };
    return {
      pictures,
      size: [BW, BH], share: inside / (BW * BH), screenLift: inside ? sumScreen / inside : 0, exportLift: inside ? sumExport / inside : 0,
      gapInside: inside ? sumGap / inside : 0, gapOutside: outside ? outsideGap / outside : 0, screenOutside: outside ? outsideScreen / outside : 0, exportOutside: outside ? outsideExport / outside : 0, agree: inside ? agree / inside : 0,
    };
  }, { after: masked.bytes.toString('base64'), before: unmaskedExport.bytes.toString('base64') });
  for (const [name, b64] of Object.entries(parity.pictures)) writeFileSync(test.info().outputPath(`mask-${name}.png`), Buffer.from(b64, 'base64'));
  log(`mask pictures in ${test.info().outputDir}`);
  log(`mask parity over ${parity.size.join('×')} blocks of 8 px (from 640 px wide): the Oval lifted ${Math.round(parity.share * 100)}% of the picture by ${parity.screenLift.toFixed(1)} levels on screen and ${parity.exportLift.toFixed(1)} in the export; ${Math.round(parity.agree * 100)}% of those pixels lifted in the export too; mean gap ${parity.gapInside.toFixed(2)} inside, ${parity.gapOutside.toFixed(2)} outside (outside, the screen moved ${parity.screenOutside.toFixed(2)} and the export ${parity.exportOutside.toFixed(2)})`);
  expect(parity.share, 'the mask changed a real part of the picture').toBeGreaterThan(0.02);
  expect(parity.screenLift).toBeGreaterThan(15);
  expect(parity.agree, 'where the screen lifted, the export lifted').toBeGreaterThan(0.95);
  expect(Math.abs(parity.exportLift - parity.screenLift) / parity.screenLift, 'the same strength').toBeLessThan(0.15);
  expect(parity.gapOutside, 'nothing changed outside the mask in the export').toBeLessThan(2);

  // (a) crop: a 4:5 frame exports at exactly the size the Frame tool showed.
  await toEdit(page);
  log('crop: opening Frame');
  await tab(page, 'Frame');
  await page.getByTestId('v3-frame-r45').click();
  const result = (await page.getByTestId('v3-frame-result').textContent())!;
  await page.getByTestId('v3-frame-done').click();
  const [fw, fh] = result.replace(/[^0-9×]/g, '').split('×').map(Number);
  await toShare(page);
  const cropped = await save(page, 'JPEG');
  const csize = jpegSize(cropped.bytes);
  log(`4:5 frame: Frame tool said "${result.trim()}", export ${csize.width}×${csize.height}`);
  expect(csize).toEqual({ width: fw, height: fh });

  log('stop: starting a save to stop');
  // (d) a save stopped as it starts: no file, and the receipt says so.
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  await openSaveSettings(page);
  await page.getByRole('radio', { name: 'This photo' }).click({ timeout: 60_000 });
  await page.getByRole('radio', { name: 'JPEG' }).click({ timeout: 60_000 });
  await closeSaveSettings(page);
  await page.getByTestId('v3-share-save').click();
  const stop = page.getByTestId('v3-job-stop').first();
  // Jobs opens from the rail where it is shown, else from the Jobs bar's own toggle (the layout moves it; #2156). While a
  // job runs the rail button shows a live percentage, so it is never "stable" to Playwright; the press is sent straight.
  const rail = page.getByTestId('v3-jobs-button');
  if (await rail.isVisible()) await rail.click({ force: true });
  else await page.getByTestId('v3-jobs-toggle').click({ force: true });
  await stop.click({ timeout: 30_000, force: true });
  // Stop asks once, in the row.
  await page.getByTestId('v3-job-stop-yes').first().click({ timeout: 30_000, force: true });
  const done = page.getByTestId('v3-jobs-done').first();
  if ((await done.getAttribute('open')) === null) await done.locator(':scope > summary').click();
  const card = done.getByTestId('v3-receipt').filter({ has: page.locator('.v3-receipt-title', { hasText: /^Export/ }) }).first();
  await expect(card).toContainText(/stopped/i, { timeout: 300_000 });
  await page.waitForTimeout(5_000);
  log(`stopped save: receipt "${(await card.textContent())?.replace(/\s+/g, ' ').slice(0, 140)}", files after stop ${downloads}`);
  expect(downloads, 'no file after Stop').toBe(0);

  // (e) the original is untouched.
  const after = sha(NEF);
  log(`original sha256 after: ${after} (${after === before ? 'unchanged' : 'CHANGED'})`);
  expect(after).toBe(before);
  expect(errors).toEqual([]);
});

/** An ICC profile wrapped as a JPEG APP2 segment, so readColourTag can name it. */
function jpegWithIcc(profile: Buffer): Buffer {
  const id = Buffer.from('ICC_PROFILE\0', 'latin1');
  const body = Buffer.concat([id, Buffer.from([1, 1]), profile]);
  const seg = Buffer.alloc(4);
  seg.writeUInt16BE(0xffe2, 0); seg.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg, body, Buffer.from([0xff, 0xda])]);
}

import { openMaskAdd } from './v3-edit-helpers';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { openV3Settings } from './v3-menu-helpers';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Opt-in proof that V3 Edit › Masks uses the real SAM 2.1 hiera-tiny pack (src/core/optionalModels.ts SAM21_TINY):
 * the one-click Subject from the pipeline's outline, and Tap an area answered by the decoder on the kept encoder
 * reading, refined by our own classical steps (src/core/tapMaskRefine.ts). Skipped unless KESTREL_SAM_PROOF=1, so CI
 * (which has no weights) stays green. Nothing here is committed: the model files and the photos are read from folders
 * given at run time.
 *
 * To run (see the PR for the measured results):
 *   1. Fetch the four pinned SAM 2.1 files (SHA-256 as in optionalModels.ts) into $KESTREL_SAM_MODELS_DIR, named
 *      sam21-hiera-tiny-{encoder-int8,decoder}.onnx{,_data}.
 *   2. Put CC0/PD photos named bird.jpg, mammal.jpg, aircraft.jpg in $KESTREL_SAM_PHOTOS_DIR.
 *      Optionally also the pinned RF-DETR Nano (rfdetr-nano-fp16.onnx) and SigLIP 2 (siglip2-base-p16-224-vision-int8.onnx)
 *      files: with them the pipeline finds a subject box, so the one-click Subject is SAM 2.1's outline.
 *   3. Build and serve a preview that offers the packs in a plain browser:
 *        VITE_V3_PACKS_ANY_DEVICE=1 VITE_OPTIONAL_MODEL_HOST=/models/ \
 *        npm run build && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
 *   4. (KESTREL_SAM_WAIT_READY=1 to open Edit only once the photo is "Ready to edit", see below.) KESTREL_SAM_PROOF=1 KESTREL_SAM_MODELS_DIR=… KESTREL_SAM_PHOTOS_DIR=… npx playwright test tests/v3-sam-mask.spec.ts --project=desktop
 * The model files are served to the page by this spec (page.route), as the pack's own download would fetch them; the
 * app checks each file's SHA-256 on arrival and on every read. Every request that is not to the local preview is
 * refused and counted (it must stay 0: no upload, no cloud).
 */
const MODELS = process.env.KESTREL_SAM_MODELS_DIR ?? '';
const PHOTOS = process.env.KESTREL_SAM_PHOTOS_DIR ?? '';
test.skip(!process.env.KESTREL_SAM_PROOF || !existsSync(join(MODELS, 'sam21-hiera-tiny-encoder-int8.onnx_data')),
  'Set KESTREL_SAM_PROOF=1 with KESTREL_SAM_MODELS_DIR (the pinned SAM 2.1 files) and KESTREL_SAM_PHOTOS_DIR to run this.');
test.setTimeout(600_000);
test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'Mouse taps on the desktop canvas.'); });

type Box = { x: number; y: number; w: number; h: number };
/**
 * Hand-drawn boxes round each subject (fractions of the photo) and the taps a person would make: the first on the
 * subject's body, then more to add parts the model left out (an airliner's wings) or take a part away (a heron's legs).
 */
type Tap = { x: number; y: number; add: boolean };
const CASES: { file: string; kind: string; box: Box; taps: Tap[] }[] = [
  { file: 'bird.jpg', kind: 'bird (black-crowned night heron)', box: { x: 0.22, y: 0.13, w: 0.52, h: 0.68 },
    taps: [{ x: 0.5, y: 0.45, add: true }, { x: 0.53, y: 0.72, add: false }] },
  { file: 'mammal.jpg', kind: 'mammal (roe deer)', box: { x: 0.30, y: 0.27, w: 0.27, h: 0.19 }, taps: [{ x: 0.47, y: 0.37, add: true }] },
  { file: 'aircraft.jpg', kind: 'aircraft (airliner from below)', box: { x: 0.09, y: 0.0, w: 0.85, h: 0.96 },
    taps: [{ x: 0.6, y: 0.5, add: true }, { x: 0.55, y: 0.25, add: true }, { x: 0.53, y: 0.75, add: true }] },
];

async function serveModels(page: Page) {
  const external: string[] = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') { external.push(url.href); return route.abort(); }
    const name = url.pathname.match(/^\/models\/([a-z0-9.-]+\.onnx(?:_data)?)$/)?.[1];
    if (!name || !existsSync(join(MODELS, name))) return route.fallback();
    return route.fulfill({ status: 200, body: readFileSync(join(MODELS, name)), contentType: 'application/octet-stream' });
  });
  return external;
}

/**
 * Install, through Settings › Models, the SAM 2.1 pack and every other V3 pack whose files are in the models folder
 * (SigLIP 2 labels and RF-DETR boxes give the pipeline a subject box, which the one-click Subject's SAM outline needs).
 */
const PACK_FILES: Record<string, string> = {
  subjectOutline: 'sam21-hiera-tiny-encoder-int8.onnx_data',
  subjectBoxes: 'rfdetr-nano-fp16.onnx',
  subjectLabels: 'siglip2-base-p16-224-vision-int8.onnx',
};
async function downloadPacks(page: Page) {
  await openV3Settings(page);
  const installed: Record<string, number> = {};
  for (const [role, file] of Object.entries(PACK_FILES)) {
    if (!existsSync(join(MODELS, file))) continue;
    const row = page.getByTestId(`v3-pack-${role}`).first();
    await expect(row).toBeVisible();
    const started = Date.now();
    await row.getByTestId(`v3-pack-download-${role}`).click();
    await expect(row).toContainText('Remove', { timeout: 300_000 });
    installed[role] = Date.now() - started;
  }
  await page.keyboard.press('Escape');
  return installed;
}

/** The grey mask view's pixels (value = mask strength): bounding box, coverage, share inside the hand box, box IoU. */
async function maskStats(page: Page, hand: Box) {
  return page.getByTestId('v3-mask-overlay').evaluate((canvas: HTMLCanvasElement, box) => {
    const { width, height } = canvas;
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    let n = 0, inBox = 0, x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4] < 128) continue;
      n += 1;
      const fx = (x + 0.5) / width, fy = (y + 0.5) / height;
      if (fx >= box.x && fx <= box.x + box.w && fy >= box.y && fy <= box.y + box.h) inBox += 1;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    if (!n) return { coverage: 0, insideHandBox: 0, boxIou: 0, bbox: null };
    const bbox = { x: x0 / width, y: y0 / height, w: (x1 - x0 + 1) / width, h: (y1 - y0 + 1) / height };
    const ix = Math.max(0, Math.min(bbox.x + bbox.w, box.x + box.w) - Math.max(bbox.x, box.x));
    const iy = Math.max(0, Math.min(bbox.y + bbox.h, box.y + box.h) - Math.max(bbox.y, box.y));
    const inter = ix * iy, union = bbox.w * bbox.h + box.w * box.h - inter;
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return { coverage: r(n / (width * height)), insideHandBox: r(inBox / n), boxIou: r(inter / union), bbox: { x: r(bbox.x), y: r(bbox.y), w: r(bbox.w), h: r(bbox.h) } };
  }, hand);
}

const measures = (page: Page, name: string) => page.evaluate((n) => performance.getEntriesByName(n).map((e) => Math.round(e.duration)), name);

const results: Record<string, unknown>[] = [];
test.afterAll(() => {
  if (!results.length) return;
  const out = process.env.KESTREL_SAM_PROOF_OUT;
  if (out) writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
});

for (const sample of CASES) {
  test(`SAM 2.1 masks on a real photo: ${sample.kind}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const external = await serveModels(page);
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 60_000 });
    const downloadMs = await downloadPacks(page);

    await page.getByTestId('v3-add-input').setInputFiles(join(PHOTOS, sample.file));
    await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
    // Edit waits at most 4 s for the pipeline's SAM 2.1 outline (engine.ts OUTLINE_WAIT_MS) and the browser encoder takes
    // about 13 s, so the one-click Subject is SAM's only when Edit opens after the photo says "Ready to edit".
    if (process.env.KESTREL_SAM_WAIT_READY) {
      await expect(page.locator('[data-testid="v3-ready-badge"][data-ready="ready"]').first()).toBeVisible({ timeout: 300_000 });
    }
    await page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 180_000 });
    await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 180_000 });
    const sheet = page.getByTestId('v3-edit-sheet');
    if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') await sheet.getByRole('tab', { name: /^Auto/ }).click();
    await page.getByRole('tab', { name: /^Masks/ }).click();
    await page.getByTestId('v3-mask-style').selectOption('grey');

    // One-click Subject: what drew it is recorded and said.
    const subjectButton = page.getByTestId('v3-mask-add-subject');
    let subject: Record<string, unknown> = { offered: false };
    if (await subjectButton.isEnabled()) {
      await openMaskAdd(page);
      await subjectButton.click();
      const drawnBy = await page.getByTestId('v3-mask-drawn-by').getAttribute('data-drawn-by');
      subject = { offered: true, drawnBy, said: await page.getByTestId('v3-mask-drawn-by').textContent(), ...(await maskStats(page, sample.box)) };
    } else {
      subject.refused = await page.getByTestId('v3-mask-subject-refused').textContent().catch(() => null);
    }

    // Tap an area: the photo is read once when it is turned on, then each tap runs only the decoder.
    await openMaskAdd(page);
    await page.getByTestId('v3-mask-add-tap').click();
    await expect.poll(async () => (await measures(page, 'v3-tap-read')).length, { timeout: 300_000 }).toBe(1);
    await expect(page.getByTestId('v3-mask-hint')).toHaveText('Tap to add. Alt-click or long-press to take away.');
    const canvas = page.getByTestId('v3-edit-canvas');
    const img = canvas.locator('img').first();
    const area = (await img.count()) ? (await img.boundingBox())! : (await canvas.boundingBox())!;
    const rowsBefore = await page.getByTestId('v3-mask-row').count();
    const taps: Record<string, unknown>[] = [];
    for (const [n, tap] of sample.taps.entries()) {
      const t = Date.now();
      if (!tap.add) await page.keyboard.down('Alt');
      await page.mouse.click(area.x + area.width * tap.x, area.y + area.height * tap.y);
      if (!tap.add) await page.keyboard.up('Alt');
      await expect.poll(async () => (await measures(page, 'v3-tap-refine')).length, { timeout: 60_000 }).toBe(n + 1);
      await expect(page.getByTestId('v3-mask-row')).toHaveCount(rowsBefore + 1);
      await expect(page.getByTestId('v3-mask-drawn-by')).toHaveAttribute('data-drawn-by', 'outline-pack');
      await page.waitForTimeout(400);
      taps.push({ tap, clickToAreaMs: Date.now() - t, ...(await maskStats(page, sample.box)) });
    }
    if (process.env.KESTREL_SAM_SHOTS) {
      await page.getByTestId('v3-mask-style').selectOption('tint');
      await page.waitForTimeout(300);
      await page.getByTestId('v3-edit-canvas').screenshot({ path: join(process.env.KESTREL_SAM_SHOTS, `tapped-${sample.file.replace(/\.jpg$/, '')}.png`) });
    }
    await page.getByTestId('v3-tap-done').click();

    results.push({
      photo: sample.file, kind: sample.kind, packDownloadAndCheckMs: downloadMs,
      encoderReadMs: await measures(page, 'v3-tap-read'), decoderMs: await measures(page, 'v3-tap-answer'), refineMs: await measures(page, 'v3-tap-refine'),
      subject, taps, externalRequests: external.length,
    });
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });
}

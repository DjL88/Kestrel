import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';

// Zoom to eye with the REAL animal eyes pack (RTMPose-m AP-10K; owner decision 1 Dec 2026), in Chromium's
// onnxruntime-web, on CC0 Commons mammal and bird photos (scripts/v3/subject-photos.mjs). Opt-in, like
// tests/v3-models-real.spec.ts: skipped unless the pack files are in public/models/ (node --import tsx
// scripts/v3/fetch-v3-packs.ts) and the photos are fetched; neither is in git. Run with
// `npx playwright test -c playwright.v3-packs.config.ts tests/v3-eye-model-real.spec.ts`.
//
// It installs the labels, subject finder and animal eyes packs through Settings › Models (the app's own consent
// download and SHA-256 check), adds the photos, opens Edit and presses E on each. A mammal with a subject box must land
// on its eye (marked by hand on each photo); one without says so; a bird must never go to the eye model and must say
// so; and no request leaves this computer.

const ROOT = process.cwd();
const MODELS = join(ROOT, 'public', 'models');
const PHOTOS = join(ROOT, 'node_modules', '.cache', 'kestrel-v3-subject-photos');
const OUT = join(ROOT, 'test-results', 'v3-eye-model-real.json');

const FILES: Record<string, Record<string, number>> = {
  subjectLabels: { 'siglip2-base-p16-224-vision-int8.onnx': 94553333 },
  subjectBoxes: { 'rfdetr-nano-fp16.onnx': 54560489 },
  eyePoints: { 'rtmpose-m-ap10k-256.onnx': 54478120 },
};
const present = (role: string) => Object.entries(FILES[role]).every(([file, bytes]) => existsSync(join(MODELS, file)) && statSync(join(MODELS, file)).size === bytes);

/** Each photo's eye, marked by hand on the Commons rendition (fractions of the picture); birds have none to find. */
const EYES: Record<string, { x: number; y: number } | 'bird'> = {
  'fox.jpg': { x: 0.40, y: 0.54 },
  'squirrel.jpg': { x: 0.545, y: 0.236 },
  'roedeer.jpg': { x: 0.515, y: 0.468 },
  'robin.jpg': 'bird',
  'dipper.jpg': 'bird',
  'kingfisher.jpg': 'bird',
};
/** How far the eye found may be from the hand-marked one, as a share of the picture (the fox's head is about 4% wide). */
const NEAR = 0.025;
const names = Object.keys(EYES).filter((name) => existsSync(join(PHOTOS, name)));

test.skip(!Object.keys(FILES).every(present) || names.length < Object.keys(EYES).length, 'Animal eyes, labels or finder pack, or the CC0 photos, not fetched (scripts/v3/fetch-v3-packs.ts, scripts/v3/subject-photos.mjs)');

interface Aim { photo: string; on: string; why: string | null; x: number; y: number }
interface Run { photo: string; found: boolean; x?: number; y?: number; score?: number; ms: number }

async function picks(page: Page): Promise<{ name: string; found: { kind: string | null; subject: unknown } | null; ready: Record<string, string> | null }[]> {
  return page.evaluate(() => (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: { name: string; found?: unknown; ready?: unknown }[] } } } }).__inflightV3
    .engine.snapshot().photos.map((p) => ({ name: p.name, found: (p.found ?? null) as never, ready: (p.ready ?? null) as never })));
}

test('real animal eyes pack: Zoom to eye lands on a mammal\'s eye, a bird goes to the focus area or middle, nothing leaves', async ({ baseURL }) => {
  test.setTimeout(30 * 60_000);
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'kestrel-v3-eyes-')), {
    baseURL, viewport: { width: 1280, height: 800 }, locale: 'en-GB',
    ...(process.env.KESTREL_CHROME_PATH ? { executablePath: process.env.KESTREL_CHROME_PATH } : {}),
  });
  const page = context.pages()[0] ?? await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.goto('/v3.html?v3speed=1');
    await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 120_000 });

    // Install through Settings › Models: the consent download, SHA-256 and size checked, kept on this device.
    await openV3SettingsTab(page, 'own'); // Settings › Bring your own › Models
    await expect(page.getByTestId('v3-packs')).toBeVisible();
    const installMs: Record<string, number> = {};
    for (const role of Object.keys(FILES)) {
      const row = page.getByTestId(`v3-pack-${role}`);
      await expect(row.getByTestId(`v3-pack-download-${role}`)).toBeVisible({ timeout: 30_000 });
      const t0 = Date.now();
      await row.getByTestId(`v3-pack-download-${role}`).click();
      await expect(row).toContainText('Downloaded. Runs on this device.', { timeout: 10 * 60_000 });
      installMs[role] = Date.now() - t0;
    }
    await page.keyboard.press('Escape');

    // From here on, every request must stay on this computer (the app's own server, blob: and data: addresses).
    const away: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (!/^(blob:|data:)/.test(url) && new URL(url).hostname !== new URL(baseURL!).hostname) away.push(url);
    });

    await page.getByTestId('v3-add-input').setInputFiles(names.map((name) => ({ name, mimeType: 'image/jpeg', buffer: readFileSync(join(PHOTOS, name)) })));
    await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 120_000 });
    const stack = page.getByLabel('Stack bursts');
    if (await stack.isChecked()) await stack.uncheck();
    await page.getByTestId('v3-grid').focus();
    await page.keyboard.press('Control+a');
    await page.getByTestId('v3-selection-bar').getByRole('button', { name: /pick/i }).click();
    await page.keyboard.press('Escape');
    // The labels and the subject finder have answered for every photo (the kind and box the eye model is asked with).
    const settled = (s: string | undefined) => !!s && s !== 'waiting' && s !== 'running';
    await expect.poll(async () => (await picks(page)).filter((p) => names.includes(p.name) && settled(p.ready?.labels) && settled(p.ready?.subject)).length,
      { timeout: 15 * 60_000, intervals: [2000] }).toBe(names.length);
    const seen = await picks(page);

    await page.getByRole('button', { name: new RegExp(`^Edit ${names.length} picks?\\b`) }).click({ timeout: 120_000 });
    await expect(page.getByTestId('v3-edit')).toBeVisible();
    const aims: Aim[] = [];
    const messages: Record<string, string> = {};
    for (let i = 0; i < names.length; i += 1) {
      if (i > 0) { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.()); await page.keyboard.press('ArrowRight'); }
      await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', /exact|draft|preview/, { timeout: 120_000 });
      const before = aims.length;
      // The eyes pack looks shortly after a photo opens (owner, 2 Dec 2026: the Zoom item names what is known before a
      // press, and a press never asks the pack). Let it look first; a bird, or no subject to look in, is never asked.
      const open = (await page.getByTestId('v3-edit-image').getAttribute('alt')) ?? '';
      await expect.poll(() => page.evaluate((n) => performance.getEntriesByName('v3-eye-model')
        .some((m) => ((m as PerformanceMeasure).detail as { photo?: string } | null)?.photo === n), open), { timeout: 60_000 })
        .toBe(true).catch(() => undefined);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
      await page.keyboard.press('e');
      await expect.poll(async () => (await page.evaluate(() => performance.getEntriesByName('v3:zoom-eye').length)), { timeout: 60_000 }).toBe(before + 1);
      const aim = await page.evaluate(() => (performance.getEntriesByName('v3:zoom-eye').at(-1) as PerformanceMark).detail as Aim);
      aims.push(aim);
      messages[aim.photo] = (await page.getByTestId('v3-message').last().textContent()) ?? '';
      await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
    }
    const runs = await page.evaluate(() => performance.getEntriesByName('v3-eye-model').map((m) => ({ ...((m as PerformanceMeasure).detail as object), ms: Math.round(m.duration) }))) as Run[];

    mkdirSync(join(ROOT, 'test-results'), { recursive: true });
    writeFileSync(OUT, JSON.stringify({ installMs, kinds: seen.map((p) => ({ name: p.name, kind: p.found?.kind ?? null, subject: p.found?.subject ?? null })), aims, messages, runs, away, errors }, null, 2));

    for (const name of names) {
      const want = EYES[name];
      const aim = aims.find((a) => a.photo === name);
      expect(aim, `${name} pressed`).toBeTruthy();
      if (want === 'bird') {
        // A bird is never sent to the eye model: it goes to the focus area or the middle, and says why.
        expect.soft(runs.filter((r) => r.photo === name), `${name}: the eye model is not asked about a bird`).toEqual([]);
        expect.soft(aim!.on, `${name} place`).not.toBe('eye');
        const kind = seen.find((p) => p.name === name)?.found?.kind ?? null;
        if (kind === 'bird') expect.soft(messages[name], `${name} words`).toMatch(/^The animal eyes pack does not cover birds\. 100%, centred on the (camera's focus area|middle of the picture)\.$/);
      } else if (aim!.on === 'eye') {
        expect.soft(messages[name]).toBe('100%, centred on an eye found by the animal eyes pack. Focus is not checked.');
        expect.soft(Math.hypot(aim!.x - want.x, aim!.y - want.y), `${name}: eye at ${aim!.x.toFixed(3)}, ${aim!.y.toFixed(3)}`).toBeLessThan(NEAR);
      } else {
        // No eye: only when the finder drew no box round the animal (the roe deer is about 2% of the frame) or the pack
        // was unsure, and it says so; never an eye guessed elsewhere.
        expect.soft(aim!.why, `${name}: ${messages[name]}`).toMatch(/^(noSubject|noEye)$/);
      }
    }
    // The animal eyes pack must find the eye on the mammals the finder boxed (fox and squirrel at least).
    expect(aims.filter((a) => a.on === 'eye' && EYES[a.photo] !== 'bird').length, 'mammal eyes found').toBeGreaterThanOrEqual(2);
    expect(aims.filter((a) => a.on === 'eye' && EYES[a.photo] === 'bird'), 'never an eye on a bird').toEqual([]);
    expect(away, 'requests that left this computer').toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

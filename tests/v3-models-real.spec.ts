import { execFileSync } from 'node:child_process';
import { openV3Settings, openV3SettingsTab } from './v3-menu-helpers';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';

// InFlight V3 with the REAL optional model packs (SigLIP 2 labels, RF-DETR Nano boxes, SAM 2.1 outline; BioCLIP 2 when
// its files exist) running in Chromium's onnxruntime-web, on CC0 / public-domain wildlife and aircraft photos. Opt-in:
// skipped unless the pack files are in public/models/ and the photos in node_modules/.cache/kestrel-v3-subject-photos/ (neither is in
// git). Run it with `node scripts/v3/measure-packs.mjs`, which fetches both, or see playwright.v3-packs.config.ts.
// It installs the packs through Settings › Models (the app's own consent download and SHA-256 check), then adds the
// photos, picks them all, and reads what each model found, its timing and memory; then does it again offline.

const ROOT = process.cwd();
const MODELS = join(ROOT, 'public', 'models');
const PHOTOS = join(ROOT, 'node_modules', '.cache', 'kestrel-v3-subject-photos');
const OUT = join(ROOT, 'test-results', 'v3-models-real.json');

/** The pinned files of each pack (src/core/optionalModels.ts), as name → bytes. */
const PACK_FILES: Record<string, Record<string, number>> = {
  subjectLabels: { 'siglip2-base-p16-224-vision-int8.onnx': 94553333 },
  subjectBoxes: { 'rfdetr-nano-fp16.onnx': 54560489 },
  subjectOutline: {
    'sam21-hiera-tiny-encoder-int8.onnx': 440423, 'sam21-hiera-tiny-encoder-int8.onnx_data': 52573088,
    'sam21-hiera-tiny-decoder.onnx': 213114, 'sam21-hiera-tiny-decoder.onnx_data': 20958208,
  },
  speciesBestPicks: { 'bioclip2-image-fp16.onnx': 608152397, 'bioclip2-species.json': 13250338 },
};
// BioCLIP 2 may be a local re-export (its own sizes, recorded in bioclip2-local.json and repinned by the config).
const present = (role: string) => Object.entries(PACK_FILES[role]).every(([file, bytes]) => existsSync(join(MODELS, file))
  && (statSync(join(MODELS, file)).size === bytes || (role === 'speciesBestPicks' && existsSync(join(MODELS, 'bioclip2-local.json')))));
const CORE_PACKS = ['subjectLabels', 'subjectBoxes', 'subjectOutline'];

/** What each photo shows, by hand (scripts/v3/subject-photos.mjs). */
const EXPECT: Record<string, { kind: string; living: boolean; species?: string }> = {
  'robin.jpg': { kind: 'bird', living: true },
  'heron.jpg': { kind: 'bird', living: true },
  'fox.jpg': { kind: 'mammal', living: true },
  'airliner.jpg': { kind: 'aircraft', living: false },
  'cessna.jpg': { kind: 'aircraft', living: false },
  'f15j.jpg': { kind: 'aircraft', living: false },
  'helicopter.jpg': { kind: 'helicopter', living: false },
  'glider.jpg': { kind: 'aircraft', living: false },
  // The owner's own subjects (ROADMAP P0.4).
  'dipper.jpg': { kind: 'bird', living: true, species: 'Cinclus cinclus' },
  'kingfisher.jpg': { kind: 'bird', living: true, species: 'Alcedo atthis' },
  'redkite.jpg': { kind: 'bird', living: true, species: 'Milvus milvus' },
  'nuthatch.jpg': { kind: 'bird', living: true, species: 'Sitta europaea' },
  'osprey.jpg': { kind: 'bird', living: true, species: 'Pandion haliaetus' },
  'puffin.jpg': { kind: 'bird', living: true, species: 'Fratercula arctica' },
  'lizard.jpg': { kind: 'reptile', living: true, species: 'Zootoca vivipara' },
};
const photoFiles = () => Object.keys(EXPECT).filter((name) => existsSync(join(PHOTOS, name)));

test.skip(!CORE_PACKS.every(present) || photoFiles().length < 3, 'Real model packs or CC0 photos not fetched (node scripts/v3/measure-packs.mjs)');

type Stage = 'waiting' | 'running' | 'done' | 'classical' | 'skipped' | 'failed';
interface Seen {
  name: string;
  found?: { labels: string[]; kind: string | null; species: unknown; subject: { box: unknown; source: string; confidence: string } | null };
  ready?: Record<'subject' | 'labels' | 'species' | 'mask', Stage>;
}

const settled = (s: Stage | undefined) => s !== undefined && s !== 'waiting' && s !== 'running';

async function snapshot(page: Page): Promise<Seen[]> {
  return page.evaluate(() => (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: Seen[] } } } }).__inflightV3.engine.snapshot().photos
    .map((p) => ({ name: p.name, found: p.found, ready: p.ready })));
}

/** Chromium's resident memory, all its processes together (MB), from ps on this machine. */
function chromiumRssMB(): number | null {
  try {
    const out = execFileSync('ps', ['-eo', 'rss=,comm='], { encoding: 'utf8' });
    return Math.round(out.split('\n').filter((l) => /chrom|headless_shell/i.test(l)).reduce((sum, l) => sum + Number(l.trim().split(/\s+/)[0] || 0), 0) / 1024);
  } catch { return null; }
}

async function addAndPickAll(page: Page, files: { name: string; path: string }[]) {
  await page.getByTestId('v3-add-input').setInputFiles(files.map((f) => ({ name: f.name, mimeType: 'image/jpeg', buffer: readFileSync(f.path) })));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 120_000 });
  await expect.poll(async () => (await snapshot(page)).length, { timeout: 120_000 }).toBeGreaterThanOrEqual(files.length);
  const stack = page.getByLabel('Stack bursts');
  if (await stack.isChecked()) await stack.uncheck();
  // Species and the outline run on the best and the picks: pick every photo (Select all, then Add to picks).
  await page.getByTestId('v3-grid').focus();
  await page.keyboard.press('Control+a');
  await page.getByTestId('v3-selection-bar').getByRole('button', { name: /pick/i }).click();
  await page.keyboard.press('Escape');
}

async function waitSettled(page: Page, names: string[]): Promise<Seen[]> {
  let seen: Seen[] = [];
  await expect.poll(async () => {
    seen = (await snapshot(page)).filter((p) => names.includes(p.name));
    return seen.length === names.length && seen.every((p) => (['subject', 'labels', 'species', 'mask'] as const).every((s) => settled(p.ready?.[s])));
  }, { timeout: 15 * 60_000, intervals: [2000] }).toBe(true);
  return seen;
}

interface Mark { stage: string; id: string; photo: string | null; ms: number; answered: boolean }
const marks = (page: Page): Promise<Mark[]> => page.evaluate(() => performance.getEntriesByName('v3:model').map((m) => (m as PerformanceMark).detail as Mark));

test('real packs: install in Settings, run in onnxruntime-web on CC0 wildlife and aircraft, then offline', async ({ baseURL }) => {
  // A persistent profile, as the desktop app's web view has: an incognito context keeps stored files in capped memory,
  // and the 608 MB species pack cannot be read back there.
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'kestrel-v3-packs-')), {
    baseURL, viewport: { width: 1280, height: 800 }, locale: 'en-GB',
    ...(process.env.KESTREL_CHROME_PATH ? { executablePath: process.env.KESTREL_CHROME_PATH } : {}),
  });
  const page = context.pages()[0] ?? await context.newPage();
  try { await run(page, context); } finally { await context.close(); }
});

async function run(page: Page, context: import('@playwright/test').BrowserContext) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 120_000 });
  const rssStart = chromiumRssMB();

  // Install: the consent line's Download, the app's own fetch with its SHA-256 and size check, kept on this device.
  await openV3SettingsTab(page, 'own'); // Settings › Bring your own › Models
  await expect(page.getByTestId('v3-packs')).toBeVisible();
  const installMs: Record<string, number> = {};
  for (const role of [...CORE_PACKS, ...(present('speciesBestPicks') ? ['speciesBestPicks'] : [])]) {
    const row = page.getByTestId(`v3-pack-${role}`);
    await expect(row.getByTestId(`v3-pack-download-${role}`)).toBeVisible({ timeout: 30_000 });
    const t0 = Date.now();
    await row.getByTestId(`v3-pack-download-${role}`).click();
    await expect(row).toContainText('Downloaded. Runs on this device.', { timeout: 10 * 60_000 });
    installMs[role] = Date.now() - t0;
  }
  await page.keyboard.press('Escape');

  // Online pass.
  const names = photoFiles();
  await addAndPickAll(page, names.map((name) => ({ name, path: join(PHOTOS, name) })));
  const online = await waitSettled(page, names);
  const onlineMarks = await marks(page);
  const rssPeak = chromiumRssMB();
  const heap = await page.evaluate(() => (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null);

  const save = (extra: Record<string, unknown> = {}) => {
    mkdirSync(join(ROOT, 'test-results'), { recursive: true });
    writeFileSync(OUT, JSON.stringify({ installMs, rssStartMB: rssStart, rssAfterOnlineMB: rssPeak, mainHeapBytes: heap, online, onlineMarks, offline: [], offlineMarks: [], errors, ...extra }, null, 2));
  };
  save();

  for (const photo of online) {
    const want = EXPECT[photo.name];
    expect.soft(photo.ready?.labels, `${photo.name} labels`).toBe('done');
    expect.soft(photo.ready?.subject, `${photo.name} boxes`).toMatch(/done|classical/);
    // Never a species on an aircraft: the stage is skipped, not run.
    if (!want.living) {
      expect(photo.found?.species ?? null, `${photo.name} species`).toBeNull();
      expect(photo.ready?.species, `${photo.name} species stage`).not.toBe('done');
      expect(onlineMarks.filter((m) => m.stage === 'species' && m.photo === photo.name), `${photo.name} species calls`).toEqual([]);
    }
  }
  // An aircraft the detector has no class for (the helicopter) is still outlined, from a rough box, never above medium.
  for (const photo of online.filter((p) => p.name === 'helicopter.jpg')) {
    expect.soft(photo.found?.subject?.source, 'helicopter outline').toBe('outline');
    expect.soft((photo.found?.subject as { prompt?: string } | undefined)?.prompt, 'helicopter rough box').toBe('rough-box');
    expect.soft(photo.found?.subject?.confidence, 'never high from a rough box').not.toBe('high');
  }
  // A named species is never a wrong one: when the pack names it, it is the species the photo shows (unknown is allowed).
  if (installMs.speciesBestPicks) {
    for (const photo of online) {
      const want = EXPECT[photo.name]?.species;
      const named = (photo.found?.species as { scientific?: string } | null | undefined)?.scientific;
      if (want && named) expect.soft(named, `${photo.name} species`).toBe(want);
    }
  }
  // With the species pack, a clear bird or mammal is named (never on an aircraft, checked above); unsure stays unnamed.
  if (installMs.speciesBestPicks) {
    for (const name of ['robin.jpg', 'fox.jpg'].filter((n) => names.includes(n))) {
      expect.soft(online.find((p) => p.name === name)?.ready?.species, `${name} species stage`).toBe('done');
    }
  }
  // Every model actually ran in this browser at least once and answered.
  for (const stage of ['labels', 'boxes', 'mask']) expect(onlineMarks.some((m) => m.stage === stage && m.answered), stage).toBe(true);
  // Aircraft read as aircraft (the three fixed-wing photos), and SAM 2.1's outline is the subject on at least one.
  for (const name of ['airliner.jpg', 'cessna.jpg', 'f15j.jpg'].filter((n) => names.includes(n))) {
    expect.soft(online.find((p) => p.name === name)?.found?.kind, name).toBe('aircraft');
  }
  expect(online.some((p) => p.found?.subject?.source === 'outline')).toBe(true);

  // Edit › Masks shows the subject the outline pack drew (the same one the automatic edit uses).
  const outlined = online.find((p) => p.found?.subject?.source === 'outline')!;
  await page.locator(`[data-testid="v3-tile"][aria-label^="${outlined.name},"]`).dblclick();
  const edit = page.getByRole('button', { name: /^Edit\b/ }).first();
  if (await page.getByTestId('v3-edit').count() === 0 && await edit.isVisible().catch(() => false)) await edit.click();
  await expect(page.getByTestId('v3-edit')).toBeVisible({ timeout: 60_000 });
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count() && await sheet.getAttribute('data-sheet') === 'peek') await sheet.getByRole('tab', { name: /^Auto/ }).click();
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await expect(page.getByTestId('v3-mask-legend')).toContainText('Subject outlined by the subject outline pack', { timeout: 120_000 });
  await page.screenshot({ path: join(ROOT, 'test-results', 'v3-models-real-masks.png') });
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Choose/ }).click();

  // Offline: every request that would leave this machine is refused, and so is every model file, so the models must load
  // from this device's own copy. The local dev server still serves the app's own code (a built app has it locally and
  // precaches it; the dev server cannot serve a worker it has not served before once the browser is fully offline).
  // New file names, so nothing is answered from the pipeline's cache.
  const local = new URL(page.url()).origin;
  let leftMachine = 0;
  await context.route((url) => url.origin !== local, (route) => { leftMachine += 1; return route.abort('internetdisconnected'); });
  await context.route('**/models/**', (route) => route.abort('internetdisconnected'));
  const before = (await marks(page)).length;
  // Three photos (a bird, a mammal, a jet): the dev server cannot serve a worker script it has not served before once
  // the browser is offline (a built app precaches them), so a long offline batch that needs fresh workers stalls on that,
  // not on the models.
  const offlineSet = ['robin.jpg', 'fox.jpg', 'f15j.jpg'].filter((name) => names.includes(name));
  const offlineNames = offlineSet.map((name) => `offline-${name}`);
  await addAndPickAll(page, offlineSet.map((name, i) => ({ name: offlineNames[i], path: join(PHOTOS, name) })));
  const offline = await waitSettled(page, offlineNames);
  const offlineMarks = (await marks(page)).slice(before);
  save({ offline, offlineMarks });
  for (const stage of ['labels', 'boxes', 'mask']) expect(offlineMarks.some((m) => m.stage === stage && m.answered), `offline ${stage}`).toBe(true);
  for (const photo of offline) expect.soft(photo.found?.kind ?? null, photo.name).toBe(online.find((p) => `offline-${p.name}` === photo.name)?.found?.kind ?? null);
  expect(leftMachine, 'nothing tried to leave the machine').toBe(0);

  save({ offline, offlineMarks });
  expect(errors).toEqual([]);
}

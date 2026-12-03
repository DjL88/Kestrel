import { expect, test, type Download, type Page } from '@playwright/test';
import { closeSaveSettings, openSaveSettings } from './v3-share-helpers';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Opt-in proof and timing of "highlights back" (src/core/highlightRecovery.ts) on a real RAW, from the real V3 UI.
// Skipped unless
//   INFLIGHT_RECOVERY_RAW=<a RAW with blown highlights>   (the CC0 Nikon Z 8 NEF: node scripts/fetch-raw-samples.mjs --raw-gate)
// Steps, in one window (WebAssembly develop, as the web app runs):
//   1. import, Edit 1 pick: it opens with Auto, and Auto brings the highlights back by itself (one Undo step)
//   2. save full size: recovery ON
//   3. the same recipe without the recovery develop: save again, recovery OFF (must differ)
//   4. Reset to original, then the Auto button: timed from the click to the recovered picture exact on screen
//   5. save again: must be the same bytes as step 2 (reopens and exports identically)
// Writes highlights-back.json beside the test's output. Nothing here runs in CI.

const RAW = process.env.INFLIGHT_RECOVERY_RAW ?? '';
/** INFLIGHT_RECOVERY_QUICK=1: the timings only, no exports (for working on it). */
const QUICK = process.env.INFLIGHT_RECOVERY_QUICK === '1';

type Snap = { photos: { id: string; edit: { status: string; renderState: string; recipe: { recoveryEv?: number } | null; brightDetail?: unknown } }[] };

const photo = (page: Page) => page.evaluate(() => {
  const api = (window as unknown as { __inflightV3?: { engine: { snapshot(): Snap } } }).__inflightV3;
  const p = api?.engine.snapshot().photos[0];
  return p ? { id: p.id, status: p.edit.status, render: p.edit.renderState, ev: p.edit.recipe?.recoveryEv ?? null, bright: !!p.edit.brightDetail, message: (p.edit as { message?: string | null }).message ?? null } : null;
});

const measures = (page: Page, name: string) => page.evaluate((n) => performance.getEntriesByName(n).map((e) => Math.round(e.duration)), name);

const marks = (page: Page) => page.evaluate(() => performance.getEntries()
  .filter((e) => /^v3:(recovery|highlights|develop|exact|analyse)/.test(e.name))
  .map((e) => `${e.name} ${Math.round(e.startTime)}+${Math.round(e.duration)} ${JSON.stringify((e as PerformanceMark).detail ?? null)}`));

/** Settled on the develop asked for: `backBefore` / `defaultBefore`, when given, are the counts of that develop's measure before the step. */
async function settled(page: Page, ev: 'on' | 'off', backBefore: number, timeoutMs: number, defaultBefore?: number) {
  let last: unknown = null;
  try {
    await expect.poll(async () => {
      const p = await photo(page);
      last = p;
      if (p?.status === 'failed') throw new Error(`edit failed: ${JSON.stringify(p)}`);
      const back = (await measures(page, 'v3:highlights-back')).length;
      const defaults = (await measures(page, 'v3:highlights-default')).length;
      const evOk = ev === 'on' ? (p?.ev ?? 0) < 0 && back > backBefore : p?.ev === null && (defaultBefore === undefined || defaults > defaultBefore);
      return !!p && evOk && !p.bright && p.status === 'ready' && p.render === 'exact';
    }, { timeout: timeoutMs, intervals: [100] }).toBe(true);
  } catch (error) {
    console.log('last state', JSON.stringify(last), '\n', (await marks(page)).join('\n'));
    throw error;
  }
}

async function saveFullSize(page: Page, timeoutMs: number): Promise<{ sha256: string; bytes: number; ms: number }> {
  const downloads: Download[] = [];
  const listen = (d: Download) => downloads.push(d);
  page.on('download', listen);
  await page.getByTestId('v3-share-photo').first().click();
  await expect.poll(() => page.locator('.v3-shell').getAttribute('data-place'), { timeout: 30_000 }).toBe('share');
  await openSaveSettings(page);
  const thisPhoto = page.getByRole('radio', { name: 'This photo' });
  if (await thisPhoto.count()) await thisPhoto.first().click();
  await closeSaveSettings(page);
  const save = page.getByTestId('v3-share-save');
  await expect(save).toBeEnabled({ timeout: timeoutMs });
  const started = Date.now();
  await save.click();
  await expect.poll(async () => downloads.length, { timeout: timeoutMs, intervals: [200] }).toBeGreaterThan(0);
  const ms = Date.now() - started;
  page.off('download', listen);
  const data = readFileSync((await downloads[0].path())!);
  // Back to Edit for the next step.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Edit/ }).click();
  await expect(page.getByTestId('v3-edit')).toBeVisible({ timeout: 30_000 });
  return { sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length, ms };
}

test('highlights back: Auto brings them back, the export follows the recipe, on and off differ, and it reproduces', async ({ page }, testInfo) => {
  test.skip(!RAW, 'Set INFLIGHT_RECOVERY_RAW to a RAW with blown highlights (the CC0 Z 8 NEF).');
  test.skip(testInfo.project.name !== 'desktop', 'One run is enough.');
  test.setTimeout(30 * 60_000);
  const LONG = 5 * 60_000;

  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => !!(window as unknown as { __inflightV3?: unknown }).__inflightV3, undefined, { timeout: 30_000 });
  await page.getByTestId('v3-add-input').setInputFiles([RAW]);
  // INFLIGHT_RECOVERY_WAIT_PREWARM=1: the person looks at their photos first, long enough for pre-warm to finish.
  let prewarmWaitMs: number | null = null;
  if (process.env.INFLIGHT_RECOVERY_WAIT_PREWARM === '1') {
    const waitStart = Date.now();
    await expect.poll(async () => (await measures(page, 'v3:recovery-prewarm')).length, { timeout: LONG, intervals: [250] }).toBeGreaterThan(0);
    prewarmWaitMs = Date.now() - waitStart;
  }
  await page.getByRole('button', { name: /^Edit (1 pick|my best 1)\b/ }).click({ timeout: LONG });
  await expect(page.getByTestId('v3-edit')).toBeVisible({ timeout: 60_000 });

  // 1. Opened with Auto; Auto brings the highlights back once the offset is read.
  const opened = Date.now();
  await settled(page, 'on', 0, LONG);
  const openToBackMs = Date.now() - opened;
  const ev = (await photo(page))!.ev;
  const prewarmed = (await marks(page)).some((m) => m.startsWith('v3:recovery-prewarmed'));

  // 2. Recovery on.
  const on = QUICK ? null : await saveFullSize(page, LONG);
  console.log('step 1-2', JSON.stringify({ ev, openToBackMs, prewarmed, on, back: await measures(page, 'v3:highlights-back') }));

  // 3. The same recipe without it.
  const id = (await photo(page))!.id;
  const defaultBefore = (await measures(page, 'v3:highlights-default')).length;
  await page.evaluate((pid) => (window as unknown as { __inflightV3: { engine: { updateRecipe(id: string, patch: object): void } } }).__inflightV3.engine.updateRecipe(pid, { recoveryEv: undefined }), id);
  await settled(page, 'off', 0, LONG, defaultBefore);
  const off = QUICK ? null : await saveFullSize(page, LONG);
  console.log('step 3', JSON.stringify({ off }));

  // 4. Reset, then the Auto button, timed from the click.
  // Reset to original (engine API: the button sits on another tab); the Auto click below is the real button.
  await page.evaluate((pid) => (window as unknown as { __inflightV3: { engine: { resetEdit(id: string): void } } }).__inflightV3.engine.resetEdit(pid), id);
  await settled(page, 'off', 0, LONG);
  const sheet = page.getByTestId('v3-edit-sheet');
  if (await sheet.count()) await sheet.getByRole('tab', { name: /^Auto/ }).click().catch(() => undefined);
  const backBefore = (await measures(page, 'v3:highlights-back')).length;
  const clicked = Date.now();
  await page.getByTestId('v3-auto-this').click();
  // While bright detail is brought back, Edit is not blocked: the photo stays ready, says so, and a change renders on the
  // develop it has (and is kept when the new develop is swapped in).
  try {
    await expect(page.getByTestId('v3-bright-detail')).toBeVisible({ timeout: 30_000 });
  } catch (error) {
    console.log('no bright detail; state', JSON.stringify(await photo(page)), '\n', (await marks(page)).join('\n'));
    throw error;
  }
  const during = await photo(page);
  const exposureBefore = await page.evaluate(() => (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: { edit: { recipe: { exposure?: number } | null } }[] } } } }).__inflightV3.engine.snapshot().photos[0].edit.recipe?.exposure);
  const editStart = Date.now();
  await page.evaluate((pid) => (window as unknown as { __inflightV3: { engine: { updateRecipe(id: string, patch: object): void } } }).__inflightV3.engine.updateRecipe(pid, { exposure: 0.1 }), id);
  let seen: unknown[] = [];
  try {
    await expect.poll(async () => { const p = await photo(page); seen = [...seen.slice(-5), p]; return !!p?.bright && p.status === 'ready' && p.render === 'exact'; }, { timeout: 30_000, intervals: [50] }).toBe(true);
  } catch (error) {
    console.log('during, last states', JSON.stringify(seen), '\n', (await marks(page)).join('\n'));
    throw error;
  }
  const editWhileBringingMs = Date.now() - editStart;
  console.log('step 4 during', JSON.stringify({ during, editWhileBringingMs }));
  expect(during?.status).toBe('ready');
  await settled(page, 'on', backBefore, LONG);
  const exposureKept = await page.evaluate(() => (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: { edit: { recipe: { exposure?: number } | null } }[] } } } }).__inflightV3.engine.snapshot().photos[0].edit.recipe?.exposure ?? null);
  expect(exposureKept).toBe(0.1);
  const autoToBackMs = Date.now() - clicked;
  const back = await measures(page, 'v3:highlights-back');
  console.log('step 4', JSON.stringify({ autoToBackMs, back }));

  // 5. On again, the exposure change taken back (Undo): the same bytes as step 2.
  await page.evaluate((pid) => (window as unknown as { __inflightV3: { engine: { updateRecipe(id: string, patch: object): void } } }).__inflightV3.engine.updateRecipe(pid.id, { exposure: pid.exposure }), { id, exposure: exposureBefore });
  await settled(page, 'on', 0, LONG);
  const again = QUICK ? null : await saveFullSize(page, LONG);

  const result = {
    raw: RAW.split(/[\\/]/).pop(), recoveryEv: ev, prewarmWaitMs, openToBackMs, prewarmed, autoToBackMs, engineHighlightsBackMs: back,
    editWhileBringingMs, exportOn: on, exportOff: off, exportOnAgain: again,
  };
  writeFileSync(testInfo.outputPath('highlights-back.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (on && off && again) {
    expect(on.sha256).not.toBe(off.sha256);
    expect(again.sha256).toBe(on.sha256);
  }
});

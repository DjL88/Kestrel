import { test, type Page } from '@playwright/test';
import { expect, newProject, photoStrip, previewOn, studio } from './goldenPath';
import { mosaic, withPreview } from './rawFixture';

/**
 * Auto-pilot while importing (previews `flightBatch` and `flightBatchLive`, both off by default): photos that have arrived
 * are edited by Auto-pilot while the rest are still being read. The evidence is what the person can see: the Tasks row
 * says a photo was checked while "Adding … photos" was still running, and that photo's History then shows one step by
 * Auto. The photo on screen is never the one edited. Synthetic photos only, made in the page; nothing leaves the machine.
 */
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Tasks and History are side panels on the desktop layout; the phone has the same engine.');
});

const BATCH = 'Auto-pilot: editing the new photos';

type Seen = { __notices?: string[] };
/**
 * Every action notice the page shows, in order. There is one notice at a time and a later one replaces it, so on a slow
 * runner "Auto-pilot finished" could be replaced before a visibility check came round (#2032's run 46387319948 ended
 * with the queue done and no notice on screen). Recorded as each one appears, none is missed. Before the page opens.
 */
async function watchNotices(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Seen;
    w.__notices = [];
    let last = '';
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="action-notice"]')?.textContent?.trim() ?? '';
      if (text && text !== last) w.__notices!.push(text);
      last = text;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
}
/** The first notice shown so far that matches, or null. */
async function noticeShown(page: Page, pattern: RegExp): Promise<string | null> {
  const seen = await page.evaluate(() => (window as unknown as Seen).__notices ?? []);
  return seen.find((text) => pattern.test(text)) ?? null;
}
const FINISHED = /Auto-pilot finished\. Edited: (\d+)\./;
/** Wait until "Auto-pilot finished. Edited: N." has been shown; returns its text. */
async function finishedNotice(page: Page, timeout: number) {
  await expect.poll(() => noticeShown(page, FINISHED), { timeout, message: 'Auto-pilot says what it did once the queue is empty' }).not.toBeNull();
  return (await noticeShown(page, FINISHED))!;
}

/** Dim subjects on near-black (the kind Auto lifts), each a little different, large enough that an import takes a while. */
async function dimPhotos(page: Page, count: number, prefix: string) {
  const encoded: string[] = await page.evaluate(async (n) => {
    const w = 3000, h = 2000;
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = canvas.getContext('2d')!;
    const out: string[] = [];
    for (let k = 0; k < n; k += 1) {
      ctx.fillStyle = 'rgb(8, 9, 11)'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = `rgb(${28 + (k % 20)}, 48, 68)`; ctx.fillRect(w * 0.3 + k * 4, h * 0.3, w * 0.4, h * 0.2);
      ctx.fillStyle = 'rgb(72, 45, 22)'; ctx.fillRect(w * 0.3, h * 0.5, w * 0.4, h * 0.2);
      ctx.fillStyle = 'rgb(215, 222, 228)'; ctx.fillRect(40 + k * 12, 40, 8, 8);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      out.push(btoa(binary));
    }
    return out;
  }, count);
  return encoded.map((data, i) => ({ name: `${prefix}_${String(i + 1).padStart(4, '0')}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') }));
}

interface Row { label: string; state: string; items: Array<{ label: string; state: string }> }
/** What the Tasks panel shows on both of its tabs (it must be open). */
async function tasksNow(page: Page): Promise<{ active: Row[]; completed: Row[]; sources: Record<string, string> }> {
  return page.evaluate(async () => {
    const section = document.querySelector('section[aria-label="Processing tasks"]');
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const read = (): Row[] => [...(section?.querySelectorAll('[data-testid="task-row"]') ?? [])].map((row) => {
      const lines = row.querySelectorAll('p');
      return {
        label: lines[0]?.textContent ?? '', state: lines[1]?.textContent ?? '',
        items: [...row.querySelectorAll('li')].map((li) => { const spans = li.querySelectorAll('span'); return { label: spans[0]?.textContent ?? '', state: spans[1]?.textContent ?? '' }; }),
      };
    });
    const tab = (name: string) => [...(section?.querySelectorAll('[role="tab"]') ?? [])].find((el) => el.textContent?.startsWith(name)) as HTMLElement | undefined;
    tab('Active')?.click(); await frame();
    const active = read();
    tab('Completed')?.click(); await frame();
    const completed = read();
    tab('Active')?.click(); await frame();
    // What each tile in the strip is drawn from: the camera's embedded preview or InFlight's own develop.
    const sources: Record<string, string> = {};
    for (const option of document.querySelectorAll('.inflight-v2 [role="listbox"][aria-label="Project photographs"] [role="option"]')) {
      const source = option.querySelector('[data-testid="picture-source"]')?.getAttribute('data-picture-source');
      // A tile drawn from a develop shows a "RAW" badge just before its name, so the name is matched by its prefix.
      const name = option.textContent?.match(/(?:RAW|LIVE|SOLO)_\d{4}/)?.[0];
      if (name && source) sources[name] = source;
    }
    return { active, completed, sources };
  });
}

/** Poll Tasks until a photo's Auto-pilot check has completed while the import row is still running; returns its name. */
async function checkedDuringImport(page: Page, timeoutMs: number) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const { active, completed, sources } = await tasksNow(page);
    const importing = active.some((row) => /^Adding \d+ photos$/.test(row.label) && /^(Running|Queued)/.test(row.state));
    const done = [...active, ...completed].filter((row) => row.label === BATCH).flatMap((row) => row.items).find((item) => item.state === 'Completed');
    if (importing && done) return { name: done.label, atMs: Date.now() - started, source: sources[done.label.replace(/\.\w+$/, '')] ?? null };
    if (!importing && active.length + completed.length > 0 && completed.some((row) => /^Adding \d+ photos$/.test(row.label))) return null;
    await page.waitForTimeout(150);
  }
  return null;
}

/**
 * While "Adding … photos" is still running (the background develop waits for the import), poll until the checked
 * photo's tile is drawn from InFlight's develop. Then a tile Auto-pilot has not reached must still show the camera's
 * preview, which shows the develop came from Auto's own check. Null if the import ends first.
 */
async function developedDuringImport(page: Page, name: string, timeoutMs: number) {
  const started = Date.now();
  const base = name.replace(/\.\w+$/, '');
  while (Date.now() - started < timeoutMs) {
    const { active, sources } = await tasksNow(page);
    const importing = active.some((row) => /^Adding \d+ photos$/.test(row.label) && /^(Running|Queued)/.test(row.state));
    if (!importing) return null;
    const checked = new Set(active.filter((row) => row.label === BATCH).flatMap((row) => row.items).map((item) => item.label.replace(/\.\w+$/, '')));
    const untouched = Object.entries(sources).find(([tile, source]) => tile !== base && !checked.has(tile) && source === 'camera-preview');
    if (/^raw-/.test(sources[base] ?? '') && untouched) return { source: sources[base], untouched: untouched[0] };
    await page.waitForTimeout(150);
  }
  return null;
}

type ImportHold = { __heldNames?: Set<string>; __importHold?: Promise<void>; __releaseImport?: () => void };
/**
 * Keep "Adding … photos" open until the test has seen what it is looking for: every read of the named files' bytes waits
 * until `releaseImport`. The other photos arrive (and are fed to Auto-pilot) as usual; the import's last group cannot
 * finish meanwhile, so a fast machine no longer ends the import before the first Auto-pilot check (the old race).
 */
async function holdImportOf(page: Page, names: string[]) {
  await page.evaluate((held) => {
    const w = window as unknown as ImportHold;
    w.__heldNames = new Set(held);
    w.__importHold = new Promise<void>((resolve) => { w.__releaseImport = resolve; });
    const nameOf = (blob: Blob & { __heldName?: string }) => blob.__heldName ?? (blob instanceof File ? blob.name : undefined);
    const slice = Blob.prototype.slice;
    Blob.prototype.slice = function (this: Blob, start?: number, end?: number, type?: string) {
      const out = slice.call(this, start, end, type);
      const name = nameOf(this);
      if (name) try { Object.defineProperty(out, '__heldName', { value: name }); } catch { /* left unmarked */ }
      return out;
    };
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function (this: Blob) {
      const name = nameOf(this);
      if (w.__importHold && name && w.__heldNames?.has(name)) await w.__importHold;
      return read.call(this);
    };
  }, names);
}
async function releaseImport(page: Page) {
  await page.evaluate(() => { const w = window as unknown as ImportHold; const go = w.__releaseImport; w.__importHold = undefined; go?.(); });
}

async function openTasks(page: Page) {
  await studio(page).getByRole('button', { name: /^Tasks/ }).first().click();
  await expect(page.getByRole('region', { name: 'Processing tasks' }).or(page.locator('section[aria-label="Processing tasks"]')).first()).toBeVisible();
}

test('photos that have arrived are edited by Auto-pilot while the import runs; a photo set aside meanwhile is not', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  await previewOn(page, 'flight-batch', 'flight-batch-live');
  await watchNotices(page);
  await page.route(/\.(onnx|ort)(\?|$)/, (route) => route.abort());
  await newProject(page, 'Live Auto-pilot');
  const root = studio(page);
  await root.getByTestId('flight-chip-autopilot').click();
  await expect(root.getByTestId('flight-chip').getByRole('radio', { name: /Auto-pilot/ })).toBeChecked();
  const N = 96;
  const files = await dimPhotos(page, N, 'LIVE');
  // The last photo is held back until a check has been seen, so the import is still running then on any machine.
  await holdImportOf(page, [files[N - 1].name]);
  const picker = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: 'Import', exact: true }).first().click();
  await (await picker).setFiles(files);

  // As soon as it arrives, the person sets LIVE_0004 aside, then goes back to the first photo.
  const strip = photoStrip(page);
  await strip.getByRole('option').filter({ hasText: 'LIVE_0004' }).click({ timeout: 60_000 });
  await expect(root.getByRole('option', { selected: true })).toContainText('LIVE_0004');
  await page.locator('body').evaluate((body) => (document.activeElement as HTMLElement | null)?.blur?.() ?? body.focus());
  await page.keyboard.press('x');
  await strip.getByRole('option').filter({ hasText: 'LIVE_0001' }).click();

  await openTasks(page);
  const evidence = await checkedDuringImport(page, 180_000);
  expect(evidence, 'a photo was checked by Auto-pilot while "Adding … photos" was still running').not.toBeNull();
  testInfo.annotations.push({ type: 'evidence', description: `${evidence!.name} checked by Auto-pilot ${(evidence!.atMs / 1000).toFixed(1)} s into watching, while the import still ran` });
  expect(evidence!.name, 'never the photo on screen, never the photo set aside').not.toMatch(/LIVE_000[14]/);
  await releaseImport(page);
  await page.keyboard.press('Escape');

  // The rest follow once the import has ended; one notice says what was done.
  await finishedNotice(page, 300_000);

  // The History panel follows the photo chosen in the strip; opening it first means no Auto check of the opened photo
  // can have run before it is read.
  await root.getByRole('button', { name: 'History' }).first().click();
  await strip.getByRole('option').filter({ hasText: 'LIVE_0004' }).click();
  await expect(root.getByText('No edits yet.'), 'the photo set aside during the import was left as it was').toBeVisible();

  // The photo edited during the import: one step, by Auto, and one Ctrl+Z takes it back to the original.
  await strip.getByRole('option').filter({ hasText: evidence!.name.replace(/\.jpg$/, '') }).click();
  // The list's own entries (each step's details carry an "Undo this change" button of their own).
  const steps = root.getByRole('list', { name: 'History' }).locator(':scope > li');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(0)).toContainText('Original');
  await expect(steps.nth(1).getByRole('button').first()).toContainText(/^Auto/);
  const adjust = root.getByRole('button', { name: 'Adjust', exact: true }).first();
  if ((await adjust.getAttribute('aria-pressed')) !== 'true') await adjust.click();
  await root.getByRole('tab', { name: 'Advanced Edits' }).click();
  const exposure = root.getByRole('slider', { name: 'Exposure' });
  expect(Number(await exposure.inputValue())).toBeGreaterThan(0);
  await page.locator('body').evaluate((body) => (document.activeElement as HTMLElement | null)?.blur?.() ?? body.focus());
  await page.keyboard.press('Control+z');
  await expect(exposure).toHaveValue('0');
});

test('switching to Solo during the import stops Auto-pilot at once and says so', async ({ page }) => {
  test.setTimeout(300_000);
  await previewOn(page, 'flight-batch', 'flight-batch-live');
  await watchNotices(page);
  await page.route(/\.(onnx|ort)(\?|$)/, (route) => route.abort());
  await newProject(page, 'Live Auto-pilot Solo');
  const root = studio(page);
  await root.getByTestId('flight-chip-autopilot').click();
  const N = 30;
  const files = await dimPhotos(page, N, 'SOLO');
  const picker = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: 'Import', exact: true }).first().click();
  await (await picker).setFiles(files);
  await expect(photoStrip(page).getByRole('option').nth(5)).toBeVisible({ timeout: 60_000 });
  await root.getByTestId('flight-chip-solo').click();
  await expect.poll(() => noticeShown(page, /Auto-pilot stopped\. Edited so far: \d+\./), { timeout: 10_000 }).not.toBeNull();
  await expect(photoStrip(page).getByRole('option')).toHaveCount(N, { timeout: 180_000 });
  // Nothing more is started for it: no Auto-pilot row is running or waiting once the import is over.
  await page.waitForTimeout(3_000);
  await openTasks(page);
  const { active } = await tasksNow(page);
  expect(active.filter((row) => row.label === BATCH), JSON.stringify(active)).toEqual([]);
  expect(await noticeShown(page, /Auto-pilot finished/)).toBeNull();
});

test('RAW: a photo checked during the import is shown from InFlight\'s own develop, never the camera\'s embedded JPEG', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await previewOn(page, 'flight-batch', 'flight-batch-live');
  await watchNotices(page);
  await page.route(/\.(onnx|ort)(\?|$)/, (route) => route.abort());
  await newProject(page, 'Live Auto-pilot RAW');
  const root = studio(page);
  await root.getByTestId('flight-chip-autopilot').click();
  const N = 120;
  // Each synthetic DNG carries its own embedded JPEG (640 × 960, so it can be told from the 64 × 96 develop).
  const previews: string[] = await page.evaluate((n) => Array.from({ length: n }, (_, k) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 960 });
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = `rgb(${20 + k * 3}, 30, 40)`; ctx.fillRect(0, 0, 640, 960);
    ctx.fillStyle = '#ccc'; ctx.font = 'bold 120px sans-serif'; ctx.fillText(String(k + 1), 60, 300);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), N);
  const files = previews.map((data, i) => ({ name: `RAW_${String(i + 1).padStart(4, '0')}.dng`, mimeType: 'application/octet-stream', buffer: withPreview(mosaic, Buffer.from(data, 'base64')) }));
  // The last RAW is held back until its develop has been seen, so the import is still running then on any machine.
  await holdImportOf(page, [files[N - 1].name]);
  const picker = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: 'Import', exact: true }).first().click();
  await (await picker).setFiles(files);
  await expect(photoStrip(page).getByRole('option').first()).toBeVisible({ timeout: 60_000 });
  await openTasks(page);
  const evidence = await checkedDuringImport(page, 180_000);
  expect(evidence, 'a RAW was checked by Auto-pilot while the import still ran').not.toBeNull();
  // Auto develops the sensor data and stores that develop before it writes any edit. The background develop waits for
  // the import, so a tile drawn from a develop while the import still runs is Auto's own; a tile it has not reached
  // still shows the camera's preview at that moment.
  const proof = await developedDuringImport(page, evidence!.name, 120_000);
  expect(proof, `${evidence!.name} was shown from InFlight's develop while the import still ran, beside a tile still on the camera preview`).not.toBeNull();
  testInfo.annotations.push({ type: 'evidence', description: `${evidence!.name} checked during the import; while it still ran its tile showed ${proof!.source} and ${proof!.untouched} still showed camera-preview` });
  await page.keyboard.press('Escape');
  const tile = photoStrip(page).getByRole('option').filter({ hasText: evidence!.name.replace(/\.dng$/, '') });
  await expect(tile.getByTestId('picture-source')).toHaveAttribute('data-picture-source', /^raw-/);
  await expect.poll(() => tile.locator('img').first().evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]), { timeout: 30_000 }).toEqual([64, 96]);
  // Checked while the import still runs, as before the hold; then the rest of the RAWs are let in.
  await releaseImport(page);
  const notice = await finishedNotice(page, 240_000);
  // Opened afterwards, the canvas shows InFlight's develop as well.
  await tile.click();
  const canvasLabel = root.locator('.v2-canvas-bar [data-testid="picture-source"]');
  await expect(canvasLabel).toHaveAttribute('data-picture-source', /^raw-/, { timeout: 30_000 });
  testInfo.annotations.push({ type: 'evidence', description: `After the queue: ${notice}` });
});


const HEAD_BYTES = 1024 * 1024;
type Holds = { __holdChecks?: Promise<void>; __releaseChecks?: () => void };
/** Hold every read past a file's first MiB (only Quick add's whole-file check makes one) until `releaseChecks`. */
async function holdChecks(page: Page) {
  await page.addInitScript((head) => {
    const w = window as unknown as Holds;
    w.__holdChecks = new Promise<void>((resolve) => { w.__releaseChecks = resolve; });
    const slice = Blob.prototype.slice;
    Blob.prototype.slice = function (this: Blob & { __from?: number }, start?: number, end?: number, type?: string) {
      const out = slice.call(this, start, end, type) as Blob & { __from?: number };
      try { Object.defineProperty(out, '__from', { value: (this.__from ?? 0) + Math.max(0, start ?? 0) }); } catch { /* left unmarked */ }
      return out;
    };
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function (this: Blob & { __from?: number }) {
      const hold = w.__holdChecks;
      if (hold && (this.__from ?? 0) >= head) await hold;
      return read.call(this);
    };
  }, HEAD_BYTES);
}
async function releaseChecks(page: Page) {
  await page.evaluate(() => { const w = window as unknown as Holds; const go = w.__releaseChecks; w.__holdChecks = undefined; go?.(); });
}

test('with Quick add on too, Auto-pilot waits for each original to be checked, then edits the photo', async ({ page }) => {
  test.setTimeout(300_000);
  await previewOn(page, 'flight-batch', 'flight-batch-live', 'quick-import');
  await watchNotices(page);
  await holdChecks(page);
  await page.route(/\.(onnx|ort)(\?|$)/, (route) => route.abort());
  await newProject(page, 'Live Auto-pilot Quick add');
  const root = studio(page);
  await root.getByTestId('flight-chip-autopilot').click();
  const N = 12;
  // Padded past the first MiB, so the whole-file check is a read the test can hold (a JPEG ends at its own end marker).
  const files = (await dimPhotos(page, N, 'QUICK')).map((file) => ({ ...file, buffer: Buffer.concat([file.buffer, Buffer.alloc(2 * HEAD_BYTES)]) }));
  const picker = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: 'Import', exact: true }).first().click();
  await (await picker).setFiles(files);
  const strip = photoStrip(page);
  await expect(strip.getByRole('option')).toHaveCount(N, { timeout: 120_000 });
  // Every original is still unchecked: Auto-pilot must not have edited (or given up on) any photo meanwhile.
  await expect(root.getByText('Checking original').first()).toBeVisible();
  await page.waitForTimeout(4_000);
  // Any notice since the page opened counts, not only one still on screen 4 s later.
  expect(await noticeShown(page, /Auto-pilot finished/), 'Auto-pilot waits for the checks rather than finishing without them').toBeNull();
  await releaseChecks(page);
  const edited = Number((await finishedNotice(page, 240_000)).match(FINISHED)![1]);
  // The photo on screen is the person's; every other dim photo is lifted once its original is proven.
  expect(edited, 'photos added with Quick add are edited once checked, not dropped').toBeGreaterThanOrEqual(N - 2);
  await root.getByRole('button', { name: 'History' }).first().click();
  await strip.getByRole('option').nth(N - 1).click();
  const steps = root.getByRole('list', { name: 'History' }).locator(':scope > li');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(1).getByRole('button').first()).toContainText(/^Auto/);
});

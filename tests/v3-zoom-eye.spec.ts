import { expect, test, type Page } from '@playwright/test';
import { jpegWithMakerNote, nikonAfInfo2Bytes, nikonMakerNote } from '../src/core/cameraFocusFixture';
import { openEdit } from './v3-edit-helpers';

/**
 * InFlight V3 Zoom (E, and the item in the zoom (%) menu). Owner, 1 Dec 2026, order of 2 Dec: a confident eye from the
 * animal eyes pack inside the subject's box; else the camera's focus area; else a sure subject; else the middle of the
 * crop or picture. The item names what a press will do for this photo, before it is pressed: "Zoom to eye" only once an
 * eye is known, else "Zoom to focus", "Zoom to subject" or "Zoom to centre". The words after the press say where it went
 * (and why there was no eye), and agree with the name every time. A bird never goes to the eye model. Drawn photos only.
 */

/** The zoom item's name now, with the menu opened and closed again. */
async function zoomItemName(page: Page): Promise<string> {
  await page.getByTestId('v3-zoom-percent').click();
  const item = page.getByTestId('v3-zoom-eye-item');
  await expect(item).toHaveAttribute('aria-keyshortcuts', 'E');
  const name = ((await item.textContent()) ?? '').replace(/E$/, '').trim();
  await page.keyboard.press('Escape');
  return name;
}

/** The words after a press, by what the item said it would do. */
const SAID: Record<string, RegExp> = {
  'Zoom to eye': /^100%, centred on an eye found by the animal eyes pack\. Focus is not checked\.$/,
  'Zoom to focus': /^(.+\. )?100%, centred on the camera's focus area\.$/,
  'Zoom to subject': /^(.+\. )?100%, centred on the subject\.$/,
  'Zoom to centre': /^(.+\. )?100%, centred on the middle of the (picture|crop)\.$/,
};

test('Edit: Zoom goes to 100%, says where it centred, and never claims an eye without the eye pack', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the key and the button row are checked on the computer');
  await openEdit(page, 1);
  const level = page.getByTestId('v3-zoom-level');
  await expect(level).not.toHaveText('Zoom 100%');
  const name = await zoomItemName(page);
  expect(name).toMatch(/^Zoom to (focus|subject|centre)$/);
  const message = page.getByTestId('v3-message').last();

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('e');
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-edit')).toBeVisible(); // E in Edit zooms; it does not leave for another place
  await expect(message).toHaveText(SAID[name]);
  await expect(message).not.toContainText(/found by the animal eyes pack|sharp|in focus/i);

  await page.keyboard.press('0');
  await expect(level).not.toHaveText('Zoom 100%');
  await page.getByTestId('v3-zoom-percent').click();
  await page.getByTestId('v3-zoom-eye-item').click();
  await expect(level).toHaveText('Zoom 100%');
  await expect(page.getByTestId('v3-navigator')).toBeVisible();
  await expect(message).toHaveText(SAID[name]);
});

const SUBJECT = { x: 0.32, y: 0.45, w: 0.27, h: 0.3 };
const EYE = { x: 0.52, y: 0.5, score: 1.2 };
// The pipeline's and the eye pack's stand-ins (src/v3/engine/modelStubs.ts). A photo not named here gets no model answer.
const STUBS = {
  photos: {
    // A mammal whose eye the pack finds: "Zoom to eye".
    'deer-1.jpg': { labels: [{ label: 'mammal', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'animal' }], eye: EYE },
    // A bird with the camera's AF point: the pack has no birds, so "Zoom to focus".
    'focus-1.jpg': { labels: [{ label: 'bird', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'bird' }], eye: EYE },
    // A bird with no AF point: "Zoom to subject" (the detector's box is a sure subject).
    'bird-1.jpg': { labels: [{ label: 'bird', score: 0.2 }], boxes: [{ box: SUBJECT, score: 0.9, label: 'bird' }], eye: EYE },
  },
};

/** A picture with a Nikon AF record whose focus point is a quarter of the way across and down (src/core/cameraFocusFixture.ts). */
function withAfPoint(picture: Buffer): Buffer {
  const record = nikonAfInfo2Bytes('MM', { version: '0400', areaMode: 193, coordinatesAvailable: true, afImage: [8256, 5504], centre: [2064, 1376], size: [400, 300], focusResult: 1 });
  const exifOnly = jpegWithMakerNote('NIKON CORPORATION', 'NIKON Z 8', nikonMakerNote('MM', record));
  const app1 = exifOnly.slice(2, exifOnly.length - 2);
  return Buffer.concat([picture.subarray(0, 2), Buffer.from(app1), picture.subarray(2)]);
}

async function openStubbedEdit(page: Page, names: string[], plain: readonly string[]) {
  await page.addInitScript((stubs) => { (window as unknown as { __inflightV3ModelStubs: unknown }).__inflightV3ModelStubs = stubs; }, STUBS);
  await page.goto('/v3.html?v3stubs=1&v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const flat = names.map((name, i) => (plain.includes(name) ? i : -1)).filter((i) => i >= 0);
  const pictures = await page.evaluate(({ n, flat }) => Array.from({ length: n }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 800;
    const g = canvas.getContext('2d')!;
    g.fillStyle = ['#6e8a69', '#5a7aa0', '#7a6a58'][i % 3]; g.fillRect(0, 0, 1200, 800);
    if (!flat.includes(i)) {
      g.fillStyle = '#3a2a20'; g.beginPath(); g.ellipse(546, 480, 150, 110, 0, 0, Math.PI * 2); g.fill();
      for (let k = 0; k < 300; k += 1) { g.fillStyle = k % 2 ? '#806040' : '#f0e0c0'; g.fillRect(450 + ((k * 37) % 190), 420 + ((k * 53) % 120), 3, 3); }
    }
    return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
  }), { n: names.length, flat });
  await page.getByTestId('v3-add-input').setInputFiles(names.map((name, i) => {
    const bytes = Buffer.from(pictures[i], 'base64');
    return { name, mimeType: 'image/jpeg', buffer: name.startsWith('focus') ? withAfPoint(bytes) : bytes };
  }));
  await expect(page.getByTestId('v3-choose')).toBeVisible({ timeout: 60_000 });
  // Every stubbed photo's kind and subject box have landed before Edit opens.
  const stubbed = names.filter((name) => name in STUBS.photos).length;
  await expect.poll(() => page.evaluate(() => (window as unknown as { __inflightV3: { engine: { snapshot(): { photos: { found?: { kind: string | null; subject: unknown } }[] } } } }).__inflightV3
    .engine.snapshot().photos.filter((p) => p.found?.kind && p.found.subject).length), { timeout: 90_000 }).toBeGreaterThanOrEqual(stubbed);
  await page.getByRole('button', { name: new RegExp(`^Edit ${names.length} picks?\\b`) }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
}

test('Edit: the Zoom item names one of four (eye, focus, subject, centre) and the press goes there', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'checked on the computer');
  test.setTimeout(240_000);
  const names = ['deer-1.jpg', 'focus-1.jpg', 'bird-1.jpg', 'plain-1.jpg'];
  await openStubbedEdit(page, names, ['plain-1.jpg']);
  const wanted: Record<string, { name: string; on: RegExp }> = {
    'deer-1.jpg': { name: 'Zoom to eye', on: /^eye$/ },
    'focus-1.jpg': { name: 'Zoom to focus', on: /^focus$/ },
    'bird-1.jpg': { name: 'Zoom to subject', on: /^subject$/ },
    'plain-1.jpg': { name: 'Zoom to centre', on: /^(middle|cropMiddle)$/ },
  };
  const seen: Record<string, string> = {};
  for (let i = 0; i < names.length; i += 1) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    if (i > 0) await page.keyboard.press('ArrowRight');
    const image = page.getByTestId('v3-edit-image');
    await expect(image).toHaveAttribute('alt', /\.jpg$/, { timeout: 30_000 });
    const shown = (await image.getAttribute('alt')) ?? '';
    // The eye pack looks shortly after a photo opens: the name settles on what is known (polled, never a fixed wait).
    await expect.poll(() => zoomItemName(page), { timeout: 30_000 }).toBe(wanted[shown].name);
    seen[shown] = wanted[shown].name;
    await page.keyboard.press('e');
    await expect.poll(() => page.evaluate(() => performance.getEntriesByName('v3:zoom-eye').length), { timeout: 30_000 }).toBe(i + 1);
    const aim = await page.evaluate(() => (performance.getEntriesByName('v3:zoom-eye').at(-1) as PerformanceMark).detail as { photo: string; on: string });
    expect(aim.photo).toBe(shown);
    expect(aim.on, `${shown}: the press went where "${wanted[shown].name}" said`).toMatch(wanted[shown].on);
    await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
    await expect(page.getByTestId('v3-message').last()).toHaveText(SAID[wanted[shown].name]);
    await expect(page.getByTestId('v3-message').last()).not.toContainText(/sharp|in focus/i);
    await page.keyboard.press('0');
  }
  expect(Object.keys(seen).sort()).toEqual([...names].sort());
});

test('Edit: the zoom menu keeps the longest Zoom label on one line (the Irish draft) at 1280×800', async ({ page }, testInfo) => {
  // The menu hangs from a small button: without its own width it sat at its 160 px minimum and the longest drafts
  // wrapped (UI designer, 2 Dec). The longest label of any language is put in the item, then every row is measured.
  test.skip(testInfo.project.name === 'phone', 'the phone has no zoom menu (its bar has the Fit/100% toggle)');
  await page.setViewportSize({ width: 1280, height: 800 });
  await openEdit(page, 1);
  await page.getByTestId('v3-zoom-percent').click();
  const item = page.getByTestId('v3-zoom-eye-item');
  await expect(item).toBeVisible();
  const rows = await page.evaluate(() => {
    const zoom = document.querySelector<HTMLElement>('[data-testid="v3-zoom-eye-item"]')!;
    zoom.querySelector('span')!.textContent = 'Súmáil go dtí an t-ábhar';
    const menu = zoom.parentElement!;
    const buttons = [...menu.querySelectorAll<HTMLElement>('button')];
    // A row's words, not the row: every row is at least 44 px tall, which would hide a label wrapped onto two lines.
    const words = buttons.map((b) => b.querySelector('span')).filter((w): w is HTMLSpanElement => !!w);
    return {
      lines: words.map((w) => Math.round(w.getBoundingClientRect().height)),
      heights: buttons.map((b) => Math.round(b.getBoundingClientRect().height)),
      overflow: buttons.some((b) => b.scrollWidth > b.clientWidth + 1),
      menuRight: menu.getBoundingClientRect().right,
      menuLeft: menu.getBoundingClientRect().left,
    };
  });
  expect(new Set(rows.lines).size, `every label one line high: ${rows.lines.join(', ')}`).toBe(1);
  expect(new Set(rows.heights).size, `every row the same height: ${rows.heights.join(', ')}`).toBe(1);
  expect(rows.overflow, 'no row\'s words spill past it').toBe(false);
  expect(rows.menuLeft).toBeGreaterThanOrEqual(0);
  expect(rows.menuRight).toBeLessThanOrEqual(1280);
});

import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// InFlight V3 "Places": the photo is the biggest thing on the screen (owner, wireframes 30 Nov). Measured honestly on
// three screens: the photo's area (the canvas the picture is fitted in) as a share of the whole window, and the picture
// itself, which must fill that area edge to edge along its limiting side (never shrunk inside it).
// Desktop 1280×800 and 1440×900 with the panel docked: the photo area ≥ 60% of the window, with one row of words and
// buttons under it. Tablet held sideways 1024×768 (the desktop layout with 48 px targets): ≥ 44%, the row on two lines. Phone 390×844 at rest (the sheet at peek): a portrait photo ≥ 45% of the height, a
// landscape photo as wide as the screen allows.

const SHOTS = process.env.V3_SHOTS_DIR;

async function openEditAt(page: Page, size: { width: number; height: number }, photo = { width: 1200, height: 800 }) {
  await page.setViewportSize(size);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2, photo);
  await expect(page.getByRole('button', { name: /^Edit 2 picks\b/ })).toBeVisible({ timeout: 60_000 });
  if (SHOTS && size.width === 1440) await page.screenshot({ path: `${SHOTS}/desktop-1440x900-choose.png` });
  await page.getByRole('button', { name: /^Edit 2 picks\b/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-view-label')).toHaveText('After', { timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
}

async function measure(page: Page) {
  const view = page.viewportSize()!;
  const frame = (await page.getByTestId('v3-edit-canvas').boundingBox())!;
  const image = (await page.getByTestId('v3-edit-image').boundingBox())!;
  return {
    view, frame, image,
    frameShare: (frame.width * frame.height) / (view.width * view.height),
    imageShare: (image.width * image.height) / (view.width * view.height),
    frameHeightShare: frame.height / view.height,
    imageHeightShare: image.height / view.height,
    // The picture meets the frame on its limiting side (fit), within a pixel.
    fills: Math.abs(image.width - frame.width) <= 1.5 || Math.abs(image.height - frame.height) <= 1.5,
  };
}

/**
 * The row under the photo: the source words show in full (never cut, never only in a tooltip) where they live (the
 * bar on a phone, else View › This photo, owner 2 Dec), every button is inside the row and the window (nothing clipped
 * or scrolled away), and the messages are never over the photo.
 */
async function rowIsWhole(page: Page) {
  const source = page.getByTestId('v3-source');
  await expect(source).toContainText(/\d/);
  const inBar = (await page.locator('.v3-picture-status [data-testid="v3-source"]').count()) > 0;
  if (!inBar) {
    await page.getByTestId('v3-view-menu').click();
    await expect(source).toBeVisible();
    const cut = await source.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > window.innerWidth + 1);
    expect(cut, 'the source words in View › This photo are not cut short').toBe(false);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('v3-view-panel')).toBeHidden();
  } else {
    await expect(source).toBeVisible();
  }
  const facts = await page.evaluate(() => {
    const box = (el: Element | null) => { const b = el!.getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
    const src = (document.querySelector('.v3-picture-status [data-testid="v3-source"]') ?? document.querySelector('[data-testid="v3-source"]')) as HTMLElement;
    const row = document.querySelector('.v3-photo-row')!;
    const tools = document.querySelector('.v3-photo-row .v3-picture-tools') as HTMLElement;
    const out = [...tools.querySelectorAll('button, select, input, .v3-zoom-level')]
      .filter((el) => (el as HTMLElement).offsetParent !== null && !el.closest('.v3-sr-only'))
      .map((el) => ({ name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim(), ...box(el) }));
    return {
      source: { ...box(src), scroll: src.scrollWidth, client: src.clientWidth },
      row: box(row), toolsScroll: tools.scrollWidth - tools.clientWidth, controls: out,
      canvas: box(document.querySelector('[data-testid="v3-edit-canvas"]')),
      messages: box(document.querySelector('.v3-messages')),
      view: { w: window.innerWidth, h: window.innerHeight },
    };
  });
  if (inBar) {
    expect(facts.source.w, 'the source words have room').toBeGreaterThan(40);
    expect(facts.source.scroll, 'the source words are not cut short').toBeLessThanOrEqual(facts.source.client + 1);
  }
  expect(facts.toolsScroll, 'the photo buttons do not scroll sideways').toBeLessThanOrEqual(1);
  for (const c of facts.controls) {
    expect(c.r, `${c.name} is inside the row`).toBeLessThanOrEqual(facts.row.r + 1);
    expect(c.r, `${c.name} is inside the window`).toBeLessThanOrEqual(facts.view.w + 1);
    expect(c.b, `${c.name} is inside the row`).toBeLessThanOrEqual(facts.row.b + 1);
  }
  const m = facts.messages, f = facts.canvas;
  const overlaps = m.w > 0 && m.x < f.r - 1 && m.r > f.x + 1 && m.y < f.b - 1 && m.b > f.y + 1;
  expect(overlaps, `the messages (${Math.round(m.x)},${Math.round(m.y)} ${Math.round(m.w)}×${Math.round(m.h)}) are not over the photo`).toBe(false);
  return facts;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const report = (label: string, m: Awaited<ReturnType<typeof measure>>) => console.log(`[photo size] ${label}: area ${pct(m.frameShare)} of the window (${Math.round(m.frame.width)}×${Math.round(m.frame.height)}), picture ${pct(m.imageShare)} (${Math.round(m.image.width)}×${Math.round(m.image.height)}), picture height ${pct(m.imageHeightShare)}`);

test.describe('photo size', () => {
  test.skip(({ isMobile }) => isMobile, 'sizes set per test; run once on the desktop project');

  test('desktop 1280×800, panel docked: the photo area is at least 60% of the window (spec section 2), one row under it', async ({ page }, testInfo) => {
    await openEditAt(page, { width: 1280, height: 800 });
    await expect(page.getByTestId('v3-dock-panel')).toHaveAttribute('data-dock', 'right');
    const m = await measure(page);
    report(test.info().title, m);
    testInfo.annotations.push({ type: 'desktop 1280×800', description: `photo area ${pct(m.frameShare)}, picture ${pct(m.imageShare)} (3:2)` });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-1280x800-edit.png` });
    expect(m.fills).toBe(true);
    expect(m.frameShare).toBeGreaterThanOrEqual(0.6);
    const facts = await rowIsWhole(page);
    expect(facts.row.h, 'one line of words and buttons').toBeLessThanOrEqual(44);
    const panel = (await page.getByTestId('v3-dock-panel').boundingBox())!;
    expect(panel.width, 'the docked panel is 288 px at 1280 wide (density round 2, owner 1 Dec)').toBeGreaterThanOrEqual(286);
  });

  test('desktop 1440×900, panel docked: the photo area is at least 60% of the window', async ({ page }, testInfo) => {
    await openEditAt(page, { width: 1440, height: 900 });
    await expect(page.getByTestId('v3-dock-panel')).toHaveAttribute('data-dock', 'right');
    const m = await measure(page);
    report(test.info().title, m);
    testInfo.annotations.push({ type: 'desktop 1440×900', description: `photo area ${pct(m.frameShare)}, picture ${pct(m.imageShare)} (3:2)` });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-1440x900-edit.png` });
    expect(m.fills).toBe(true);
    expect(m.frameShare).toBeGreaterThanOrEqual(0.6);
    const facts = await rowIsWhole(page);
    expect(facts.row.h, 'one line of words and buttons').toBeLessThanOrEqual(44);
    const top = (await page.locator('.v3-topbar').boundingBox())!;
    expect(top.height).toBeLessThanOrEqual(45);
    const panel = (await page.getByTestId('v3-dock-panel').boundingBox())!;
    expect(panel.width, 'and 320 px at 1440 wide').toBeGreaterThanOrEqual(316);
    expect(panel.width).toBeLessThanOrEqual(324);
  });

});

test.describe('tablet photo size', () => {
  test.skip(({ isMobile }) => isMobile, 'a touch tablet held sideways, emulated on the desktop project');
  test.use({ hasTouch: true });

  // With 48 px targets (top bar, photo row on two lines, Jobs) and the 300 px panel docked, about 46% is what the stage
  // holds; a landscape picture there is bound by the stage's width. Collapsing the panel gives the photo the width.
  test('tablet held sideways 1024×768: the photo area is the biggest thing, at least 44% of the window', async ({ page }, testInfo) => {
    await openEditAt(page, { width: 1024, height: 768 });
    await expect(page.locator('.v3-shell')).toHaveAttribute('data-layout', 'tablet');
    const m = await measure(page);
    report(test.info().title, m);
    testInfo.annotations.push({ type: 'tablet 1024×768', description: `photo area ${pct(m.frameShare)}, picture ${pct(m.imageShare)} (3:2)` });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/tablet-1024x768-edit.png` });
    expect(m.fills).toBe(true);
    expect(m.frameShare).toBeGreaterThanOrEqual(0.44);
    // Every photo button is on screen (the row wraps rather than scrolling), with the zoom level showing.
    await rowIsWhole(page);
    await expect(page.locator('.v3-photo-row .v3-zoom-level')).toBeVisible();
    const panel = (await page.getByTestId('v3-dock-panel').boundingBox())!;
    expect(m.frame.width * m.frame.height).toBeGreaterThan(panel.width * panel.height);
    // The histogram is fixed at the panel's foot on a tablet too, always shown (owner's vision board, 1 Dec).
    await expect(page.getByTestId('v3-histogram')).toBeVisible();
  });
});

test.describe('phone photo size', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone layout');

  test('phone 390×844 at rest: the sheet peeks and a portrait photo keeps at least 45% of the height', async ({ page }, testInfo) => {
    await openEditAt(page, { width: 390, height: 844 }, { width: 800, height: 1200 });
    await expect(page.getByTestId('v3-edit-sheet')).toHaveAttribute('data-sheet', 'peek');
    const m = await measure(page);
    report(test.info().title, m);
    testInfo.annotations.push({ type: 'phone portrait photo', description: `photo area height ${pct(m.frameHeightShare)}, picture height ${pct(m.imageHeightShare)}` });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-390x844-edit.png` });
    expect(m.fills).toBe(true);
    expect(m.imageHeightShare).toBeGreaterThanOrEqual(0.45);
    // Messages wait under the photo (over the sheet), never over it.
    const messages = (await page.locator('.v3-messages').boundingBox())!;
    expect(messages.y).toBeGreaterThanOrEqual(m.frame.y + m.frame.height - 1);
  });

  test('phone 390×844 at rest: a landscape photo is as wide as the screen allows', async ({ page }, testInfo) => {
    await openEditAt(page, { width: 390, height: 844 });
    await expect(page.getByTestId('v3-edit-sheet')).toHaveAttribute('data-sheet', 'peek');
    const m = await measure(page);
    report(test.info().title, m);
    testInfo.annotations.push({ type: 'phone landscape photo', description: `picture ${Math.round(m.image.width)}×${Math.round(m.image.height)} px, height ${pct(m.imageHeightShare)}` });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone-390x844-edit-landscape-photo.png` });
    expect(m.fills).toBe(true);
    expect(m.image.width).toBeGreaterThanOrEqual(m.view.width - 2);
  });
});

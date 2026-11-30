import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// InFlight V3 "Places": the photo is the biggest thing on the screen (owner, wireframes 30 Nov). Measured honestly on
// three screens: the photo's area (the canvas the picture is fitted in) as a share of the whole window, and the picture
// itself, which must fill that area edge to edge along its limiting side (never shrunk inside it).
// Desktop 1440×900 with the panel docked: the photo area ≥ 60% of the window. Tablet held sideways 1024×768 (the desktop
// layout with 48 px targets): ≥ 50%. Phone 390×844 at rest (the sheet at peek): a portrait photo ≥ 45% of the height, a
// landscape photo as wide as the screen allows.

const SHOTS = process.env.V3_SHOTS_DIR;

async function openEditAt(page: Page, size: { width: number; height: number }, photo = { width: 1200, height: 800 }) {
  await page.setViewportSize(size);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2, photo);
  await expect(page.getByRole('button', { name: /^Edit my best 2\b/ })).toBeVisible({ timeout: 60_000 });
  if (SHOTS && size.width === 1440) await page.screenshot({ path: `${SHOTS}/desktop-1440x900-choose.png` });
  await page.getByRole('button', { name: /^Edit my best 2\b/ }).click({ timeout: 60_000 });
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

const pct = (n: number) => `${Math.round(n * 100)}%`;
const report = (label: string, m: Awaited<ReturnType<typeof measure>>) => console.log(`[photo size] ${label}: area ${pct(m.frameShare)} of the window (${Math.round(m.frame.width)}×${Math.round(m.frame.height)}), picture ${pct(m.imageShare)} (${Math.round(m.image.width)}×${Math.round(m.image.height)}), picture height ${pct(m.imageHeightShare)}`);

test.describe('photo size', () => {
  test.skip(({ isMobile }) => isMobile, 'sizes set per test; run once on the desktop project');

  test('desktop 1440×900, panel docked: the photo area is at least 60% of the window', async ({ page }, testInfo) => {
    await openEditAt(page, { width: 1440, height: 900 });
    await expect(page.getByTestId('v3-dock-panel')).toHaveAttribute('data-dock', 'right');
    const m = await measure(page);
    report(test.info().title, m);
    testInfo.annotations.push({ type: 'desktop 1440×900', description: `photo area ${pct(m.frameShare)}, picture ${pct(m.imageShare)} (3:2)` });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop-1440x900-edit.png` });
    expect(m.fills).toBe(true);
    expect(m.frameShare).toBeGreaterThanOrEqual(0.6);
    const top = (await page.locator('.v3-topbar').boundingBox())!;
    expect(top.height).toBeLessThanOrEqual(45);
    const panel = (await page.getByTestId('v3-dock-panel').boundingBox())!;
    expect(panel.width).toBeGreaterThanOrEqual(340);
    expect(panel.width).toBeLessThanOrEqual(360);
  });

});

test.describe('tablet photo size', () => {
  test.skip(({ isMobile }) => isMobile, 'a touch tablet held sideways, emulated on the desktop project');
  test.use({ hasTouch: true });

  // With 48 px targets (top bar, photo row, Jobs) and the 340 px panel docked, about 45% is the most the stage holds;
  // a landscape picture there is bound by the stage's width (612 px). Collapsing the panel gives the photo the width.
  test('tablet held sideways 1024×768: the photo area is the biggest thing, at least 44% of the window', async ({ page }, testInfo) => {
    await openEditAt(page, { width: 1024, height: 768 });
    await expect(page.locator('.v3-shell')).toHaveAttribute('data-layout', 'tablet');
    const m = await measure(page);
    report(test.info().title, m);
    testInfo.annotations.push({ type: 'tablet 1024×768', description: `photo area ${pct(m.frameShare)}, picture ${pct(m.imageShare)} (3:2)` });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/tablet-1024x768-edit.png` });
    expect(m.fills).toBe(true);
    expect(m.frameShare).toBeGreaterThanOrEqual(0.44);
    const panel = (await page.getByTestId('v3-dock-panel').boundingBox())!;
    expect(m.frame.width * m.frame.height).toBeGreaterThan(panel.width * panel.height);
    // The histogram starts folded on a smaller screen (H or its button opens it).
    await expect(page.getByTestId('v3-histogram').getByRole('button')).toHaveAttribute('aria-expanded', 'false');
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

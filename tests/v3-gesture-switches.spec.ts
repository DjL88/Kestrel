import { expect, test, type Page } from '@playwright/test';
import { addEditPhotos } from './v3-edit-helpers';

// Settings › Gestures has had four switches (swipe, pinch, double-tap, hold), but the photo ignored them: turning one
// off changed nothing. Each now does what it says, on the phone's large view and in Edit; the ▲ ▼ buttons, the zoom
// buttons and the keys always work. Drawn photos; touch through Chromium's own input.

async function touchOn(page: Page, selector: string, kind: 'swipe-up' | 'pinch-out' | 'double-tap' | 'hold') {
  const box = (await page.locator(selector).first().boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, touchPoints: { x: number; y: number; id?: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints } as never);
  if (kind === 'swipe-up') {
    await send('touchStart', [{ x, y: y + 80 }]);
    for (let k = 1; k <= 6; k += 1) await send('touchMove', [{ x, y: y + 80 - k * 30 }]);
    await send('touchEnd', []);
  } else if (kind === 'pinch-out') {
    await send('touchStart', [{ x: x - 20, y, id: 1 }, { x: x + 20, y, id: 2 }]);
    for (let k = 1; k <= 6; k += 1) await send('touchMove', [{ x: x - 20 - k * 5, y, id: 1 }, { x: x + 20 + k * 5, y, id: 2 }]);
    await send('touchEnd', []);
  } else if (kind === 'double-tap') {
    for (let k = 0; k < 2; k += 1) { await send('touchStart', [{ x, y }]); await send('touchEnd', []); }
  } else {
    await send('touchStart', [{ x, y }]);
    await page.waitForTimeout(900);
    return async () => { await send('touchEnd', []); await cdp.detach(); };
  }
  await cdp.detach();
  return async () => {};
}

const allOff = (page: Page) => page.addInitScript(() => {
  try { localStorage.setItem('inflight.v3.settings', JSON.stringify({ gestures: { swipe: false, pinch: false, doubleTap: false, hold: false } })); } catch { /* fails soft */ }
});

test('Settings › Gestures off: no swipe, pinch, double-tap or hold on the photo; the buttons still work', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  await allOff(page);
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 3);
  await page.getByLabel('Stack bursts').uncheck();
  await page.getByTestId('v3-tile').first().tap();
  const large = page.getByTestId('v3-large');
  await expect(large.getByText(/^1 of 3/)).toBeVisible();
  await touchOn(page, '.v3-large-picture', 'swipe-up');
  await touchOn(page, '.v3-large-picture', 'pinch-out');
  await touchOn(page, '.v3-large-picture', 'double-tap');
  await page.waitForTimeout(400);
  await expect(large.getByText(/^1 of 3/), 'swipe is off: still the first photo').toBeVisible();
  await expect(large.getByText(/Zoom (1[5-9]\d|[2-9]\d\d)%/), 'pinch and double-tap are off: not zoomed').toHaveCount(0);
  await page.keyboard.press('Escape');

  // Edit: hold shows nothing different, double-tap does not zoom.
  await page.getByRole('button', { name: /^Edit 3 picks?\b/ }).first().click({ timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const level = await page.getByTestId('v3-zoom-level').textContent();
  await touchOn(page, '.v3-edit-place .v3-frame', 'double-tap');
  await page.waitForTimeout(400);
  await expect(page.getByTestId('v3-zoom-level')).toHaveText(level!);
  const release = await touchOn(page, '.v3-edit-place .v3-frame', 'hold');
  await expect(page.getByTestId('v3-view-label'), 'hold is off: still After').toHaveText('After');
  await release();
});

test('Settings › Gestures on (the default): a hold shows Before and a double-tap zooms in Edit', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await addEditPhotos(page, 2);
  await page.getByRole('button', { name: /^Edit 2 picks?\b/ }).first().click({ timeout: 90_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  const release = await touchOn(page, '.v3-edit-place .v3-frame', 'hold');
  await expect(page.getByTestId('v3-view-label')).toHaveText('Before');
  await release();
  await expect(page.getByTestId('v3-view-label')).toHaveText('After');
  await touchOn(page, '.v3-edit-place .v3-frame', 'double-tap');
  await expect(page.getByTestId('v3-zoom-level')).toHaveText('Zoom 100%');
});

import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';
import { openV3SettingsTab } from './v3-menu-helpers';

// Owner, 1 Dec: a two-finger tap on the photo turns full screen on and off, in place of the three-finger tap V2 planned
// (iOS and Android keep three fingers for themselves). Where the browser refuses full screen, Focus hides the panels
// instead, and the same tap brings them back. A pinch is never a tap, and Settings › Gestures can turn it off. Two
// fingers through Chromium's own touch input (CDP), each event with its own time. Drawn photos.

async function twoFingers(cdp: CDPSession, x: number, y: number, { spread = 0, ms = 120 } = {}) {
  const t0 = Date.now() / 1000;
  const send = (type: string, touchPoints: { x: number; y: number; id: number }[], at: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: t0 + at / 1000 } as never);
  const sent = [send('touchStart', [{ x: x - 30, y, id: 1 }, { x: x + 30, y, id: 2 }], 0)];
  if (spread) for (let k = 1; k <= 6; k += 1) sent.push(send('touchMove', [{ x: x - 30 - (spread * k) / 6, y, id: 1 }, { x: x + 30 + (spread * k) / 6, y, id: 2 }], k * 16));
  sent.push(send('touchEnd', [], spread ? 6 * 16 + 8 : ms));
  await Promise.all(sent);
}

/** Full screen, or Focus where the browser refused it: either way the photo has the screen. */
async function photoAlone(page: Page) {
  const full = await page.locator('.v3-edit-centre').getAttribute('data-full-screen');
  const focus = await page.getByTestId('v3-edit').getAttribute('data-focus');
  return full === 'true' || focus === 'true';
}

async function centreOf(page: Page) {
  const box = (await page.locator('.v3-edit-place .v3-frame').first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('two-finger tap: full screen on, and off again; a pinch is never a tap', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  await openEdit(page, 2, { rest: true });
  const cdp = await page.context().newCDPSession(page);
  const { x, y } = await centreOf(page);
  expect(await photoAlone(page)).toBe(false);

  await twoFingers(cdp, x, y);
  await expect.poll(() => photoAlone(page), { message: 'a two-finger tap gives the photo the screen' }).toBe(true);
  testInfo.annotations.push({
    type: 'mode',
    description: (await page.locator('.v3-edit-centre').getAttribute('data-full-screen')) === 'true' ? 'browser full screen' : 'Focus (full screen refused here)',
  });
  const { x: x2, y: y2 } = await centreOf(page);
  await twoFingers(cdp, x2, y2);
  await expect.poll(() => photoAlone(page), { message: 'and the same tap gives it back' }).toBe(false);

  // A pinch (the fingers move apart) zooms and never toggles full screen.
  await twoFingers(cdp, x, y, { spread: 60 });
  await page.waitForTimeout(400);
  expect(await photoAlone(page)).toBe(false);
  // Fingers held too long are not a tap either.
  await twoFingers(cdp, x, y, { ms: 700 });
  await page.waitForTimeout(300);
  expect(await photoAlone(page)).toBe(false);
  await cdp.detach();
});

test('Settings › Gestures › Two-finger tap off: the tap does nothing, and the switch says so in words', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'touch gestures are checked on the phone project');
  await page.addInitScript(() => {
    try { localStorage.setItem('inflight.v3.settings', JSON.stringify({ gestures: { twoFingerTap: false } })); } catch { /* fails soft */ }
  });
  await openEdit(page, 2, { rest: true });
  const cdp = await page.context().newCDPSession(page);
  const { x, y } = await centreOf(page);
  await twoFingers(cdp, x, y);
  await page.waitForTimeout(400);
  expect(await photoAlone(page)).toBe(false);
  await cdp.detach();
  // The switch is in Settings › Peripherals › Gestures, in words.
  await openV3SettingsTab(page, 'peripherals');
  const toggle = page.getByRole('switch', { name: 'Two-finger tap for full screen' });
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
});

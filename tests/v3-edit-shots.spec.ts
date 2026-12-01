import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Screenshots of P5's key Edit states for the owner's review (synthetic drawn photos only). Runs only when
// P5_SHOTS names a folder: `P5_SHOTS=/path npx playwright test tests/v3-edit-shots.spec.ts`.
const dir = process.env.P5_SHOTS;

test('Edit screenshots', async ({ page }, testInfo) => {
  test.skip(!dir, 'screenshots only when P5_SHOTS is set');
  const phone = testInfo.project.name === 'phone';
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await openEdit(page, 4);
  await expect(page.getByRole('switch').first()).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);
  const shot = (name: string) => page.screenshot({ path: `${dir}/${phone ? 'phone' : 'desktop'}-${name}.png` });
  await shot('01-auto');
  if (phone) {
    await page.getByTestId('v3-sheet-grip').click();
    await shot('02-sheet-full');
    await page.getByTestId('v3-sheet-grip').click();
    await shot('03-sheet-peek');
    await page.getByTestId('v3-sheet-grip').click();
    await page.getByTestId('v3-compare').click();
    await shot('04-compare');
    return;
  }
  await page.getByTestId('v3-view-menu').click();
  await page.getByTestId('v3-overlay-select').selectOption('thirds');
  await page.getByTestId('v3-shapes').click();
  await shot('02-marks-shapes');
  await page.keyboard.press('m');
  await page.getByTestId('v3-compare').click();
  await shot('03-compare');
  await page.getByTestId('v3-compare').click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('2');
  await page.waitForTimeout(600);
  await shot('04-zoom-200-navigator');
  await page.keyboard.press('0');
  const fix = page.getByTestId('v3-sky-fix-open');
  if (await fix.count()) { await fix.click(); await shot('05-sky-fix'); await page.keyboard.press('Escape'); }
  await page.keyboard.press('g');
  await shot('06-picks-grid');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F6');
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  await shot('07-filmstrip-adjust');
});

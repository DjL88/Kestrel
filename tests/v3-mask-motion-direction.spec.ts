import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('Motion blur direction drags without saving until release and retains the angle slider', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  if (phone) await page.setViewportSize({ width: 320, height: 667 });
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  await page.getByTestId('v3-mask-motion-blur').locator('summary').click();
  const dial = page.getByTestId('v3-mask-motion-dial');
  const amount = page.getByTestId('v3-mask-motion-amount').getByRole('slider');
  const angle = page.getByTestId('v3-mask-motion-angle').getByRole('slider');
  await expect(dial).toHaveAttribute('data-active', 'no');
  await expect(angle).toBeDisabled();
  await amount.press('ArrowRight');
  await expect(dial).toHaveAttribute('data-active', 'yes');
  await expect(angle).toHaveValue('0');
  await dial.scrollIntoViewIfNeeded();
  // Keep the direction change separate from the existing mask-history coalescing window.
  await page.waitForTimeout(800);
  const box = (await dial.boundingBox())!;
  let x = box.x + box.width / 2, y = box.y + box.height / 2;
  const touch = phone ? await page.context().newCDPSession(page) : null;
  const down = async () => {
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 15, y }] });
    else { await page.mouse.move(x + 15, y); await page.mouse.down(); }
  };
  const move = async (nx: number, ny: number) => {
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: nx, y: ny }] });
    else await page.mouse.move(nx, ny);
  };

  await down();
  await move(x, y + 36); // pointer capture keeps rotating even outside the dial
  await expect(dial).toHaveAttribute('data-angle', '90');
  await move(x - 12, y + 12);
  await expect(dial).toHaveAttribute('data-angle', '135');
  await expect(angle).toHaveValue('0'); // local axis only, no exact render on each move
  if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  else await page.mouse.up();
  await expect(angle).toHaveValue('135');
  // Undo through the editor command, also available to an external keyboard on a phone.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Control+z');
  await expect(angle).toHaveValue('0');
  await expect(amount).toHaveValue('1'); // exactly one Undo for both drag moves

  if (touch) {
    await dial.scrollIntoViewIfNeeded();
    const afterUndo = (await dial.boundingBox())!;
    x = afterUndo.x + afterUndo.width / 2;
    y = afterUndo.y + afterUndo.height / 2;
    await down();
    await move(x, y + 12);
    await expect(dial).toHaveAttribute('data-angle', '90');
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect(dial).toHaveAttribute('data-angle', '0');
    await expect(angle).toHaveValue('0');
    await touch.detach();
  }
  await angle.press('ArrowRight');
  await expect(dial).toHaveAttribute('data-angle', '1');
  await page.getByTestId('v3-mask-motion-angle').getByRole('button', { name: /type/i }).click();
  const typed = page.getByTestId('v3-mask-motion-angle-type');
  await typed.fill('45');
  await typed.press('Enter');
  await expect(angle).toHaveValue('45');
  await expect(dial).toHaveAttribute('data-angle', '45');
});

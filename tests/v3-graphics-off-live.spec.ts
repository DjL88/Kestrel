import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';
import { openV3SettingsTab } from './v3-menu-helpers';

async function chooseGraphics(page: Page, value: 'Off' | 'Auto') {
  await openV3SettingsTab(page, 'appearance');
  const choice = page.getByTestId('v3-graphics').getByRole('radio', { name: value, exact: true });
  await choice.check();
  await expect(choice).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-settings')).toBeHidden();
}

test('Graphics Off suppresses GPU requests without stopping exact edits or Undo', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the desktop Edit panel exercises the graphics choice');
  await page.addInitScript(() => {
    localStorage.setItem('kestrel.flag.gpu-finish', '1');
    // Count requests whether or not the test machine has a usable graphics adapter.
    const observed = window as unknown as { liveGraphicsRequests: number };
    observed.liveGraphicsRequests = 0;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      if (type === 'webgl2') observed.liveGraphicsRequests += 1;
      return Reflect.apply(getContext, this, [type, ...args]);
    } as typeof getContext;
  });
  const requests = () => page.evaluate(() => (window as unknown as { liveGraphicsRequests: number }).liveGraphicsRequests);

  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  const slider = page.getByTestId('v3-adj-exposure').getByRole('slider');
  const canvas = page.getByTestId('v3-live-preview');
  const state = page.getByTestId('v3-render-state');
  await expect(canvas).toHaveAttribute('data-proxy', 'yes');
  const original = await slider.inputValue();

  await chooseGraphics(page, 'Off');
  await expect(canvas).toHaveAttribute('data-proxy', 'yes');
  const beforeOff = await requests();
  const priorExact = await state.getAttribute('data-seq');
  await slider.focus();
  await page.keyboard.down('ArrowRight');
  await expect(state).toHaveAttribute('data-draft', 'yes');
  // Let the animation-frame draft callback run if it was incorrectly scheduled.
  await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await requests(), 'no WebGL2 request while Off').toBe(beforeOff);
  await expect(canvas).not.toHaveClass(/is-showing/);
  await expect(page.getByText('No live preview here: the exact picture follows.', { exact: true })).toBeVisible();
  await page.keyboard.up('ArrowRight');
  await expect(state).not.toHaveAttribute('data-seq', priorExact!);
  await expect(state).toHaveAttribute('data-render', 'exact');
  await expect(slider).not.toHaveValue(original);
  await page.getByTestId('v3-undo').click();
  await expect(slider).toHaveValue(original);
  await expect(state).toHaveAttribute('data-render', 'exact');

  await chooseGraphics(page, 'Auto');
  await slider.focus();
  await page.keyboard.down('ArrowRight');
  await expect.poll(requests, { message: 'Auto tries live graphics again' }).toBeGreaterThan(beforeOff);
  await page.keyboard.up('ArrowRight');
});

import { expect, test } from '@playwright/test';
import type { V3Engine } from '../src/v3/contract';
import { addEditPhotos } from './v3-edit-helpers';

type SpeedWindow = Window & { releaseEdits(): void; __inflightV3: { engine: V3Engine } };

test('Jobs Stop cancels the batch but lets the photo on screen finish preparing', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'the desktop Jobs tray is used here');
  await page.addInitScript(() => {
    // One slot, held at a real worker boundary so switching and stopping cannot race a fast JPEG.
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 4 });
    const real = Worker.prototype.postMessage;
    const held: (() => void)[] = [];
    let pause = true;
    Worker.prototype.postMessage = function (message: { type?: string }, options?: StructuredSerializeOptions | Transferable[]) {
      const send = () => Reflect.apply(real, this, options === undefined ? [message] : [message, options]);
      if (pause && message?.type === 'analyse') held.push(send); else send();
    };
    (window as unknown as SpeedWindow).releaseEdits = () => { pause = false; for (const send of held.splice(0)) send(); };
  });
  const stages = () => page.evaluate(() => Object.fromEntries(
    (window as unknown as SpeedWindow).__inflightV3.engine.snapshot().photos.map((p) => [p.name, p.edit.status]),
  ));
  await page.goto('/v3.html?v3speed=1');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  await addEditPhotos(page, 3);
  await page.getByRole('button', { name: /^Edit 3 picks?\b/ }).click();
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect.poll(async () => Object.values(await stages()).sort()).toEqual(['editing', 'queued', 'queued']);
  const first = await page.getByTestId('v3-edit-image').getAttribute('alt');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('v3-edit-image')).not.toHaveAttribute('alt', first!);
  const selected = (await page.getByTestId('v3-edit-image').getAttribute('alt'))!;
  expect((await stages())[selected]).toBe('queued');
  await page.getByTestId('v3-jobs-toggle').click();
  await page.getByTestId('v3-running-job').filter({ hasText: 'Editing your best' }).getByTestId('v3-job-stop').click();
  await page.getByTestId('v3-job-stop-yes').click();
  expect((await stages())[selected], 'the current photo must still be queued after Stop').toBe('queued');
  await page.evaluate(() => (window as unknown as SpeedWindow).releaseEdits());
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 45_000 });
  expect((await stages())[selected]).toMatch(/ready|left-as-shot/);
  expect(Object.values(await stages()).filter((s) => s === 'none')).toHaveLength(1);
});

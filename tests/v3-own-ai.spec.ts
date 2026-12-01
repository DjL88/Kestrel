import { expect, test, type Page } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';

/**
 * V3 Settings › Your own AI: off by default; set up a model "on this computer" (a stand-in for Ollama); Test connection
 * lists models and sends no photo; sending a preview is its own switch, off until switched on; the key is never written to
 * plain storage (a browser keeps it for this session and says so); Forget removes it all.
 */
/** Settings: on a phone it is in the top bar's ⋯ menu, on a computer in the rail. */
async function openSettings(page: Page) {
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) {
    await more.click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
  } else {
    await page.getByTestId('v3-settings-button').click();
  }
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  await openV3SettingsTab(page, 'own');
}

test('Your own AI: off by default, set up, tested without a photo, preview switch separate, key never in plain storage', async ({ page }) => {
  await page.route('**/*.onnx*', (route) => route.abort());
  const asked: { method: string; path: string; body: string | null; auth?: string }[] = [];
  await page.route('http://localhost:11434/**', async (route) => {
    const request = route.request();
    asked.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postData(), auth: request.headers().authorization });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ data: [{ id: 'qwen2.5vl' }] }) });
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openSettings(page);

  const section = page.getByTestId('v3-own-ai');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByTestId('v3-own-ai-off')).toBeVisible();
  await section.getByTestId('v3-own-ai-set-up').click();
  const form = section.getByTestId('v3-own-ai-form');
  await form.getByRole('button', { name: 'Ollama' }).click();
  await expect(form.getByTestId('v3-own-ai-key-place')).toHaveAttribute('data-place', 'session');
  await expect(form.getByTestId('v3-own-ai-key-place')).toContainText('until you close this tab');
  await form.getByTestId('v3-own-ai-key').fill('sk-local-test');
  await form.getByTestId('v3-own-ai-model').fill('qwen2.5vl');
  await form.getByTestId('v3-own-ai-save').click();

  await expect(section.getByTestId('v3-own-ai-saved')).toBeVisible();
  await expect(section).toContainText('localhost:11434 · qwen2.5vl');
  // Sending a preview is its own switch, off by default, naming the destination.
  const send = section.getByTestId('v3-own-ai-send');
  await expect(send).not.toBeChecked();
  await expect(section).toContainText('Allow sending a preview to localhost:11434');
  await expect(section).toContainText('no photo is sent until you switch this on');

  await section.getByTestId('v3-own-ai-test').click();
  await expect(section.getByTestId('v3-own-ai-status')).toHaveText('Your AI answered. No photo was sent.');
  expect(asked).toEqual([{ method: 'GET', path: '/v1/models', body: null, auth: 'Bearer sk-local-test' }]);

  await send.check();
  await expect(send).toBeChecked();
  const stored = await page.evaluate(() => ({ local: localStorage.getItem('kestrel.ai.v1'), session: sessionStorage.getItem('kestrel.secret.ai.byo.key') }));
  expect(stored.local).not.toContain('sk-local-test');
  expect(JSON.parse(stored.local ?? '{}')).toMatchObject({ kind: 'openai', model: 'qwen2.5vl', consent: 'review-1@http://localhost:11434/v1' });
  expect(stored.session).toBe('sk-local-test');

  await section.getByTestId('v3-own-ai-forget').click();
  await expect(section.getByTestId('v3-own-ai-off')).toBeVisible();
  await expect.poll(() => page.evaluate(() => [localStorage.getItem('kestrel.ai.v1'), sessionStorage.getItem('kestrel.secret.ai.byo.key')])).toEqual([null, null]);
});

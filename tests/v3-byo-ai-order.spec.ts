import { expect, test, type Page, type Route } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';
import { openV3SettingsTab } from './v3-menu-helpers';

/**
 * Bring your own AI with more than one provider (owner, 2 Dec 2026), against stand-ins for the providers (no real keys,
 * nothing leaves the test): Find models lists the provider's own models, leaves out those not for photos, and chooses
 * the cheapest that takes photos; providers go in the person's order; Second opinion asks the first allowed one and,
 * only when it says the credit has run out, the next, and says so.
 */
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });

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

test('Your own AI: Find models chooses the cheapest that takes photos; two providers in the person\'s order', async ({ page }) => {
  await page.route('**/*.onnx*', (route) => route.abort());
  const listed: string[] = [];
  await page.route('https://api.openai.com/**', async (route) => {
    listed.push(`${route.request().method()} ${new URL(route.request().url()).pathname} ${route.request().headers().authorization ?? ''}`);
    await json(route, { data: [{ id: 'gpt-4o' }, { id: 'gpt-5-nano' }, { id: 'text-embedding-3-small' }, { id: 'a-model-nobody-knows' }] });
  });
  await page.route('https://api.anthropic.com/**', (route) => json(route, { data: [
    { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', capabilities: { image_input: { supported: true } } },
    { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', capabilities: { image_input: { supported: true } } },
  ] }));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openSettings(page);
  const section = page.getByTestId('v3-own-ai');
  await section.scrollIntoViewIfNeeded();

  // OpenAI: a key, then its own list of models. No photo is sent.
  await section.getByTestId('v3-own-ai-set-up').click();
  await section.getByTestId('v3-own-ai-provider-openai').click();
  const form = section.getByTestId('v3-own-ai-form');
  await expect(form.getByTestId('v3-own-ai-key-page')).toHaveAttribute('href', 'https://platform.openai.com/api-keys');
  await expect(form.getByTestId('v3-own-ai-key-page')).toHaveAttribute('target', '_blank');
  await expect(form.getByTestId('v3-own-ai-find')).toBeDisabled();
  await form.getByTestId('v3-own-ai-key').fill('sk-test-not-a-key');
  await form.getByTestId('v3-own-ai-find').click();
  await expect(form.getByTestId('v3-own-ai-models-note')).toHaveText('Models to choose from: 3. The cheapest that takes photos is chosen for you.');
  const models = form.getByTestId('v3-own-ai-models');
  await expect(models.getByRole('radio')).toHaveCount(3);
  await expect(models.getByRole('radio', { name: /gpt-5-nano/ })).toBeChecked();
  await expect(models).toContainText('gpt-5-nano · takes photos · cheapest known');
  await expect(models).toContainText('a-model-nobody-knows · not known to take photos');
  await expect(models).not.toContainText('embedding');
  await expect(form.getByTestId('v3-own-ai-model')).toHaveValue('gpt-5-nano');
  expect(listed).toEqual(['GET /v1/models Bearer sk-test-not-a-key']);
  await form.getByTestId('v3-own-ai-save').click();

  // Claude: the list says which take photos; Haiku is the cheapest.
  await section.getByTestId('v3-own-ai-set-up').click();
  await expect(section.getByTestId('v3-own-ai-set-up')).toHaveCount(0);
  await section.getByTestId('v3-own-ai-provider-anthropic').click();
  await section.getByTestId('v3-own-ai-key').fill('sk-ant-test-not-a-key');
  await section.getByTestId('v3-own-ai-find').click();
  await expect(section.getByTestId('v3-own-ai-model')).toHaveValue('claude-haiku-5-5');
  await section.getByTestId('v3-own-ai-save').click();

  // In the person's order: OpenAI first; move Claude up.
  const rows = section.getByTestId('v3-own-ai-list').getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('OpenAI');
  await expect(rows.first()).toContainText('Used first');
  await expect(section.getByTestId('v3-own-ai-order-note')).toContainText('asks the next one and tells you');
  await section.getByRole('button', { name: 'Move Anthropic Claude up' }).click();
  await expect(rows.first()).toContainText('Anthropic Claude');
  const order = await page.evaluate(() => JSON.parse(localStorage.getItem('inflight.v3.ai.providers.v1') ?? '{}').entries.map((e: { provider: string }) => e.provider));
  expect(order).toEqual(['anthropic', 'openai']);
  // Nothing is allowed to receive a photo yet, and no key is in plain storage.
  await expect(section.getByTestId('v3-own-ai-send').first()).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('inflight.v3.ai.providers.v1'))).not.toContain('not-a-key');
});

test('Second opinion: the first allowed provider has no credit left, so the next is asked, and the note says so', async ({ page }) => {
  test.setTimeout(240_000);
  await page.route('**/*.onnx*', (route) => route.abort());
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('inflight.v3.ai.providers.v1', JSON.stringify({ entries: [
      { provider: 'openai', model: 'gpt-5-nano', consent: 'review-1@https://api.openai.com/v1' },
      { provider: 'mistral', model: 'pixtral-12b', consent: null },
      { provider: 'custom', model: 'qwen2.5vl', baseUrl: 'http://localhost:11434/v1', consent: 'review-1@http://localhost:11434/v1' },
    ] }));
    sessionStorage.setItem('kestrel.secret.ai.byo.key.openai', 'sk-test-not-a-key');
    sessionStorage.setItem('kestrel.secret.ai.byo.key.mistral', 'mistral-test-not-a-key');
  });
  const asked: string[] = [];
  await page.route('https://api.openai.com/v1/chat/completions', async (route) => {
    asked.push('openai');
    await json(route, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota.' } }, 429);
  });
  // Mistral is set up but not allowed to receive a photo: it must never be asked.
  await page.route('https://api.mistral.ai/**', async (route) => { asked.push('mistral'); await json(route, {}, 500); });
  await page.route('http://localhost:11434/v1/chat/completions', async (route) => {
    asked.push('local');
    await json(route, { choices: [{ message: { content: JSON.stringify({ summary: 'A little cool.', points: [], suggestion: { warmth: 0.2 } }) } }] });
  });
  await openEdit(page, 1);
  const card = page.getByTestId('v3-second-opinion');
  await card.scrollIntoViewIfNeeded();
  await card.getByTestId('v3-second-opinion-ask').press('Enter');
  await expect(card.getByTestId('v3-second-opinion-result')).toContainText('A little cool');
  await expect(card.getByTestId('v3-second-opinion-moved')).toHaveText('OpenAI said there’s no credit left, so localhost:11434 was asked instead.');
  expect(asked).toEqual(['openai', 'local']);
});

test('Sign in with OpenRouter: its page in a pop-up, the code back to InFlight, swapped for a key; models found; nothing in plain storage', async ({ page, context }) => {
  await page.route('**/*.onnx*', (route) => route.abort());
  const exchanged: Record<string, string>[] = [];
  // A stand-in for OpenRouter's sign-in page: it sends the person straight back with a one-time code and the same state.
  await context.route('https://openrouter.ai/auth**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body:
    '<script>var p=new URLSearchParams(location.search);location.href=p.get("callback_url")+"?code=one-time-code&state="+encodeURIComponent(p.get("state"));</script>' }));
  await context.route('https://openrouter.ai/api/v1/auth/keys', async (route) => {
    exchanged.push(route.request().postDataJSON());
    await json(route, { key: 'sk-or-test-made-for-inflight' });
  });
  await context.route('https://openrouter.ai/api/v1/models', (route) => json(route, { data: [
    { id: 'a/vision', name: 'Vision', pricing: { prompt: '0.0000002' }, architecture: { input_modalities: ['text', 'image'] } },
  ] }));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await openSettings(page);
  const section = page.getByTestId('v3-own-ai');
  await section.scrollIntoViewIfNeeded();
  await section.getByTestId('v3-own-ai-set-up').click();
  await section.getByTestId('v3-own-ai-provider-openrouter').click();
  await section.getByTestId('v3-own-ai-sign-in').click();
  await expect(section.getByTestId('v3-own-ai-models-note')).toContainText('Signed in. OpenRouter made a key for InFlight.', { timeout: 15_000 });
  await expect(section.getByTestId('v3-own-ai-model')).toHaveValue('a/vision');
  expect(exchanged).toHaveLength(1);
  expect(exchanged[0]).toMatchObject({ code: 'one-time-code', code_challenge_method: 'S256' });
  expect(exchanged[0].code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await section.getByTestId('v3-own-ai-save').click();
  await expect(section.getByTestId('v3-own-ai-row-openrouter')).toBeVisible();
  const stored = await page.evaluate(() => ({ list: localStorage.getItem('inflight.v3.ai.providers.v1'), key: sessionStorage.getItem('kestrel.secret.ai.byo.key.openrouter') }));
  expect(stored.list).not.toContain('sk-or-test');
  expect(stored.key).toBe('sk-or-test-made-for-inflight');
});

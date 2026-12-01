import { expect, test, type Page } from '@playwright/test';

// Runs on the Vite dev server (`npm run test:e2e:dev`). The private preview's single sign-on (owner, 1 Dec 2026) against
// a stubbed gate: the app asks /V2Proto/session/google-credential once, by POST, with no token in any URL, signs in with
// exactly the credential the gate handed over, offers "Continue as" when there is none, and offers the gate's sign-out.

test.beforeAll(async ({ request }) => {
  test.setTimeout(420_000);
  await request.get('/src/index.css', { timeout: 400_000 });
  await request.get('/src/v2/ui/v2.css', { timeout: 400_000 });
});

const CREDENTIAL = 'eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6Im93bmVyQGV4YW1wbGUudGVzdCJ9.c2lnbmF0dXJl';

async function stubGate(page: Page, credential: string | null) {
  const asks: { method: string; url: string }[] = [];
  const urls: string[] = [];
  page.on('request', (r) => urls.push(r.url()));
  await page.route('**/V2Proto/session/google-credential', async (route) => {
    asks.push({ method: route.request().method(), url: route.request().url() });
    const first = asks.length === 1;
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify({ email: 'owner@example.test', credential: first ? credential : null }) });
  });
  await page.route('**/V2Proto/signout', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Gate signed out</p>' }));
  return { asks, urls };
}

async function open(page: Page, query: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await page.goto(`/tests/harness/preview-sso.html?${query}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await expect(page.getByTestId('gate-result')).not.toBeEmpty({ timeout: 60_000 });
      return;
    } catch (error) { if (attempt >= 1) throw error; }
  }
}

test("V3 at /V2Proto/v3 signs in once with the gate's credential; the token never reaches a URL or storage", async ({ page }) => {
  test.setTimeout(180_000);
  const gate = await stubGate(page, CREDENTIAL);
  await open(page, 'at=/V2Proto/v3');
  await expect(page.getByTestId('gate-result')).toContainText('"kind":"signed-in"');
  expect(await page.evaluate(() => (window as unknown as { usedCredential: string }).usedCredential)).toBe(CREDENTIAL);
  expect(gate.asks).toEqual([{ method: 'POST', url: expect.stringMatching(/\/V2Proto\/session\/google-credential$/) }]);
  expect(gate.urls.some((u) => u.includes(CREDENTIAL))).toBe(false);
  expect(page.url()).not.toContain(CREDENTIAL);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain(CREDENTIAL);
});

test('V2 at /V2Proto/: no credential left, so sign-in offers "Continue as" the gate\'s account', async ({ page }) => {
  test.setTimeout(180_000);
  const gate = await stubGate(page, null);
  await open(page, 'at=/V2Proto/');
  await expect(page.getByTestId('gate-result')).toContainText('"kind":"offer"');
  const continueAs = page.getByTestId('preview-continue-as');
  await expect(continueAs).toHaveText('Continue as owner@example.test');
  await expect(continueAs).toBeFocused();
  expect(gate.asks).toHaveLength(1);
  expect(await page.evaluate(() => (window as unknown as { usedCredential: string | null }).usedCredential)).toBeNull();
});

test('a different account than the gate verified is signed out again and never used', async ({ page }) => {
  test.setTimeout(180_000);
  await stubGate(page, CREDENTIAL);
  await open(page, 'at=/V2Proto/v3&firebaseEmail=someone@else.test');
  await expect(page.getByTestId('gate-result')).toContainText('"kind":"offer"');
  expect(await page.evaluate(() => (window as unknown as { usedCredential: string }).usedCredential)).toBe('signed-out-again');
});

test('outside /V2Proto nothing asks the gate and no preview controls show', async ({ page }) => {
  test.setTimeout(180_000);
  const gate = await stubGate(page, CREDENTIAL);
  await open(page, 'at=/v3.html');
  await expect(page.getByTestId('gate-result')).toContainText('"kind":"not-here"');
  await expect(page.getByTestId('welcome-sign-in')).toBeVisible();
  await expect(page.getByTestId('preview-continue-as')).toHaveCount(0);
  await expect(page.getByTestId('preview-sign-out')).toHaveCount(0);
  expect(gate.asks).toHaveLength(0);
});

test('"Sign out of the preview too" goes to the gate\'s sign-out', async ({ page }) => {
  test.setTimeout(180_000);
  await stubGate(page, null);
  await open(page, 'at=/V2Proto/');
  await page.getByTestId('preview-sign-out').click();
  await expect(page).toHaveURL(/\/V2Proto\/signout$/);
  await expect(page.getByText('Gate signed out')).toBeVisible();
});

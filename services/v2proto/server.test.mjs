import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, mkdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createHmac } from 'node:crypto';

const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    server.close(() => resolve(port));
  });
});

test('anonymous visitors see login, never the private V2 app or assets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'v2proto-'));
  await mkdir(join(directory, 'assets'));
  await writeFile(join(directory, 'v2-proto.html'), 'PRIVATE BUILD CONTENT');
  await writeFile(join(directory, 'assets', 'app.js'), 'PRIVATE SCRIPT CONTENT');
  const port = await freePort();
  const child = spawn(process.execPath, ['services/v2proto/server.mjs'], {
    env: { ...process.env, PORT: String(port), V2PROTO_STATIC_ROOT: directory,
      V2PROTO_OWNER_EMAILS: 'owner@example.test', V2PROTO_GOOGLE_CLIENT_ID: 'test-client-id',
      V2PROTO_COOKIE_SECRET: 'a'.repeat(64), V2PROTO_ALLOWED_ORIGINS: 'https://preview.example.test' },
    stdio: 'ignore',
  });
  try {
    let response;
    for (let i = 0; i < 40; i++) {
      try { response = await fetch('http://127.0.0.1:' + port + '/V2Proto/'); break; }
      catch { await new Promise(r => setTimeout(r, 50)); }
    }
    assert.ok(response, 'server started');
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.match(page, /Sign in with Google to open the editor/);
    assert.doesNotMatch(page, /prototype|owner/i, 'the public gate uses neither word');
    assert.doesNotMatch(page, /PRIVATE BUILD CONTENT/);
    const asset = await fetch('http://127.0.0.1:' + port + '/V2Proto/assets/app.js');
    assert.equal(asset.status, 401);
    assert.doesNotMatch(await asset.text(), /PRIVATE SCRIPT CONTENT/);
    const wrongOrigin = await fetch('http://127.0.0.1:' + port + '/V2Proto/session', {
      method: 'POST', headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: 'forged' }),
    });
    assert.equal(wrongOrigin.status, 403);
    assert.equal(await wrongOrigin.text(), 'Forbidden');
    // The public site's origins (config/public-site.json) and V2PROTO_ALLOWED_ORIGINS pass the origin check and reach
    // token verification, which refuses the forged credential.
    const site = JSON.parse(await readFile(new URL('../../config/public-site.json', import.meta.url), 'utf8'));
    for (const origin of [site.origin, site.firebaseOrigin, 'https://preview.example.test']) {
      const fromSite = await fetch('http://127.0.0.1:' + port + '/V2Proto/session', {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: 'forged' }),
      });
      assert.equal(fromSite.status, 403, origin);
      assert.equal(await fromSite.text(), 'Not authorised', origin);
    }
    // Firebase Hosting forwards __session but strips other Cookie names.
    // Use a known test-only HMAC to exercise the authenticated request path
    // without mocking Google token signature verification.
    const sessionData = Buffer.from(JSON.stringify({
      email: 'owner@example.test', expires: Date.now() + 60000, nonce: 'test-only',
    })).toString('base64url');
    const mac = createHmac('sha256', 'a'.repeat(64)).update(sessionData).digest('base64url');
    const sessionCookie = '__session=' + sessionData + '.' + mac;
    const authenticated = await fetch('http://127.0.0.1:' + port + '/V2Proto/assets/app.js', {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(authenticated.status, 200);
    assert.equal(await authenticated.text(), 'PRIVATE SCRIPT CONTENT');

    const withoutSession = await fetch('http://127.0.0.1:' + port + '/V2Proto/assets/app.js', {
      headers: { Cookie: 'unrelated=' + encodeURIComponent(sessionCookie) },
    });
    assert.equal(withoutSession.status, 401);

    const signout = await fetch('http://127.0.0.1:' + port + '/V2Proto/signout', {
      headers: { Cookie: sessionCookie }, redirect: 'manual',
    });
    assert.equal(signout.status, 302);
    assert.match(signout.headers.get('set-cookie') || '', /^__session=;/);
  } finally {
    child.kill();
    await rm(directory, { recursive: true, force: true });
  }
});

test('the Swipe phone tool is served at /V2Proto/swipe/ only to a signed-in owner, with no caching of sign-in pages, no indexing, and a scoped service worker', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'v2proto-swipe-'));
  await mkdir(join(directory, 'swipe', 'lib'), { recursive: true });
  await writeFile(join(directory, 'v2-proto.html'), 'APP');
  await writeFile(join(directory, 'swipe', 'index.html'), '<title>InFlight Swipe</title> PRIVATE SWIPE PAGE');
  await writeFile(join(directory, 'swipe', 'sw.js'), '// worker');
  await writeFile(join(directory, 'swipe', 'manifest.webmanifest'), '{}');
  const port = await freePort();
  const child = spawn(process.execPath, ['services/v2proto/server.mjs'], {
    env: { ...process.env, PORT: String(port), V2PROTO_STATIC_ROOT: directory, V2PROTO_OWNER_EMAILS: 'owner@example.test',
      V2PROTO_GOOGLE_CLIENT_ID: 'test-client-id', V2PROTO_COOKIE_SECRET: 'a'.repeat(64) }, stdio: 'ignore' });
  try {
    let anonymous;
    for (let i = 0; i < 40; i++) { try { anonymous = await fetch('http://127.0.0.1:' + port + '/V2Proto/swipe/'); break; } catch { await new Promise(r => setTimeout(r, 50)); } }
    assert.ok(anonymous, 'server started');
    const body = await anonymous.text();
    assert.match(body, /Sign in with Google/); assert.doesNotMatch(body, /PRIVATE SWIPE PAGE/);
    assert.match(anonymous.headers.get('cache-control') || '', /no-store/, 'a sign-in page is never cached');
    assert.match(anonymous.headers.get('x-robots-tag') || '', /noindex/);
    for (const p of ['sw.js', 'manifest.webmanifest', 'index.html']) {
      const r = await fetch('http://127.0.0.1:' + port + '/V2Proto/swipe/' + p);
      assert.doesNotMatch(await r.text(), /worker|PRIVATE SWIPE PAGE/, p);
    }
    const data = Buffer.from(JSON.stringify({ email: 'owner@example.test', expires: Date.now() + 60000, nonce: 'test-only' })).toString('base64url');
    const cookie = '__session=' + data + '.' + createHmac('sha256', 'a'.repeat(64)).update(data).digest('base64url');
    const page = await fetch('http://127.0.0.1:' + port + '/V2Proto/swipe/', { headers: { Cookie: cookie } });
    assert.equal(page.status, 200); assert.match(await page.text(), /PRIVATE SWIPE PAGE/);
    assert.match(page.headers.get('cache-control') || '', /no-store/); assert.match(page.headers.get('x-robots-tag') || '', /noindex/);
    const bare = await fetch('http://127.0.0.1:' + port + '/V2Proto/swipe', { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(bare.status, 302); assert.equal(bare.headers.get('location'), '/V2Proto/swipe/');
    const sw = await fetch('http://127.0.0.1:' + port + '/V2Proto/swipe/sw.js', { headers: { Cookie: cookie } });
    assert.match(sw.headers.get('content-type') || '', /javascript/);
    const manifest = await fetch('http://127.0.0.1:' + port + '/V2Proto/swipe/manifest.webmanifest', { headers: { Cookie: cookie } });
    assert.match(manifest.headers.get('content-type') || '', /manifest\+json/);
    const up = await fetch('http://127.0.0.1:' + port + '/V2Proto/swipe/../../etc/passwd', { headers: { Cookie: cookie } });
    assert.ok(up.status === 404 || up.status === 403 || up.status === 400);
    assert.equal((await fetch('http://127.0.0.1:' + port + '/swipe/')).status, 404, 'nothing outside /V2Proto');
  } finally {
    child.kill();
    await rm(directory, { recursive: true, force: true });
  }
});

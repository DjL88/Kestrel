import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, mkdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createHmac } from 'node:crypto';
import { request as httpRequest } from 'node:http';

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

async function startGateway(files) {
  const directory = await mkdtemp(join(tmpdir(), 'v2proto-'));
  await mkdir(join(directory, 'assets'));
  for (const [name, content] of Object.entries(files)) await writeFile(join(directory, name), content);
  const port = await freePort();
  const child = spawn(process.execPath, ['services/v2proto/server.mjs'], {
    env: { ...process.env, PORT: String(port), V2PROTO_STATIC_ROOT: directory,
      V2PROTO_OWNER_EMAILS: 'owner@example.test', V2PROTO_GOOGLE_CLIENT_ID: 'test-client-id',
      V2PROTO_COOKIE_SECRET: 'a'.repeat(64) },
    stdio: 'ignore',
  });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 40; i++) {
    try { await fetch(base + '/V2Proto/'); break; } catch { await new Promise(r => setTimeout(r, 50)); }
  }
  const sessionData = Buffer.from(JSON.stringify({
    email: 'owner@example.test', expires: Date.now() + 60000, nonce: 'test-only',
  })).toString('base64url');
  const cookie = '__session=' + sessionData + '.' + createHmac('sha256', 'a'.repeat(64)).update(sessionData).digest('base64url');
  return { base, port, cookie, stop: async () => { child.kill(); await rm(directory, { recursive: true, force: true }); } };
}

// A raw GET, so paths such as /V2Proto//evil.com or /V2Proto/..%2f reach the server exactly as written (fetch would
// normalise some of them first).
const rawGet = (port, path, headers = {}) => new Promise((resolve, reject) => {
  const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
  });
  req.on('error', reject);
  req.end();
});
const returnTarget = page => {
  const match = /location\.replace\(("(?:[^"\\]|\\.)*")\)/.exec(page);
  assert.ok(match, 'the sign-in page names where to return');
  return JSON.parse(match[1]);
};

test('InFlight V3 is served at /V2Proto/v3 behind the same sign-in', async () => {
  const gateway = await startGateway({ 'v2-proto.html': 'PRIVATE V2 PAGE', 'v3.html': 'PRIVATE V3 PAGE' });
  try {
    for (const path of ['/V2Proto/v3', '/V2Proto/v3/', '/V2Proto/v3.html']) {
      const anonymous = await fetch(gateway.base + path);
      assert.equal(anonymous.status, 200, path);
      const page = await anonymous.text();
      assert.match(page, /Sign in with Google to open the editor/, path);
      assert.doesNotMatch(page, /PRIVATE V3 PAGE/, path);
      assert.equal(returnTarget(page), path, 'sign-in returns to the page asked for: ' + path);

      const signedIn = await fetch(gateway.base + path, { headers: { Cookie: gateway.cookie } });
      assert.equal(signedIn.status, 200, path);
      assert.equal(await signedIn.text(), 'PRIVATE V3 PAGE', path);
    }
    const v2 = await fetch(gateway.base + '/V2Proto/', { headers: { Cookie: gateway.cookie } });
    assert.equal(await v2.text(), 'PRIVATE V2 PAGE', 'V2 is unchanged at /V2Proto/');
    const v2Bare = await fetch(gateway.base + '/V2Proto', { headers: { Cookie: gateway.cookie } });
    assert.equal(await v2Bare.text(), 'PRIVATE V2 PAGE');
  } finally { await gateway.stop(); }
});

test('sign-in returns only to plain paths under /V2Proto (no open redirect)', async () => {
  const gateway = await startGateway({ 'v2-proto.html': 'V2', 'v3.html': 'V3' });
  try {
    const cases = [
      ['/V2Proto/', '/V2Proto/'],
      ['/V2Proto', '/V2Proto/'],
      ['/V2Proto/v3?pick=12', '/V2Proto/v3?pick=12'],
      ['/V2Proto//evil.com', '/V2Proto/'],
      ['/V2Proto//evil.com/x', '/V2Proto/'],
      ['/V2Proto/%2F%2Fevil.com', '/V2Proto/'],
      ['/V2Proto/..%2f..%2fx', '/V2Proto/'],
      ['/V2Proto/%2e%2e%2fx', '/V2Proto/'],
      ['/V2Proto/%5c%5cevil.com', '/V2Proto/'],
      ['/V2Proto/x%0d%0aLocation:%20https://evil.com', '/V2Proto/'],
      ['/V2Proto/%E0%A4%A', '/V2Proto/'],
      ['/V2Proto/signout', '/V2Proto/'],
      ['/V2Proto/session', '/V2Proto/'],
      ['/V2Proto/v3?next=%22%3Cscript%3E', '/V2Proto/v3?next=%22%3Cscript%3E'],
      ['/V2Proto/v3?next="</script>', '/V2Proto/v3'],
      ['/V2Proto/v3?u=https://evil.com', '/V2Proto/v3'],
    ];
    for (const [path, expected] of cases) {
      const response = await rawGet(gateway.port, path);
      assert.equal(response.status, 200, path);
      const target = returnTarget(response.body);
      assert.equal(target, expected, path);
      assert.ok(target.startsWith('/V2Proto') && !target.startsWith('//') && !target.includes('\\'), path);
      assert.doesNotMatch(response.body, /<\/script>"/, path);
    }
    // Paths that leave /V2Proto never reach the sign-in page at all.
    for (const path of ['//evil.com', '/V2Proto/../x', '/V2Proto/%2e%2e/x', '/evil']) {
      const response = await rawGet(gateway.port, path);
      assert.equal(response.status, 404, path);
    }
    // The signed-in traversal guard still holds.
    const traversal = await rawGet(gateway.port, '/V2Proto/..%2f..%2fetc%2fpasswd', { Cookie: gateway.cookie });
    assert.ok([403, 404].includes(traversal.status), String(traversal.status));
  } finally { await gateway.stop(); }
});

// Single sign-on hand-off (owner, 1 Dec 2026). A loopback key server stands in for Google's, so a real RS256 token passes
// the gate's own verification; the gate then hands that credential to the app exactly once.
test('the gate hands its verified Google credential to the app once, same-site and signed-in only, then forgets it', async () => {
  const { generateKeyPairSync, sign: rsaSign } = await import('node:crypto');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid', alg: 'RS256', use: 'sig' };
  const { createServer: createHttpServer } = await import('node:http');
  const keys = createHttpServer((_, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ keys: [jwk] })); });
  const keysPort = await freePort();
  await new Promise(r => keys.listen(keysPort, '127.0.0.1', r));
  const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const idToken = (claims) => {
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg: 'RS256', kid: 'test-kid', typ: 'JWT' }) + '.' + b64({ iss: 'https://accounts.google.com', aud: 'test-client-id',
      sub: '123', email: 'owner@example.test', email_verified: true, iat: now, exp: now + 600, ...claims });
    return head + '.' + rsaSign('RSA-SHA256', Buffer.from(head), privateKey).toString('base64url');
  };
  const directory = await mkdtemp(join(tmpdir(), 'v2proto-sso-'));
  await writeFile(join(directory, 'v2-proto.html'), 'APP');
  const port = await freePort();
  const origin = 'https://preview.example.test';
  const child = spawn(process.execPath, ['services/v2proto/server.mjs'], {
    env: { ...process.env, PORT: String(port), V2PROTO_STATIC_ROOT: directory, V2PROTO_OWNER_EMAILS: 'owner@example.test',
      V2PROTO_GOOGLE_CLIENT_ID: 'test-client-id', V2PROTO_COOKIE_SECRET: 'a'.repeat(64), V2PROTO_ALLOWED_ORIGINS: origin,
      V2PROTO_TEST_GOOGLE_CERTS_URL: 'http://127.0.0.1:' + keysPort + '/certs' },
    stdio: 'ignore',
  });
  const base = 'http://127.0.0.1:' + port;
  const handOff = (headers) => fetch(base + '/V2Proto/session/google-credential', { method: 'POST', headers });
  try {
    for (let i = 0; i < 40; i++) { try { await fetch(base + '/V2Proto/'); break; } catch { await new Promise(r => setTimeout(r, 50)); } }
    const credential = idToken({});
    const signIn = await fetch(base + '/V2Proto/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
    assert.equal(signIn.status, 200);
    const cookie = (signIn.headers.get('set-cookie') || '').split(';')[0];
    assert.match(cookie, /^__session=/);
    assert.ok(!cookie.includes(credential.split('.')[1]), 'the credential is never put in the cookie');

    // Without the gate's cookie, or from another site, nothing is handed over (and the hand-off is not used up).
    assert.equal((await handOff({ Origin: origin })).status, 401);
    const forged = await handOff({ Origin: origin, Cookie: '__session=e30.forged' });
    assert.equal(forged.status, 401);
    const otherSite = await handOff({ Origin: 'https://attacker.example', Cookie: cookie });
    assert.equal(otherSite.status, 403);
    assert.doesNotMatch(await otherSite.text(), /eyJ/);
    assert.equal((await handOff({ Cookie: cookie })).status, 403, 'no Origin header: refused');
    const asGet = await fetch(base + '/V2Proto/session/google-credential', { headers: { Origin: origin, Cookie: cookie } });
    assert.equal(asGet.status, 405, 'only POST, so a link or prefetch cannot read it');

    const first = await handOff({ Origin: origin, Cookie: cookie });
    assert.equal(first.status, 200);
    assert.match(first.headers.get('cache-control') || '', /no-store/);
    assert.deepEqual(await first.json(), { email: 'owner@example.test', credential });
    const second = await handOff({ Origin: origin, Cookie: cookie });
    assert.deepEqual(await second.json(), { email: 'owner@example.test', credential: null }, 'returned once only');

    // A fresh sign-in stashes a fresh credential; signing out of the gate forgets it before it is taken.
    const again = await fetch(base + '/V2Proto/session', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ credential: idToken({ iat: Math.floor(Date.now() / 1000) - 1 }) }) });
    const cookie2 = (again.headers.get('set-cookie') || '').split(';')[0];
    assert.notEqual(cookie2, cookie);
    assert.equal((await fetch(base + '/V2Proto/signout', { headers: { Cookie: cookie2 }, redirect: 'manual' })).status, 302);
    const afterSignOut = await handOff({ Origin: origin, Cookie: cookie2 });
    assert.equal((await afterSignOut.json()).credential, null, 'forgotten on sign-out');

    // A session from before the hand-off existed (no stash) gets the email only, for "Continue as".
    const data = Buffer.from(JSON.stringify({ email: 'owner@example.test', expires: Date.now() + 60000, nonce: 'never-stashed' })).toString('base64url');
    const old = '__session=' + data + '.' + createHmac('sha256', 'a'.repeat(64)).update(data).digest('base64url');
    assert.deepEqual(await (await handOff({ Origin: origin, Cookie: old })).json(), { email: 'owner@example.test', credential: null });

    // The hand-off endpoint is never a page, and never a place sign-in returns to.
    assert.equal((await rawGet(port, '/V2Proto/session/google-credential')).status, 405);
    assert.equal(returnTarget((await rawGet(port, '/V2Proto/session/google-credential/x')).body), '/V2Proto/');
  } finally {
    child.kill();
    keys.close();
    await rm(directory, { recursive: true, force: true });
  }
});

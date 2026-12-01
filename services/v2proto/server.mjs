// Owner-only V2 prototype gateway. Auth is enforced for EVERY file, not merely
// the first HTML page. This service is deliberately distinct from the public
// homepage and existing control plane.
import { createServer } from 'node:http';
import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.env.V2PROTO_STATIC_ROOT || '/app/site');
const clientId = process.env.V2PROTO_GOOGLE_CLIENT_ID || '';
const owners = new Set((process.env.V2PROTO_OWNER_EMAILS || '').split(/[,\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean));
const secret = process.env.V2PROTO_COOKIE_SECRET || '';
if (!clientId || !owners.size || Buffer.byteLength(secret) < 32) {
  throw new Error('V2PROTO_GOOGLE_CLIENT_ID, V2PROTO_OWNER_EMAILS, and a 32-byte+ V2PROTO_COOKIE_SECRET are required');
}
// Sign-in is accepted only from the public site: its own domain (config/public-site.json, copied into the image) and
// the Firebase Hosting address, which keeps working after a custom domain is added. V2PROTO_ALLOWED_ORIGINS adds more.
function siteOrigins() {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [resolve(here, 'config/public-site.json'), resolve(here, '../../config/public-site.json')]) {
    try {
      const config = JSON.parse(readFileSync(candidate, 'utf8'));
      return [config.origin, config.firebaseOrigin];
    } catch { /* try the next location */ }
  }
  return ['https://kestrel-hosting-kestrel.web.app'];
}
const allowedOrigins = new Set([...siteOrigins(), ...(process.env.V2PROTO_ALLOWED_ORIGINS || '').split(/[,\s]+/)]
  .map(s => s.trim()).filter(s => /^https:\/\/[^/]+$/.test(s)));
const rootPath = '/V2Proto';
const lifetime = 12 * 60 * 60 * 1000;
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.ico': 'image/x-icon', '.onnx': 'application/octet-stream', '.webmanifest': 'application/manifest+json' };
const keysCache = { until: 0, keys: [] };
// Google's signing keys. A loopback override exists only so the tests can sign their own tokens; any other value is ignored.
const certsUrl = /^http:\/\/127\.0\.0\.1:\d+\/[\w./-]*$/.test(process.env.V2PROTO_TEST_GOOGLE_CERTS_URL || '')
  ? process.env.V2PROTO_TEST_GOOGLE_CERTS_URL : 'https://www.googleapis.com/oauth2/v3/certs';
// Single sign-on hand-off (owner, 1 Dec 2026): the Google credential that opened the gate, kept in memory for the app to
// sign in with once. Keyed by the gate session's nonce, taken by the first request, gone after five minutes or on sign-out.
// Never logged, never in a URL, never in the cookie.
const handOffLifetime = 5 * 60 * 1000;
const handOffs = new Map();
function keepHandOff(nonce, email, credential) {
  const now = Date.now();
  for (const [key, item] of handOffs) if (item.expires <= now) handOffs.delete(key);
  if (handOffs.size >= 100) handOffs.delete(handOffs.keys().next().value);
  handOffs.set(nonce, { email, credential, expires: now + handOffLifetime });
}
function takeHandOff(nonce) {
  const item = handOffs.get(nonce);
  handOffs.delete(nonce);
  return item && item.expires > Date.now() ? item.credential : null;
}
const sign = value => createHmac('sha256', secret).update(value).digest('base64url');
function sessionToken(email, nonce) {
  const payload = Buffer.from(JSON.stringify({ email, expires: Date.now() + lifetime, nonce })).toString('base64url');
  return payload + '.' + sign(payload);
}
/** The signed-in owner's session ({ email, nonce }), or null. */
function activeSession(request) {
  const match = /(?:^|;\s*)__session=([^;]+)/.exec(request.headers.cookie || '');
  if (!match) return null;
  const [data, signature, extra] = match[1].split('.');
  if (!data || !signature || extra) return null;
  const expected = Buffer.from(sign(data));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(data, 'base64url').toString());
    const ok = typeof decoded.expires === 'number' && decoded.expires > Date.now() &&
      typeof decoded.email === 'string' && owners.has(decoded.email);
    return ok ? { email: decoded.email, nonce: typeof decoded.nonce === 'string' ? decoded.nonce : '' } : null;
  } catch { return null; }
}
async function googleKeys() {
  if (keysCache.until > Date.now()) return keysCache.keys;
  const response = await fetch(certsUrl, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Could not verify Google keys');
  const body = await response.json();
  if (!Array.isArray(body.keys)) throw new Error('Invalid Google keys');
  keysCache.keys = body.keys;
  keysCache.until = Date.now() + 60 * 60 * 1000;
  return keysCache.keys;
}
async function verifiedOwnerIdToken(token) {
  if (typeof token !== 'string' || token.length > 10000) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const key = (await googleKeys()).find(item => item.kid === header.kid && item.kty === 'RSA');
    if (!key || !verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) return null;
    if (!['accounts.google.com','https://accounts.google.com'].includes(claims.iss) || claims.aud !== clientId) return null;
    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp <= now || typeof claims.iat !== 'number' || claims.iat > now + 60) return null;
    if (claims.email_verified !== true || typeof claims.email !== 'string' || typeof claims.sub !== 'string' || !claims.sub) return null;
    const email = claims.email.trim().toLowerCase();
    return owners.has(email) ? email : null;
  } catch { return null; }
}
function send(res, status, body, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex, nofollow', ...headers });
  res.end(body);
}
// Where sign-in returns the visitor: the page they asked for, but only a plain same-origin path under /V2Proto (and a
// short, plain query). Anything else, such as //evil.com, a backslash, an encoded "..", a control character, or the
// session and signout endpoints, returns to /V2Proto/. The value is also escaped where it is written into the page.
const defaultReturn = rootPath + '/';
function safeReturnPath(pathname, search) {
  if (typeof pathname !== 'string' || pathname.length > 512) return defaultReturn;
  if (pathname !== rootPath && !pathname.startsWith(rootPath + '/')) return defaultReturn;
  if (!/^[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/.test(pathname) || pathname.includes('//')) return defaultReturn;
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return defaultReturn; }
  if (/[\\\u0000-\u001f\u007f]/.test(decoded) || decoded.includes('//')) return defaultReturn;
  if (decoded.split('/').some(part => part === '.' || part === '..')) return defaultReturn;
  const bare = decoded.replace(/\/+$/, '');
  if (bare === rootPath + '/signout' || bare === rootPath + '/session' || bare.startsWith(rootPath + '/session/')) return defaultReturn;
  const query = typeof search === 'string' && search.length <= 256 && /^\?[A-Za-z0-9._~=&%+-]+$/.test(search) ? search : '';
  return (pathname === rootPath ? defaultReturn : pathname) + query;
}
function signInPage(returnTo = defaultReturn) {
  // clientId comes from administrator-controlled Cloud Run configuration.
  const id = JSON.stringify(clientId).replace(/</g, '\\u003c');
  const next = JSON.stringify(returnTo).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/svg+xml" href="/assets/brand/inflight/app-icons/favicon.svg"><link rel="apple-touch-icon" href="/assets/brand/inflight/app-icons/app-icon-rust-180.png"><title>InFlight — Sign in</title></head><body style="background:#0e1116;color:#f4efe8;font:16px system-ui;padding:clamp(20px,5vw,72px)"><main style="max-width:520px;margin:auto"><h1>InFlight</h1><p>Sign in with Google to open the editor.</p><div id="google-signin"></div><p id="status" role="status"></p></main><script src="https://accounts.google.com/gsi/client" async defer></script><script>window.onload=()=>{google.accounts.id.initialize({client_id:${id},callback:async ({credential})=>{const el=document.getElementById('status');el.textContent='Checking access…';try{const r=await fetch('/V2Proto/session',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({credential})});if(!r.ok)throw Error('This Google account does not have access yet.');location.replace(${next});}catch(e){el.textContent=e.message;}}});google.accounts.id.renderButton(document.getElementById('google-signin'),{theme:'filled_black',size:'large'});};</script></body></html>`;
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'https://localhost');
  const pathname = url.pathname;
  if (pathname !== rootPath && !pathname.startsWith(rootPath + '/')) { send(res, 404, 'Not found'); return; }
  if (req.method === 'POST' && pathname === rootPath + '/session') {
    if (!allowedOrigins.has(req.headers.origin)) { send(res, 403, 'Forbidden'); return; }
    const chunks = []; let length = 0;
    for await (const chunk of req) { length += chunk.length; if (length > 12000) { send(res, 413, 'Too large'); return; } chunks.push(chunk); }
    try {
      const { credential } = JSON.parse(Buffer.concat(chunks).toString());
      const owner = await verifiedOwnerIdToken(credential);
      if (!owner) { send(res, 403, 'Not authorised'); return; }
      const nonce = randomBytes(12).toString('hex');
      keepHandOff(nonce, owner, credential);
      send(res, 200, 'OK', 'text/plain; charset=utf-8', { 'Set-Cookie': '__session=' + sessionToken(owner, nonce) + '; Path=/V2Proto; Max-Age=43200; Secure; HttpOnly; SameSite=Lax' });
    } catch { send(res, 403, 'Not authorised'); }
    return;
  }
  if (pathname === rootPath + '/session/google-credential') {
    // The app asks once, from this site only, with the gate's cookie. It gets the owner's email (to offer "Continue as")
    // and, the first time only, the Google credential the gate verified, to sign in to the app's own account with.
    if (req.method !== 'POST') { send(res, 405, 'Method not allowed'); return; }
    if (!allowedOrigins.has(req.headers.origin)) { send(res, 403, 'Forbidden'); return; }
    const session = activeSession(req);
    if (!session) { send(res, 401, 'Sign in required'); return; }
    const credential = session.nonce ? takeHandOff(session.nonce) : null;
    send(res, 200, JSON.stringify({ email: session.email, credential }), 'application/json');
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { send(res, 405, 'Method not allowed'); return; }
  const session = activeSession(req);
  if (!session) {
    if (pathname.startsWith(rootPath + '/assets/') || pathname.startsWith(rootPath + '/models/')) { send(res, 401, 'Sign in required'); return; }
    send(res, 200, req.method === 'HEAD' ? '' : signInPage(safeReturnPath(pathname, url.search)), 'text/html; charset=utf-8', { 'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline' https://accounts.google.com; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com; style-src 'unsafe-inline'; img-src https: data:; frame-ancestors 'none'" });
    return;
  }
  if (pathname === rootPath + '/signout') {
    if (session.nonce) handOffs.delete(session.nonce);
    send(res, 302, '', 'text/plain; charset=utf-8', { Location: '/V2Proto/', 'Set-Cookie': '__session=; Path=/V2Proto; Max-Age=0; Secure; HttpOnly; SameSite=Lax' });
    return;
  }
  let decoded;
  try { decoded = decodeURIComponent(pathname.slice(rootPath.length)); } catch { send(res, 400, 'Bad path'); return; }
  if (decoded.includes('\\') || decoded.includes('\0')) { send(res, 400, 'Bad path'); return; }
  // InFlight is V3 only (src/core/appEntry.ts): /V2Proto/ and the older /V2Proto/v3 links are both InFlight V3 (v3.html).
  // Any other folder path (for example /V2Proto/swipe/) opens that folder's index.html.
  const pages = { '': 'v3.html', '/': 'v3.html', '/v3': 'v3.html', '/v3/': 'v3.html' };
  const requested = Object.hasOwn(pages, decoded) ? pages[decoded] : decoded.endsWith('/') ? decoded.replace(/^\//, '') + 'index.html' : decoded.replace(/^\//, '');
  const file = resolve(root, requested);
  if (!file.startsWith(root + sep)) { send(res, 403, 'Forbidden'); return; }
  try {
    const info = await stat(file);
    if (info.isDirectory() && !pathname.endsWith('/')) { send(res, 302, '', 'text/plain; charset=utf-8', { Location: pathname + '/' }); return; }
    if (!info.isFile()) { send(res, 404, 'Not found'); return; }
    const content = await readFile(file);
    send(res, 200, req.method === 'HEAD' ? '' : content, mime[extname(file)] || 'application/octet-stream', { 'Cache-Control': file.includes('/assets/') ? 'private, max-age=300' : 'no-store' });
  } catch { send(res, 404, 'Not found'); }
});
server.listen(Number(process.env.PORT || 8080), '0.0.0.0');

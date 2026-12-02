import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { sha256Hex } from '../src/crypto.ts';
import { SqliteStore } from '../src/sqliteStore.ts';
import { newLicence } from '../src/store.ts';
import { FrameReader, RelayHub, RELAY_RULES, encodeFrame, type RelayConn } from '../src/collabRelay.ts';
import { RELAY_LIMITS, roomSecretFrom } from '../../../src/core/driveCollab.ts';

/**
 * The live relay for projects shared on the person's own drive (owner decision, 1 Dec 2026): it forwards and stores
 * nothing, needs sign-in and the `collaboration` switch, and passes on only messages that pass the core checks.
 */
const ROOM = roomSecretFrom(new Uint8Array(32).fill(1));
const OTHER_ROOM = roomSecretFrom(new Uint8Array(32).fill(2));
const KEY = 'c'.repeat(64);
const hash = (n: number) => String(n).repeat(64).slice(0, 64);

class FakeConn implements RelayConn {
  sent: any[] = [];
  closedWith: [number, string] | null = null;
  constructor(readonly ip = '10.0.0.1') {}
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close(code: number, reason: string) { this.closedWith = [code, reason]; }
  last() { return this.sent.at(-1); }
}

function hub(opts: { on?: boolean } = {}) {
  const state = { on: opts.on ?? true, now: 1_764_600_000_000, n: 0 };
  const accounts: Record<string, { accountId: string; emailHash: string }> = {
    'tok-ada': { accountId: 'acc_ada', emailHash: hash(1) },
    'tok-bo': { accountId: 'acc_bo', emailHash: hash(2) },
    'tok-cy': { accountId: 'acc_cy', emailHash: hash(3) },
  };
  const h = new RelayHub({ authenticate: async (t) => accounts[t] ?? null, enabled: async () => state.on, now: () => state.now, newId: () => `peer_${++state.n}aaaa` });
  const join = async (token: string, room = ROOM, name = 'Someone', ip?: string) => {
    const c = new FakeConn(ip);
    h.open(c);
    await h.message(c, JSON.stringify({ t: 'join', token, room, name, node: `node-${token}` }));
    return c;
  };
  return { h, state, join };
}

test('people in the same room see each other; the relay names the account, not the person', async () => {
  const { h, join } = hub();
  const ada = await join('tok-ada', ROOM, 'Ada');
  assert.deepEqual(ada.last(), { t: 'welcome', you: 'peer_1aaaa', peers: [] });
  const bo = await join('tok-bo', ROOM, 'Bo');
  assert.deepEqual(bo.last(), { t: 'welcome', you: 'peer_2aaaa', peers: [{ id: 'peer_1aaaa', name: 'Ada', emailHash: hash(1), node: 'node-tok-ada' }] });
  assert.deepEqual(ada.last(), { t: 'joined', peer: { id: 'peer_2aaaa', name: 'Bo', emailHash: hash(2), node: 'node-tok-bo' } });
  const cy = await join('tok-cy', OTHER_ROOM, 'Cy');

  await h.message(ada, JSON.stringify({ t: 'cursor', photo: KEY, point: { x: 0.5, y: 0.25 } }));
  assert.deepEqual(bo.last(), { t: 'cursor', from: 'peer_1aaaa', photo: KEY, point: { x: 0.5, y: 0.25 } });
  assert.equal(ada.sent.length, 2, 'no echo to the sender');
  assert.equal(cy.sent.length, 1, 'another room hears nothing');

  const change = { t: 'change', photo: KEY, field: 'recipe.exposure', value: 0.3, s: { t: 1_764_600_000_000, c: 0, n: 'node-tok-bo' } };
  await h.message(bo, JSON.stringify(change));
  assert.deepEqual(ada.last(), { ...change, from: 'peer_2aaaa' });

  // Anything not in the protocol is refused, never passed on.
  await h.message(bo, JSON.stringify({ t: 'change', photo: KEY, field: 'pixels', value: 'AAAA', s: change.s }));
  await h.message(bo, JSON.stringify({ t: 'cursor', photo: 'IMG_0001.JPG', point: null }));
  assert.equal(ada.last().t, 'change');
  assert.equal(bo.last().code, 'BAD_MESSAGE');
  await h.message(bo, JSON.stringify({ t: 'ping' }));
  assert.deepEqual(bo.last(), { t: 'pong' });

  h.closed(bo);
  assert.deepEqual(ada.last(), { t: 'left', id: 'peer_2aaaa' });
  h.closed(ada);
  h.closed(cy);
  assert.deepEqual(h.size, { connections: 0, rooms: 0 }, 'nothing remains once everyone has gone');
});

test('the relay refuses anyone not signed in, and everyone while the switch is off', async () => {
  const off = hub({ on: false });
  const a = await off.join('tok-ada');
  assert.equal(a.last().code, 'COLLAB_OFF');
  assert.ok(a.closedWith);

  const { h, state, join } = hub();
  const stranger = await join('forged');
  assert.equal(stranger.last().code, 'AUTH_REQUIRED');
  const early = new FakeConn();
  h.open(early);
  await h.message(early, JSON.stringify({ t: 'cursor', photo: null, point: null }));
  assert.equal(early.last().code, 'JOIN_FIRST');

  const ada = await join('tok-ada');
  const bo = await join('tok-bo');
  state.on = false;
  await h.sweep();
  assert.equal(ada.last().code, 'COLLAB_OFF');
  assert.equal(bo.last().code, 'COLLAB_OFF');
  assert.deepEqual(h.size, { connections: 0, rooms: 0 });
});

test('quiet and never-joined connections are closed', async () => {
  const { h, state, join } = hub();
  const waiting = new FakeConn();
  h.open(waiting);
  const ada = await join('tok-ada');
  state.now += RELAY_RULES.joinWithinMs + 1;
  await h.sweep();
  assert.equal(waiting.last().code, 'JOIN_TIMEOUT');
  assert.equal(ada.closedWith, null);
  state.now += RELAY_LIMITS.idleMs;
  await h.sweep();
  assert.equal(ada.last().code, 'IDLE');
});

test('limits: messages per second, connections per account, people per room, joins per address', async () => {
  const { h, state, join } = hub();
  const ada = await join('tok-ada');
  const bo = await join('tok-bo');
  const cursor = JSON.stringify({ t: 'cursor', photo: KEY, point: { x: 0, y: 0 } });
  for (let i = 0; i < RELAY_LIMITS.messagesPerSecond + 5; i++) await h.message(ada, cursor);
  assert.equal(bo.sent.filter((m) => m.t === 'cursor').length, RELAY_LIMITS.messagesPerSecond);
  assert.equal(ada.last().code, 'SLOW_DOWN');
  state.now += 1000;
  await h.message(ada, cursor);
  assert.equal(bo.sent.filter((m) => m.t === 'cursor').length, RELAY_LIMITS.messagesPerSecond + 1);
  for (let i = 0; i < RELAY_LIMITS.messagesPerSecond * 4 + 1; i++) await h.message(ada, cursor);
  assert.equal(ada.last().code, 'RATE_LIMITED');

  for (let i = 0; i < RELAY_RULES.connectionsPerAccount; i++) assert.equal((await join('tok-cy', ROOM, 'Cy', `10.0.1.${i}`)).last().t, 'welcome');
  assert.equal((await join('tok-cy', ROOM, 'Cy', '10.0.2.1')).last().code, 'TOO_MANY_CONNECTIONS');

  const busy = hub();
  const accounts = Array.from({ length: RELAY_LIMITS.peersPerRoom + 1 }, (_, i) => i);
  const deps = { authenticate: async (t: string) => ({ accountId: t, emailHash: hash(1) }), enabled: async () => true, now: () => busy.state.now };
  const full = new RelayHub(deps);
  let lastReply: any = null;
  for (const i of accounts) {
    const c = new FakeConn(`10.1.${i >> 8}.${i & 255}`);
    full.open(c);
    await full.message(c, JSON.stringify({ t: 'join', token: `acc_${i}`, room: ROOM, name: 'P', node: 'nodenode' }));
    lastReply = c.last();
  }
  assert.equal(lastReply.code, 'ROOM_FULL');

  const flood = hub();
  let reply: any = null;
  for (let i = 0; i <= RELAY_RULES.joinsPerAddressPerMinute; i++) reply = (await flood.join('forged', ROOM, 'X', '10.9.9.9')).last();
  assert.equal(reply.code, 'RATE_LIMITED');
});

test('frames: masked text only, bounded, and split chunks are put back together', () => {
  const masked = (opcode: number, text: string, fin = true) => {
    const payload = Buffer.from(text);
    const mask = Buffer.from([1, 2, 3, 4]);
    const len = payload.length;
    const head = len < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | len]) : Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | 126, len >> 8, len & 255]);
    return Buffer.concat([head, mask, Buffer.from(payload.map((b, i) => b ^ mask[i & 3]))]);
  };
  const r = new FrameReader(RELAY_LIMITS.messageBytes);
  const whole = masked(1, '{"t":"ping"}');
  assert.deepEqual(r.push(whole.subarray(0, 3)), []);
  const frames = r.push(whole.subarray(3));
  assert.equal(frames[0].payload.toString(), '{"t":"ping"}');
  assert.throws(() => new FrameReader(100).push(masked(1, 'x'.repeat(200))), /too big/);
  assert.throws(() => new FrameReader(100).push(Buffer.from([0x81, 0x02, 0x61, 0x62])), /masked/);
  assert.throws(() => new FrameReader(100).push(masked(1, 'part', false)), /fragmented/);
  assert.deepEqual(encodeFrame(1, Buffer.from('hi')), Buffer.from([0x81, 2, 0x68, 0x69]));
});

test('end to end over a real WebSocket: sign in, join, cursor reaches the other person only', async () => {
  const store = new SqliteStore(':memory:');
  const app = createApp({ config: loadConfig({ KCP_DEV_MODE: '1', KCP_ALLOWED_ORIGINS: 'http://localhost:3000' }), store, provider: null, requireAdminSwitch: true });
  const server = createServer((req, res) => { void app.handle(req, res); });
  server.on('upgrade', app.upgrade);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const ada = (await app.issueSession(await app.createAccount('ada@example.test', 'a-long-password-123', 'user'), 'user')).accessToken;
  const bo = (await app.issueSession(await app.createAccount('Bo@Example.test', 'a-long-password-123', 'user'), 'user')).accessToken;

  const open = (path = '/v1/relay') => new Promise<{ ws: WebSocket; inbox: any[]; next: () => Promise<any> }>((resolve, reject) => {
    const ws = new WebSocket(base + path);
    const inbox: any[] = []; const waiters: ((m: any) => void)[] = [];
    ws.onmessage = (e) => { const m = JSON.parse(String(e.data)); const w = waiters.shift(); if (w) w(m); else inbox.push(m); };
    ws.onopen = () => resolve({ ws, inbox, next: () => (inbox.length ? Promise.resolve(inbox.shift()) : new Promise((r) => waiters.push(r))) });
    ws.onerror = () => reject(new Error('refused'));
  });
  const join = (token: string, name: string) => JSON.stringify({ t: 'join', token, room: ROOM, name, node: `device-${name}-01` });

  try {
    // Off by default in production: refused.
    const early = await open();
    early.ws.send(join(ada, 'Ada'));
    assert.equal((await early.next()).code, 'COLLAB_OFF');

        await store.setSetting('switch_collaboration', '1');
    const a = await open();
    a.ws.send(join(ada, 'Ada'));
    assert.equal((await a.next()).t, 'welcome');
    const b = await open();
    b.ws.send(join(bo, 'Bo'));
    const welcome = await b.next();
    assert.equal(welcome.peers[0].name, 'Ada');
    assert.equal(welcome.peers[0].emailHash, sha256Hex('ada@example.test'));
    const joined = await a.next();
    assert.equal(joined.peer.emailHash, sha256Hex('bo@example.test'), 'the account the relay vouches for matches the drive\'s list by email hash');

    a.ws.send(JSON.stringify({ t: 'cursor', photo: KEY, point: { x: 0.1, y: 0.9 } }));
    assert.deepEqual(await b.next(), { t: 'cursor', from: welcome.peers[0].id, photo: KEY, point: { x: 0.1, y: 0.9 } });

    const forged = await open();
    forged.ws.send(join('not-a-token', 'Mallory'));
    assert.equal((await forged.next()).code, 'AUTH_REQUIRED');

        a.ws.close();
    assert.equal((await b.next()).t, 'left');
    b.ws.close();
    for (const s of [early, forged]) s.ws.close();

    // Other paths are never upgraded.
        await assert.rejects(open('/v1/other'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

test('a page on an origin the server does not allow cannot open the relay', async () => {
  const store = new SqliteStore(':memory:');
  const app = createApp({ config: loadConfig({ KCP_DEV_MODE: '1', KCP_ALLOWED_ORIGINS: 'http://localhost:3000' }), store, provider: null, requireAdminSwitch: true });
  const server = createServer((req, res) => { void app.handle(req, res); });
  server.on('upgrade', app.upgrade);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const status = await new Promise<string>((resolve) => {
      const s = connect(port, '127.0.0.1', () => s.write(`GET /v1/relay HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${Buffer.alloc(16, 1).toString('base64')}\r\nOrigin: https://evil.example\r\n\r\n`));
      s.once('data', (d: Buffer) => { resolve(d.toString().split('\r\n')[0]); s.destroy(); });
    });
    assert.equal(status, 'HTTP/1.1 403 Forbidden');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

test('the app asks whether to offer sharing on your own drive: hidden while the switch is off, Pro to start one', async () => {
  const store = new SqliteStore(':memory:');
  const app = createApp({ config: loadConfig({ KCP_DEV_MODE: '1' }), store, provider: null, requireAdminSwitch: true });
  const server = createServer((req, res) => { void app.handle(req, res); });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const status = async (token?: string) => {
    const r = await fetch(`${base}/v1/me/drive-collab/status`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { code: r.status, body: await r.json() };
  };
  try {
    const free = (await app.issueSession(await app.createAccount('free@example.test', 'a-long-password-123', 'user'), 'user')).accessToken;
    const proId = await app.createAccount('pro@example.test', 'a-long-password-123', 'user');
    await store.insertLicence(newLicence('lic-pro', 'subscriber', Date.now(), { accountId: proId }));
    const pro = (await app.issueSession(proId, 'user')).accessToken;
    assert.equal((await status()).code, 401);
    assert.deepEqual((await status(pro)).body, { available: false, pro: false, relayPath: null });
    await store.setSetting('switch_collaboration', '1');
    assert.deepEqual((await status(pro)).body, { available: true, pro: true, relayPath: '/v1/relay' });
    assert.deepEqual((await status(free)).body, { available: true, pro: false, relayPath: '/v1/relay' });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.close();
  }
});

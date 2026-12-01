/**
 * The live relay for projects shared on the person's own drive (owner decision, 1 Dec 2026). It forwards live cursors
 * and changes between people who have the same shared project open, and stores nothing: no messages, no photos, no
 * project, no list of who was there. The drive stays the source of truth; when nobody is connected, nothing remains.
 *
 * - Sign-in: the first message carries the app's InFlight session token (a browser WebSocket can't send headers).
 * - The room: a 32-byte secret kept in the shared folder's manifest, so only people the drive lets read the folder can
 *   join. The relay keys rooms by a hash of it and never logs it.
 * - What people may do is the drive's answer, checked by each app: the relay vouches only for which InFlight account
 *   (its email hash) sent each message. Messages are checked field by field (src/core/driveCollab.ts) before forwarding.
 * - The admin switch `collaboration` must be on (it is off in production); turning it off closes every connection.
 * - Limits: join attempts per address, connections per account, people per room and messages per second.
 *
 * Plain RFC 6455 WebSocket over the existing HTTP server, text frames only, at most 8 KB each.
 */
import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { parseClientMessage, RELAY_LIMITS, RELAY_PATH, type RelayMessage, type RelayPeer } from '../../../src/core/driveCollab.ts';
import { randomId, sha256Hex } from './crypto.ts';
import { RateLimiter } from './appShared.ts';

export interface RelayConn {
  readonly ip: string;
  send(text: string): void;
  close(code: number, reason: string): void;
}

export interface RelayIdentity { accountId: string; emailHash: string }

export interface RelayDeps {
  /** The InFlight session behind a token, or null. */
  authenticate(token: string): Promise<RelayIdentity | null>;
  /** The `collaboration` admin switch. */
  enabled(): Promise<boolean>;
  now(): number;
  newId?(): string;
}

export const RELAY_RULES = {
  joinWithinMs: 10_000,
  joinsPerAddressPerMinute: 30,
  connectionsPerAccount: 4,
  connectionsTotal: 2_000,
} as const;

interface Member extends RelayPeer { conn: RelayConn; accountId: string; room: string; lastSeenMs: number; windowStartMs: number; inWindow: number; warned: boolean }
type State = { kind: 'waiting'; openedMs: number } | { kind: 'joining' } | { kind: 'member'; member: Member };

const send = (conn: RelayConn, message: RelayMessage) => { try { conn.send(JSON.stringify(message)); } catch { /* the socket is going anyway */ } };
const refuse = (conn: RelayConn, code: string, message: string, wsCode = 1008) => { send(conn, { t: 'error', code, message }); conn.close(wsCode, code); };

export class RelayHub {
  private readonly conns = new Map<RelayConn, State>();
  private readonly rooms = new Map<string, Map<string, Member>>();
  private readonly joinLimiter = new RateLimiter(RELAY_RULES.joinsPerAddressPerMinute, 60_000);
  private readonly newId: () => string;

  constructor(private readonly deps: RelayDeps) {
    this.newId = deps.newId ?? (() => `peer_${randomId(12)}`);
  }

  /** How many are connected, for tests and the admin console. Never who. */
  get size() { return { connections: this.conns.size, rooms: this.rooms.size }; }

  open(conn: RelayConn): boolean {
    if (this.conns.size >= RELAY_RULES.connectionsTotal) { refuse(conn, 'RELAY_BUSY', 'The live connection is busy. Your changes are still saved to the drive.', 1013); return false; }
    this.conns.set(conn, { kind: 'waiting', openedMs: this.deps.now() });
    return true;
  }

  async message(conn: RelayConn, text: string): Promise<void> {
    const state = this.conns.get(conn);
    if (!state || state.kind === 'joining') return;
    const now = this.deps.now();
    const msg = parseClientMessage(text, now);
    if (state.kind === 'waiting') {
      if (msg?.t !== 'join') { refuse(conn, 'JOIN_FIRST', 'Join a project first.'); return; }
      this.conns.set(conn, { kind: 'joining' });
      await this.join(conn, msg.token, msg.room, msg.name, msg.node);
      return;
    }
    const member = state.member;
    member.lastSeenMs = now;
    if (!this.withinRate(member, now)) return;
    if (!msg) { send(conn, { t: 'error', code: 'BAD_MESSAGE', message: 'That message was not understood and was not passed on.' }); return; }
    if (msg.t === 'ping') { send(conn, { t: 'pong' }); return; }
    if (msg.t === 'join') { send(conn, { t: 'error', code: 'ALREADY_JOINED', message: 'Already in this project.' }); return; }
    this.broadcast(member.room, { ...msg, from: member.id }, member.id);
  }

  closed(conn: RelayConn): void {
    const state = this.conns.get(conn);
    this.conns.delete(conn);
    if (state?.kind !== 'member') return;
    const { room, id } = state.member;
    const members = this.rooms.get(room);
    members?.delete(id);
    if (members && members.size === 0) this.rooms.delete(room);
    else this.broadcast(room, { t: 'left', id }, id);
  }

  /** Closes connections that never joined, have gone quiet, or all of them when the switch is turned off. */
  async sweep(): Promise<void> {
    const now = this.deps.now();
    const on = await this.deps.enabled().catch(() => false);
    for (const [conn, state] of [...this.conns]) {
      if (!on) { refuse(conn, 'COLLAB_OFF', 'Live collaboration has been switched off. Your work is still on the drive.', 1001); this.closed(conn); continue; }
      if (state.kind === 'waiting' && now - state.openedMs > RELAY_RULES.joinWithinMs) { refuse(conn, 'JOIN_TIMEOUT', 'Join a project first.'); this.closed(conn); }
      if (state.kind === 'member' && now - state.member.lastSeenMs > RELAY_LIMITS.idleMs) { refuse(conn, 'IDLE', 'The live connection went quiet and was closed. It reconnects when you come back.', 1001); this.closed(conn); }
    }
  }

  private async join(conn: RelayConn, token: string, room: string, name: string, node: string) {
    const now = this.deps.now();
    const fail = (code: string, message: string, wsCode?: number) => { refuse(conn, code, message, wsCode); this.conns.delete(conn); };
    if (!this.joinLimiter.take(conn.ip, now)) return fail('RATE_LIMITED', 'Too many tries. Wait a minute and it reconnects by itself.', 1013);
    if (!(await this.deps.enabled().catch(() => false))) return fail('COLLAB_OFF', 'Live collaboration is not switched on.');
    const who = await this.deps.authenticate(token).catch(() => null);
    if (!this.conns.has(conn)) return; // went away while we checked
    if (!who) return fail('AUTH_REQUIRED', 'Sign in to InFlight to see who else is here.');
    const mine = [...this.conns.values()].filter((s) => s.kind === 'member' && s.member.accountId === who.accountId).length;
    if (mine >= RELAY_RULES.connectionsPerAccount) return fail('TOO_MANY_CONNECTIONS', 'This account has the most live connections allowed open. Close one on another device.', 1013);
    const key = sha256Hex(`inflight-relay-room:${room}`);
    const members = this.rooms.get(key) ?? new Map<string, Member>();
    if (members.size >= RELAY_LIMITS.peersPerRoom) return fail('ROOM_FULL', 'This project has the most people live at once. Your changes still save to the drive.', 1013);
    const member: Member = { id: this.newId(), name, emailHash: who.emailHash, node, conn, accountId: who.accountId, room: key, lastSeenMs: now, windowStartMs: now, inWindow: 0, warned: false };
    const peers = [...members.values()].map(({ id, name: n, emailHash, node: d }) => ({ id, name: n, emailHash, node: d }));
    members.set(member.id, member);
    this.rooms.set(key, members);
    this.conns.set(conn, { kind: 'member', member });
    send(conn, { t: 'welcome', you: member.id, peers });
    this.broadcast(key, { t: 'joined', peer: { id: member.id, name, emailHash: who.emailHash, node } }, member.id);
  }

  private withinRate(member: Member, now: number): boolean {
    if (now - member.windowStartMs >= 1000) { member.windowStartMs = now; member.inWindow = 0; member.warned = false; }
    member.inWindow += 1;
    if (member.inWindow <= RELAY_LIMITS.messagesPerSecond) return true;
    if (member.inWindow > RELAY_LIMITS.messagesPerSecond * 4) { refuse(member.conn, 'RATE_LIMITED', 'Too many messages. It reconnects by itself.', 1008); this.closed(member.conn); return false; }
    if (!member.warned) { member.warned = true; send(member.conn, { t: 'error', code: 'SLOW_DOWN', message: 'Some live updates were skipped. Nothing on the drive is affected.' }); }
    return false;
  }

  private broadcast(room: string, message: RelayMessage, except: string) {
    const text = JSON.stringify(message);
    for (const m of this.rooms.get(room)?.values() ?? []) if (m.id !== except) { try { m.conn.send(text); } catch { /* closing */ } }
  }
}

// ---- WebSocket (RFC 6455), text frames only ---------------------------------------------------------------------

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const acceptKey = (key: string) => createHash('sha1').update(key + GUID).digest('base64');

export function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 0xff]) : (() => {
    const b = Buffer.alloc(10); b[0] = 0x80 | opcode; b[1] = 127; b.writeBigUInt64BE(BigInt(len), 2); return b;
  })();
  return Buffer.concat([head, payload]);
}

export class FrameError extends Error { constructor(readonly code: number, message: string) { super(message); } }
export interface Frame { opcode: number; payload: Buffer }

/** Reads client frames: masked, unfragmented, at most `maxBytes`. Anything else is a protocol error. */
export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0);
  constructor(private readonly maxBytes: number) {}
  push(chunk: Buffer): Frame[] {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const frames: Frame[] = [];
    for (;;) {
      if (this.buffer.length < 2) break;
      const b0 = this.buffer[0]; const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0; const opcode = b0 & 0x0f; const masked = (b1 & 0x80) !== 0;
      if (b0 & 0x70) throw new FrameError(1002, 'reserved bits');
      if (!masked) throw new FrameError(1002, 'client frames must be masked');
      if (!fin || opcode === 0) throw new FrameError(1003, 'fragmented messages are not accepted');
      let len = b1 & 0x7f; let at = 2;
      if (len === 126) { if (this.buffer.length < 4) break; len = this.buffer.readUInt16BE(2); at = 4; }
      else if (len === 127) { if (this.buffer.length < 10) break; const big = this.buffer.readBigUInt64BE(2); if (big > BigInt(this.maxBytes)) throw new FrameError(1009, 'too big'); len = Number(big); at = 10; }
      if (len > this.maxBytes) throw new FrameError(1009, 'too big');
      if (opcode >= 8 && len > 125) throw new FrameError(1002, 'control frame too big');
      if (this.buffer.length < at + 4 + len) break;
      const mask = this.buffer.subarray(at, at + 4);
      const payload = Buffer.from(this.buffer.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buffer = this.buffer.subarray(at + 4 + len);
      frames.push({ opcode, payload });
    }
    return frames;
  }
}

export interface UpgradeOptions { allowedOrigins: readonly string[]; clientIp(req: IncomingMessage): string }

function reject(socket: Duplex, status: string) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** The HTTP server's `upgrade` handler. Only RELAY_PATH is upgraded; everything else is refused. */
export function relayUpgrade(hub: RelayHub, options: UpgradeOptions) {
  return (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    const path = new URL(req.url ?? '/', 'http://relay.invalid').pathname;
    if (path !== RELAY_PATH) return reject(socket, '404 Not Found');
    const origin = req.headers.origin;
    if (typeof origin === 'string' && !options.allowedOrigins.includes(origin)) return reject(socket, '403 Forbidden');
    const key = req.headers['sec-websocket-key'];
    if (req.method !== 'GET' || String(req.headers.upgrade).toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13'
      || typeof key !== 'string' || Buffer.from(key, 'base64').length !== 16) return reject(socket, '400 Bad Request');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(key)}\r\n\r\n`);

    let closing = false;
    const conn: RelayConn = {
      ip: options.clientIp(req),
      send: (text) => { if (!closing) socket.write(encodeFrame(0x1, Buffer.from(text, 'utf8'))); },
      close: (code, reason) => {
        if (closing) return;
        closing = true;
        const body = Buffer.alloc(2 + Buffer.byteLength(reason.slice(0, 100)));
        body.writeUInt16BE(code, 0); body.write(reason.slice(0, 100), 2);
        socket.end(encodeFrame(0x8, body));
        setTimeout(() => socket.destroy(), 2_000).unref();
      },
    };
    if (!hub.open(conn)) return;
    const reader = new FrameReader(RELAY_LIMITS.messageBytes);
    let queue = Promise.resolve();
    let gone = false;
    const done = () => { if (!gone) { gone = true; hub.closed(conn); } };
    socket.on('close', done);
    const onData = (chunk: Buffer) => {
      let frames: Frame[];
      try { frames = reader.push(chunk); } catch (error) { conn.close(error instanceof FrameError ? error.code : 1002, 'protocol'); done(); return; }
      for (const frame of frames) {
        if (frame.opcode === 0x8) { conn.close(1000, 'bye'); done(); return; }
        if (frame.opcode === 0x9) { if (!closing) socket.write(encodeFrame(0xa, frame.payload)); continue; }
        if (frame.opcode === 0xa) continue;
        if (frame.opcode !== 0x1) { conn.close(1003, 'text only'); done(); return; }
        const text = frame.payload.toString('utf8');
        queue = queue.then(() => hub.message(conn, text)).catch(() => { conn.close(1011, 'error'); done(); });
      }
    };
    socket.on('data', onData);
    if (head.length) onData(head);
  };
}

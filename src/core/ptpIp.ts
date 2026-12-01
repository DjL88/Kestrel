import { PtpError, readUint32Params, uint32Params, type PtpEvent } from './ptp';
import type { PtpRequest, PtpResponse, PtpTransport } from './ptpUsb';

/**
 * PTP/IP (CIPA DC-005): the same PTP as over USB, carried over two TCP connections to the camera's port 15740 on Wi-Fi
 * or Ethernet. One connection carries commands, data and responses; the other carries the camera's events. Nikon's and
 * Canon EOS's Wi-Fi "connect to computer" modes use it, as libgphoto2's ptpip.c documents. Pure: bytes in, values out,
 * on top of `ptp.ts`; the desktop app's TCP link is `src-tauri/src/ptp_ip.rs`. It never asks a camera to delete or
 * format anything: it only carries the operations the tether asks for.
 *
 * Every packet: uint32 length (header included), uint32 type, then its fields, little-endian.
 */
export const PTPIP_PORT = 15740;
export const PTPIP_VERSION = 0x00010000;

export const PTPIP = {
  InitCommandRequest: 1,
  InitCommandAck: 2,
  InitEventRequest: 3,
  InitEventAck: 4,
  InitFail: 5,
  OperationRequest: 6,
  OperationResponse: 7,
  Event: 8,
  StartData: 9,
  Data: 10,
  Cancel: 11,
  EndData: 12,
  Ping: 13,
  Pong: 14,
} as const;

/** OperationRequest's data phase: no data or data from the camera (1), or data to the camera (2). */
export const DATA_PHASE = { NoneOrIn: 1, Out: 2 } as const;

const HEADER = 8;

export interface PtpIpPacket { type: number; payload: Uint8Array }

export function encodePacket(type: number, payload: Uint8Array = new Uint8Array(0)): Uint8Array {
  const out = new Uint8Array(HEADER + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, true);
  view.setUint32(4, type, true);
  out.set(payload, HEADER);
  return out;
}

/**
 * Takes whole packets off the front of a byte stream, keeping any part packet for the next call. TCP hands bytes over
 * in pieces of any size, so a packet can arrive split, or several in one piece.
 */
export class PacketReader {
  private buffer = new Uint8Array(0);
  push(bytes: Uint8Array): void {
    if (!bytes.length) return;
    const joined = new Uint8Array(this.buffer.length + bytes.length);
    joined.set(this.buffer); joined.set(bytes, this.buffer.length);
    this.buffer = joined;
  }
  /** The next whole packet, or null until enough bytes have arrived. */
  next(): PtpIpPacket | null {
    if (this.buffer.length < HEADER) return null;
    const view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength);
    const length = view.getUint32(0, true);
    if (length < HEADER) throw new PtpError('The camera sent a Wi-Fi packet InFlight cannot read.');
    if (this.buffer.length < length) return null;
    const packet = { type: view.getUint32(4, true), payload: this.buffer.slice(HEADER, length) };
    this.buffer = this.buffer.slice(length);
    return packet;
  }
  get pending(): number { return this.buffer.length; }
}

/** UCS-2, ending in a zero character, with no length byte (PTP/IP's names, unlike PTP datasets). */
function encodeName(text: string): Uint8Array {
  const chars = Math.min(text.length, 79);
  const out = new Uint8Array((chars + 1) * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < chars; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return out;
}

function decodeName(bytes: Uint8Array, offset: number): { text: string; end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const units: number[] = [];
  let at = offset;
  while (at + 2 <= bytes.length) {
    const unit = view.getUint16(at, true);
    at += 2;
    if (unit === 0) break;
    units.push(unit);
  }
  return { text: String.fromCharCode(...units), end: at };
}

/** The computer's identity: 16 bytes the camera remembers when it is paired, and the name it shows. */
export function initCommandRequest(guid: Uint8Array, name: string): Uint8Array {
  if (guid.length !== 16) throw new PtpError('A PTP/IP identity is 16 bytes.');
  const nameBytes = encodeName(name);
  const payload = new Uint8Array(16 + nameBytes.length + 4);
  payload.set(guid, 0);
  payload.set(nameBytes, 16);
  new DataView(payload.buffer).setUint32(16 + nameBytes.length, PTPIP_VERSION, true);
  return encodePacket(PTPIP.InitCommandRequest, payload);
}

export interface InitCommandAck { connection: number; guid: Uint8Array; name: string; version: number }

export function parseInitCommandAck(packet: PtpIpPacket): InitCommandAck {
  if (packet.type === PTPIP.InitFail) throw initFailError(packet);
  if (packet.type !== PTPIP.InitCommandAck || packet.payload.length < 20) throw new PtpError('The camera did not accept the Wi-Fi connection.');
  const view = new DataView(packet.payload.buffer, packet.payload.byteOffset, packet.payload.byteLength);
  const name = decodeName(packet.payload, 20);
  return {
    connection: view.getUint32(0, true),
    guid: packet.payload.slice(4, 20),
    name: name.text,
    version: name.end + 4 <= packet.payload.length ? view.getUint32(name.end, true) : 0,
  };
}

/** The reason a camera turned the connection down. Cameras that need pairing first usually answer this way. */
function initFailError(packet: PtpIpPacket): PtpError {
  const reason = packet.payload.length >= 4 ? new DataView(packet.payload.buffer, packet.payload.byteOffset).getUint32(0, true) : 0;
  return new PtpError(`The camera turned down the Wi-Fi connection (reason ${reason}). On the camera, choose to connect to a computer and accept InFlight if it asks, or pair it once with the maker's own app.`, reason);
}

export const initEventRequest = (connection: number) => encodePacket(PTPIP.InitEventRequest, uint32Params([connection]));

export function checkInitEventAck(packet: PtpIpPacket): void {
  if (packet.type === PTPIP.InitFail) throw initFailError(packet);
  if (packet.type !== PTPIP.InitEventAck) throw new PtpError('The camera did not open its event channel.');
}

export function operationRequest(request: PtpRequest, transactionId: number): Uint8Array {
  const params = uint32Params(request.params ?? []);
  const payload = new Uint8Array(10 + params.length);
  const view = new DataView(payload.buffer);
  view.setUint32(0, request.dataOut ? DATA_PHASE.Out : DATA_PHASE.NoneOrIn, true);
  view.setUint16(4, request.code, true);
  view.setUint32(6, transactionId, true);
  payload.set(params, 10);
  return encodePacket(PTPIP.OperationRequest, payload);
}

/** The data sent to the camera with an operation: StartData with its length, then one EndData carrying it all. */
export function dataOutPackets(transactionId: number, data: Uint8Array): Uint8Array[] {
  const start = new Uint8Array(12);
  const view = new DataView(start.buffer);
  view.setUint32(0, transactionId, true);
  view.setUint32(4, data.length >>> 0, true);
  view.setUint32(8, Math.floor(data.length / 2 ** 32), true);
  const end = new Uint8Array(4 + data.length);
  new DataView(end.buffer).setUint32(0, transactionId, true);
  end.set(data, 4);
  return [encodePacket(PTPIP.StartData, start), encodePacket(PTPIP.EndData, end)];
}

export function parseEvent(packet: PtpIpPacket): PtpEvent | null {
  if (packet.type !== PTPIP.Event || packet.payload.length < 6) return null;
  const view = new DataView(packet.payload.buffer, packet.payload.byteOffset, packet.payload.byteLength);
  return { code: view.getUint16(0, true), params: readUint32Params(packet.payload.subarray(6)) };
}

/** A TCP connection as the transport needs it: write bytes, read whatever has arrived (empty on timeout). */
export interface ByteStream {
  write(bytes: Uint8Array): Promise<void>;
  /** Bytes that arrived, at most `max`; an empty array when none came within `timeoutMs`. Rejects when the link closed. */
  read(max: number, timeoutMs: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

const READ_STEP = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

async function nextPacket(stream: ByteStream, reader: PacketReader, timeoutMs: number, onBytes?: () => void): Promise<PtpIpPacket | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const packet = reader.next();
    if (packet) return packet;
    const left = deadline - Date.now();
    if (left <= 0) return null;
    const bytes = await stream.read(READ_STEP, Math.min(left, 1000));
    if (bytes.length) { reader.push(bytes); onBytes?.(); }
  }
}

/**
 * Open a PTP/IP session's two connections: the command link says who InFlight is and gets a connection number, then
 * the event link is opened with that number. `openStream` connects one TCP stream to the camera each time it is called.
 */
export async function ptpIpTransport(openStream: () => Promise<ByteStream>, identity: { guid: Uint8Array; name: string }, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<PtpTransport & { camera: string }> {
  const command = await openStream();
  const commandReader = new PacketReader();
  let events: ByteStream | null = null;
  try {
    await command.write(initCommandRequest(identity.guid, identity.name));
    const ackPacket = await nextPacket(command, commandReader, timeoutMs);
    if (!ackPacket) throw new PtpError('The camera did not answer on Wi-Fi. Check that it is in "connect to computer" mode on the same network.');
    const ack = parseInitCommandAck(ackPacket);
    events = await openStream();
    const eventReader = new PacketReader();
    await events.write(initEventRequest(ack.connection));
    const eventAck = await nextPacket(events, eventReader, timeoutMs);
    if (!eventAck) throw new PtpError('The camera did not open its event channel.');
    checkInitEventAck(eventAck);
    return transportOver(command, commandReader, events, eventReader, ack.name);
  } catch (error) {
    await command.close().catch(() => undefined);
    await events?.close().catch(() => undefined);
    throw error;
  }
}

function transportOver(command: ByteStream, commandReader: PacketReader, events: ByteStream, eventReader: PacketReader, camera: string): PtpTransport & { camera: string } {
  // As over USB: OpenSession is transaction 0, everything after counts up from 1.
  let nextId = 1;
  let queue: Promise<unknown> = Promise.resolve();

  async function run(request: PtpRequest, options: { onProgress?: (received: number, total: number) => void; timeoutMs?: number } = {}): Promise<PtpResponse> {
    const transactionId = request.code === 0x1002 ? 0 : nextId++;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    await command.write(operationRequest(request, transactionId));
    if (request.dataOut) for (const packet of dataOutPackets(transactionId, request.dataOut)) await command.write(packet);
    let data: Uint8Array | null = null;
    let total = 0;
    let filled = 0;
    for (;;) {
      const packet = await nextPacket(command, commandReader, timeoutMs, () => {
        if (data) options.onProgress?.(Math.min(total, filled + commandReader.pending), total);
      });
      if (!packet) throw new PtpError('The camera stopped answering on Wi-Fi.');
      if (packet.type === PTPIP.Ping) { await command.write(encodePacket(PTPIP.Pong)); continue; }
      const view = new DataView(packet.payload.buffer, packet.payload.byteOffset, packet.payload.byteLength);
      if (packet.type === PTPIP.StartData) {
        if (packet.payload.length < 12) throw new PtpError('The camera sent a Wi-Fi packet InFlight cannot read.');
        total = view.getUint32(4, true) + view.getUint32(8, true) * 2 ** 32;
        if (total > 2 ** 32) throw new PtpError('This file is over 4 GB, which InFlight cannot fetch over Wi-Fi yet.');
        data = new Uint8Array(total);
        filled = 0;
        options.onProgress?.(0, total);
        continue;
      }
      if (packet.type === PTPIP.Data || packet.type === PTPIP.EndData) {
        if (!data) throw new PtpError('The camera sent a photo without saying how big it is.');
        const piece = packet.payload.subarray(4);
        if (filled + piece.length > data.length) throw new PtpError('The camera sent more than it said it would.');
        data.set(piece, filled);
        filled += piece.length;
        options.onProgress?.(filled, total);
        continue;
      }
      if (packet.type === PTPIP.OperationResponse) {
        if (packet.payload.length < 6) throw new PtpError('The camera sent a Wi-Fi packet InFlight cannot read.');
        if (view.getUint32(2, true) !== transactionId) throw new PtpError('The camera answered a different request. Reconnect and try again.');
        if (data && filled !== data.length) throw new PtpError(`The camera sent ${filled} of ${data.length} bytes.`);
        return { code: view.getUint16(0, true), params: readUint32Params(packet.payload.subarray(6)), data: data ?? new Uint8Array(0) };
      }
      // Anything else on the command link (a stray event) is not this request's answer: carry on reading.
    }
  }

  return {
    camera,
    transact(request, options) {
      const result = queue.then(() => run(request, options));
      queue = result.catch(() => undefined);
      return result;
    },
    async nextEvent(timeoutMs) {
      const packet = await nextPacket(events, eventReader, timeoutMs);
      if (!packet) return null;
      if (packet.type === PTPIP.Ping) { await events.write(encodePacket(PTPIP.Pong)); return null; }
      return parseEvent(packet);
    },
    async close() {
      await command.close().catch(() => undefined);
      await events.close().catch(() => undefined);
    },
  };
}

/** A new random identity for this computer (kept on the device, so a camera that paired with it recognises it next time). */
export function newPtpIpGuid(random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): Uint8Array {
  return random(new Uint8Array(16));
}

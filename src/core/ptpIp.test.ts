import assert from 'node:assert/strict';
import test from 'node:test';
import { PTP_EVENT, PTP_OP, PTP_RESPONSE, encodePtpString } from './ptp';
import { PTPIP, PacketReader, encodePacket, initCommandRequest, operationRequest, parseInitCommandAck, ptpIpTransport, type ByteStream } from './ptpIp';
import { runTether } from './ptpTether';

const u32 = (...values: number[]) => { const out = new Uint8Array(values.length * 4); const v = new DataView(out.buffer); values.forEach((x, i) => v.setUint32(i * 4, x, true)); return out; };
const join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const u16 = (value: number) => { const out = new Uint8Array(2); new DataView(out.buffer).setUint16(0, value, true); return out; };
const nameUcs2 = (text: string) => { const out = new Uint8Array((text.length + 1) * 2); const v = new DataView(out.buffer); [...text].forEach((c, i) => v.setUint16(i * 2, c.charCodeAt(0), true)); return out; };

test('packets split across reads, or several in one read, come out whole and in order', () => {
  const a = encodePacket(PTPIP.Ping);
  const b = encodePacket(PTPIP.Event, join(u16(0x4002), u32(7, 42)));
  const reader = new PacketReader();
  const both = join(a, b);
  reader.push(both.subarray(0, 5));
  assert.equal(reader.next(), null);
  reader.push(both.subarray(5, 13));
  assert.equal(reader.next()?.type, PTPIP.Ping);
  assert.equal(reader.next(), null);
  reader.push(both.subarray(13));
  const event = reader.next();
  assert.equal(event?.type, PTPIP.Event);
  assert.equal(reader.next(), null);
});

test('the opening request carries the 16-byte identity, the name in UCS-2 and version 1.0', () => {
  const guid = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  const bytes = initCommandRequest(guid, 'InFlight');
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(0, true), bytes.length);
  assert.equal(view.getUint32(4, true), PTPIP.InitCommandRequest);
  assert.deepEqual([...bytes.subarray(8, 24)], [...guid]);
  assert.equal(view.getUint16(24, true), 'I'.charCodeAt(0));
  assert.equal(view.getUint32(bytes.length - 4, true), 0x00010000);
});

test('a camera that turns the connection down says why, plainly', () => {
  assert.throws(() => parseInitCommandAck({ type: PTPIP.InitFail, payload: u32(1) }), /turned down the Wi-Fi connection/);
});

test('an operation with data to send says so in its data phase', () => {
  const plain = new DataView(operationRequest({ code: 0x1001 }, 3).buffer);
  assert.equal(plain.getUint32(8, true), 1);
  const out = new DataView(operationRequest({ code: 0x1016, params: [0x5007], dataOut: new Uint8Array([1, 2]) }, 4).buffer);
  assert.equal(out.getUint32(8, true), 2);
  assert.equal(out.getUint16(12, true), 0x1016);
  assert.equal(out.getUint32(14, true), 4);
  assert.equal(out.getUint32(18, true), 0x5007);
});

/** A pretend camera at the far end of two TCP streams: answers PTP/IP in odd-sized pieces, as networks deliver them. */
function fakeWifiCamera(photo: Uint8Array) {
  const streams: { inbox: PacketReader; outbox: Uint8Array[]; closed: boolean }[] = [];
  const send = (index: number, packet: Uint8Array) => {
    // Cut every packet in three, to prove reassembly.
    const cut1 = Math.max(1, Math.floor(packet.length / 3)), cut2 = Math.max(cut1 + 1, Math.floor((packet.length * 2) / 3));
    streams[index].outbox.push(packet.subarray(0, cut1), packet.subarray(cut1, cut2), packet.subarray(cut2));
  };
  const deviceInfo = join(u16(100), u32(0x0a), u16(100), encodePtpString('nikon.com: 1.0'), u16(0),
    u32(4), u16(PTP_OP.GetDeviceInfo), u16(PTP_OP.OpenSession), u16(PTP_OP.GetObjectInfo), u16(PTP_OP.GetObject),
    u32(1), u16(PTP_EVENT.ObjectAdded), u32(0), u32(0), u32(0),
    encodePtpString('Nikon Corporation'), encodePtpString('Z5_2'), encodePtpString('1.00'), encodePtpString('123'));
  const objectInfo = join(u32(0x10001), u16(0x3801), u16(0), u32(photo.length), u16(0), u32(0, 0, 0), u32(0, 0, 0), u32(0), u16(0), u32(0, 0), encodePtpString('DSC_0001.JPG'), encodePtpString(''));
  let shotSent = false;
  const answer = (index: number, packet: { type: number; payload: Uint8Array }) => {
    const view = new DataView(packet.payload.buffer, packet.payload.byteOffset, packet.payload.byteLength);
    if (packet.type === PTPIP.InitCommandRequest) { send(index, encodePacket(PTPIP.InitCommandAck, join(u32(9), new Uint8Array(16), nameUcs2('Z5_2'), u32(0x10000)))); return; }
    if (packet.type === PTPIP.InitEventRequest) {
      assert.equal(view.getUint32(0, true), 9, 'the event link names the command link');
      send(index, encodePacket(PTPIP.InitEventAck));
      return;
    }
    if (packet.type !== PTPIP.OperationRequest) return;
    const code = view.getUint16(4, true), id = view.getUint32(6, true), param = packet.payload.length >= 14 ? view.getUint32(10, true) : 0;
    const respond = (data?: Uint8Array) => {
      if (data) {
        send(index, encodePacket(PTPIP.StartData, join(u32(id), u32(data.length, 0))));
        send(index, encodePacket(PTPIP.Data, join(u32(id), data.subarray(0, 5))));
        send(index, encodePacket(PTPIP.EndData, join(u32(id), data.subarray(5))));
      }
      send(index, encodePacket(PTPIP.OperationResponse, join(u16(PTP_RESPONSE.OK), u32(id))));
    };
    if (code === PTP_OP.GetDeviceInfo) respond(deviceInfo);
    else if (code === PTP_OP.OpenSession) { respond(); if (!shotSent) { shotSent = true; send(1, encodePacket(PTPIP.Event, join(u16(PTP_EVENT.ObjectAdded), u32(0, 0x77)))); } }
    else if (code === PTP_OP.GetObjectInfo) { assert.equal(param, 0x77); respond(objectInfo); }
    else if (code === PTP_OP.GetObject) respond(photo);
    else if (code === PTP_OP.CloseSession) respond();
    else send(index, encodePacket(PTPIP.OperationResponse, join(u16(PTP_RESPONSE.OperationNotSupported), u32(id))));
  };
  const open = async (): Promise<ByteStream> => {
    const index = streams.length;
    const stream = { inbox: new PacketReader(), outbox: [] as Uint8Array[], closed: false };
    streams.push(stream);
    return {
      async write(bytes) { stream.inbox.push(bytes); for (let p = stream.inbox.next(); p; p = stream.inbox.next()) answer(index, p); },
      async read(_max, timeoutMs) {
        if (stream.closed) throw new Error('closed');
        const piece = stream.outbox.shift();
        if (piece) return piece;
        await new Promise((resolve) => setTimeout(resolve, Math.min(timeoutMs, 5)));
        return new Uint8Array(0);
      },
      async close() { stream.closed = true; },
    };
  };
  return { open, streams };
}

test('over Wi-Fi, the shared tether opens both links, hears the new photo on the event link and fetches it whole', async () => {
  const photo = Uint8Array.from({ length: 4000 }, (_, i) => i % 251);
  const camera = fakeWifiCamera(photo);
  const transport = await ptpIpTransport(camera.open, { guid: new Uint8Array(16), name: 'InFlight' }, 2000);
  assert.equal(transport.camera, 'Z5_2');
  assert.equal(camera.streams.length, 2, 'a command link and an event link');
  const saved: { name: string; bytes: Uint8Array }[] = [];
  const controller = new AbortController();
  const done = runTether(transport, { async save(name, bytes) { saved.push({ name, bytes }); controller.abort(); } }, {
    signal: controller.signal, wanted: () => true, sleep: async () => undefined,
  });
  await done;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].name, 'DSC_0001.JPG');
  assert.deepEqual([...saved[0].bytes], [...photo]);
  assert.ok(camera.streams.every((s) => s.closed), 'stopping closes both links');
});

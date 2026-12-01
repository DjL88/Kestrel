import assert from 'node:assert/strict';
import test from 'node:test';
import { PTP_RESPONSE } from './ptp';
import { CONTROL_OP, SETTING, apertureWords, cameraControls, isoWords, jpegFromLiveView, parsePropDesc, settingWords, shutterWords } from './ptpControl';
import type { PtpRequest, PtpTransport } from './ptpUsb';

const u8 = (v: number) => Uint8Array.of(v);
const u16 = (v: number) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); return b; };
const u32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return b; };
const join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

/** A DevicePropDesc with an enumeration of UINT16 or UINT32 values. */
function enumDesc(code: number, dataType: 4 | 6, writable: boolean, current: number, values: number[]) {
  const v = dataType === 4 ? u16 : u32;
  return join(u16(code), u16(dataType), u8(writable ? 1 : 0), v(values[0]!), v(current), u8(2), u16(values.length), ...values.map(v));
}

test('settings are said as a photographer reads them; an unknown value stays the camera\'s own number', () => {
  assert.equal(apertureWords(280), 'f/2.8');
  assert.equal(apertureWords(1100), 'f/11');
  assert.equal(shutterWords(40), '1/250 s');
  assert.equal(shutterWords(10_000), '1 s');
  assert.equal(shutterWords(3_000), '0.3 s');
  assert.equal(shutterWords(0xffffffff), 'Bulb');
  assert.equal(isoWords(800), 'ISO 800');
  assert.equal(isoWords(0xffff), 'Auto');
  assert.equal(settingWords('focusMode', 1), 'Manual');
  assert.equal(settingWords('focusMode', 0x8011), 'Camera mode 32785', 'a maker value is never given a name it may not have');
});

test('a range is offered as its steps, an enumeration as listed, and read-only is said', () => {
  const range = join(u16(SETTING.iso), u16(4), u8(1), u16(100), u16(200), u8(1), u16(100), u16(400), u16(100));
  assert.deepEqual(parsePropDesc(range).choices, [100, 200, 300, 400]);
  const listed = parsePropDesc(enumDesc(SETTING.aperture, 4, false, 400, [280, 400, 560]));
  assert.deepEqual(listed.choices, [280, 400, 560]);
  assert.equal(listed.writable, false);
  assert.equal(listed.current, 400);
});

/** A pretend camera that keeps its settings and records every operation it is sent. */
function fakeCamera(options: { apertureWritable?: boolean } = {}) {
  const values = new Map<number, number>([[SETTING.aperture, 400], [SETTING.shutter, 40], [SETTING.iso, 800]]);
  const sent: PtpRequest[] = [];
  const descs: Record<number, () => Uint8Array> = {
    [SETTING.aperture]: () => enumDesc(SETTING.aperture, 4, options.apertureWritable ?? true, values.get(SETTING.aperture)!, [280, 400, 560, 800]),
    [SETTING.shutter]: () => enumDesc(SETTING.shutter, 6, true, values.get(SETTING.shutter)!, [10, 20, 40, 80]),
    [SETTING.iso]: () => enumDesc(SETTING.iso, 6, true, values.get(SETTING.iso)!, [100, 200, 400, 800, 1600]),
  };
  const transport: PtpTransport = {
    async transact(request) {
      sent.push(request);
      const ok = (data: Uint8Array = new Uint8Array(0)) => ({ code: PTP_RESPONSE.OK, params: [], data });
      if (request.code === CONTROL_OP.GetDevicePropDesc) {
        const make = descs[request.params![0]!];
        return make ? ok(make()) : { code: 0x200a, params: [], data: new Uint8Array(0) };
      }
      if (request.code === CONTROL_OP.SetDevicePropValue) {
        const view = new DataView(request.dataOut!.buffer, request.dataOut!.byteOffset, request.dataOut!.byteLength);
        values.set(request.params![0]!, request.dataOut!.length === 2 ? view.getUint16(0, true) : view.getUint32(0, true));
        return ok();
      }
      if (request.code === CONTROL_OP.InitiateCapture) return ok();
      if (request.code === CONTROL_OP.NikonStartLiveView || request.code === CONTROL_OP.NikonEndLiveView || request.code === CONTROL_OP.NikonDeviceReady) return ok();
      if (request.code === CONTROL_OP.NikonGetLiveViewImg) return ok(join(new Uint8Array(384), Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9), new Uint8Array(7)));
      return { code: PTP_RESPONSE.OperationNotSupported, params: [], data: new Uint8Array(0) };
    },
    async close() {},
  };
  const operations = new Set<number>(Object.values(CONTROL_OP));
  return { transport, sent, values, operations };
}

test('reading the settings lists only what the camera describes, in words', async () => {
  const camera = fakeCamera();
  const controls = cameraControls(camera.transport, { operations: camera.operations });
  const settings = await controls.settings();
  assert.deepEqual(settings.map((s) => [s.id, s.words]), [['aperture', 'f/4'], ['shutter', '1/250 s'], ['iso', 'ISO 800']]);
});

test('a change is made, recorded and undone exactly; nothing else is ever sent', async () => {
  const camera = fakeCamera();
  const controls = cameraControls(camera.transport, { operations: camera.operations });
  const changed = await controls.change('aperture', 560);
  assert.equal(changed.words, 'f/5.6');
  await controls.change('iso', 1600);
  assert.deepEqual(controls.history().map((c) => [c.id, c.before, c.after]), [['aperture', 400, 560], ['iso', 800, 1600]]);
  assert.deepEqual(await controls.undo(), { id: 'iso', before: 800, after: 1600 });
  assert.equal(camera.values.get(SETTING.iso), 800);
  await controls.undo();
  assert.equal(camera.values.get(SETTING.aperture), 400);
  assert.equal(await controls.undo(), null);
  const allowed = new Set<number>([CONTROL_OP.GetDevicePropDesc, CONTROL_OP.SetDevicePropValue]);
  assert.ok(camera.sent.every((r) => allowed.has(r.code)), 'only reading and setting these settings');
  assert.ok(camera.sent.every((r) => r.code !== 0x100b && r.code !== 0x100f), 'never delete or format');
});

test('a value the camera does not offer, or a setting it will not let change now, is refused before anything is sent', async () => {
  const camera = fakeCamera({ apertureWritable: false });
  const controls = cameraControls(camera.transport, { operations: camera.operations });
  await assert.rejects(controls.change('aperture', 560), /does not let this be changed just now/);
  await assert.rejects(controls.change('iso', 123), /does not offer that value/);
  assert.ok(!camera.sent.some((r) => r.code === CONTROL_OP.SetDevicePropValue));
  assert.equal(controls.history().length, 0);
});

test('the shutter fires once; live view gives the JPEG without the maker\'s header, and ends', async () => {
  const camera = fakeCamera();
  const controls = cameraControls(camera.transport, { operations: camera.operations });
  await controls.capture();
  assert.deepEqual(camera.sent.at(-1), { code: CONTROL_OP.InitiateCapture, params: [0, 0] });
  assert.equal(controls.canLiveView, true);
  const jpeg = await controls.liveView();
  assert.deepEqual([...jpeg!], [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  await controls.endLiveView();
  assert.equal(camera.sent.at(-1)!.code, CONTROL_OP.NikonEndLiveView);
  assert.equal(jpegFromLiveView(new Uint8Array(10)), null);
});

test('a camera that does not offer an operation is never sent it', async () => {
  const camera = fakeCamera();
  const controls = cameraControls(camera.transport, { operations: new Set([CONTROL_OP.GetDevicePropDesc]) });
  await assert.rejects(controls.capture(), /does not let a computer fire its shutter/);
  await assert.rejects(controls.change('iso', 100), /does not let a computer change its settings/);
  assert.equal(controls.canLiveView, false);
  assert.equal(await controls.liveView(), null);
  assert.ok(!camera.sent.some((r) => r.code === CONTROL_OP.InitiateCapture || r.code === CONTROL_OP.NikonGetLiveViewImg));
});

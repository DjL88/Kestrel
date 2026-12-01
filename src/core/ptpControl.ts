import { PTP_RESPONSE, PtpError, PtpReader, responseName, type PtpDeviceInfo } from './ptp';
import type { PtpTransport } from './ptpUsb';

/**
 * Remote control of a tethered camera over PTP (USB or Wi-Fi): read and change the main settings, fire the shutter, and
 * show live view. Pure apart from the transport it is handed; shared by every platform.
 *
 * Rules (owner, 1 Dec 2026): every change is shown and can be undone where the camera allows it (the value it had is
 * set back); only the settings listed here can be changed; nothing is ever deleted or formatted. Values are said the way
 * a photographer reads them (f/2.8, 1/250 s, ISO 800); a value InFlight does not know is shown as the camera's own
 * number, never guessed.
 */
export const CONTROL_OP = {
  InitiateCapture: 0x100e,
  GetDevicePropDesc: 0x1014,
  GetDevicePropValue: 0x1015,
  SetDevicePropValue: 0x1016,
  /** Nikon (libgphoto2 ptp.h): live view on and off, and one live view picture. */
  NikonStartLiveView: 0x9201,
  NikonEndLiveView: 0x9202,
  NikonGetLiveViewImg: 0x9203,
  /** Nikon: is the camera ready for the next command (after a capture or starting live view). */
  NikonDeviceReady: 0x90c8,
} as const;

/** The settings InFlight can read and change: standard PTP device properties (ISO 15740 §13). */
export const SETTING = {
  aperture: 0x5007,
  shutter: 0x500d,
  iso: 0x500f,
  focusMode: 0x500a,
  driveMode: 0x5013,
} as const;
export type SettingId = keyof typeof SETTING;
export const SETTING_IDS = Object.keys(SETTING) as SettingId[];

/** Read only, shown beside the settings. */
export const READOUT = { battery: 0x5001, program: 0x500e } as const;

/** PTP data types (§5.3). */
const TYPE = { INT8: 1, UINT8: 2, INT16: 3, UINT16: 4, INT32: 5, UINT32: 6, INT64: 7, UINT64: 8, STRING: 0xffff } as const;

export interface PropDesc {
  code: number;
  dataType: number;
  /** The camera lets this be changed now (it may not in some exposure modes, or while it is busy). */
  writable: boolean;
  current: number;
  /** The values the camera offers, in its order (an enumeration, or every step of a range). Empty when it offers none. */
  choices: number[];
}

function readValue(read: PtpReader, dataType: number): number {
  switch (dataType) {
    case TYPE.INT8: { const v = read.u8(); return v > 127 ? v - 256 : v; }
    case TYPE.UINT8: return read.u8();
    case TYPE.INT16: { const v = read.u16(); return v > 32767 ? v - 65536 : v; }
    case TYPE.UINT16: return read.u16();
    case TYPE.INT32: return read.u32() | 0;
    case TYPE.UINT32: return read.u32();
    case TYPE.INT64: case TYPE.UINT64: { const low = read.u32(); const high = read.u32(); return high * 2 ** 32 + low; }
    default: throw new PtpError('The camera described a setting in a way InFlight cannot read.');
  }
}

export function encodeValue(value: number, dataType: number): Uint8Array {
  const sizes: Record<number, number> = { [TYPE.INT8]: 1, [TYPE.UINT8]: 1, [TYPE.INT16]: 2, [TYPE.UINT16]: 2, [TYPE.INT32]: 4, [TYPE.UINT32]: 4 };
  const size = sizes[dataType];
  if (!size) throw new PtpError('InFlight cannot change this kind of setting.');
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  if (size === 1) view.setUint8(0, value & 0xff);
  else if (size === 2) view.setUint16(0, value & 0xffff, true);
  else view.setUint32(0, value >>> 0, true);
  return out;
}

/** A DevicePropDesc dataset: code, type, get/set, factory default, current value, then a range or an enumeration. */
export function parsePropDesc(bytes: Uint8Array): PropDesc {
  const read = new PtpReader(bytes);
  const code = read.u16();
  const dataType = read.u16();
  if (dataType === TYPE.STRING) throw new PtpError('InFlight cannot change this kind of setting.');
  const writable = read.u8() === 1;
  readValue(read, dataType); // factory default
  const current = readValue(read, dataType);
  const form = read.remaining > 0 ? read.u8() : 0;
  let choices: number[] = [];
  if (form === 1) {
    const min = readValue(read, dataType), max = readValue(read, dataType), step = readValue(read, dataType);
    // A range is offered as its steps, but never more than a sensible list (a 1-step ISO range would be thousands).
    if (step > 0 && (max - min) / step <= 400) for (let v = min; v <= max; v += step) choices.push(v);
  } else if (form === 2) {
    const count = read.u16();
    choices = Array.from({ length: count }, () => readValue(read, dataType));
  }
  return { code, dataType, writable, current, choices };
}

// ------------------------------------------------------------------ words

const trimmed = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, ''));

/** f/2.8 (PTP gives the f-number × 100). */
export function apertureWords(value: number): string {
  if (value <= 0 || value === 0xffff) return '—';
  return `f/${trimmed(Math.round(value / 10) / 10)}`;
}

/** 1/250 s, 0.3 s, 2 s, Bulb (PTP gives the time in 1/10,000 s; 0xFFFFFFFF is bulb on Nikon). */
export function shutterWords(value: number): string {
  if (value === 0xffffffff || value === 0x7fffffff) return 'Bulb';
  if (value === 0xfffffffd) return 'Time';
  if (value <= 0) return '—';
  const seconds = value / 10_000;
  if (seconds >= 0.3) return `${trimmed(Math.round(seconds * 10) / 10)} s`;
  return `1/${Math.round(1 / seconds)} s`;
}

export function isoWords(value: number): string {
  if (value === 0xffff || value === 0xffffffff || value <= 0) return 'Auto';
  return `ISO ${value}`;
}

/** Only the standard meanings (ISO 15740); a maker's own value is shown as its number, not guessed at. */
const FOCUS: Record<number, string> = { 1: 'Manual', 2: 'Autofocus', 3: 'Autofocus (macro)' };
const DRIVE: Record<number, string> = { 1: 'Single frame', 2: 'Continuous', 3: 'Time-lapse' };

export function settingWords(id: SettingId, value: number): string {
  switch (id) {
    case 'aperture': return apertureWords(value);
    case 'shutter': return shutterWords(value);
    case 'iso': return isoWords(value);
    case 'focusMode': return FOCUS[value] ?? `Camera mode ${value}`;
    case 'driveMode': return DRIVE[value] ?? `Camera mode ${value}`;
  }
}

// ------------------------------------------------------------------ the control session

export interface SettingState {
  id: SettingId;
  desc: PropDesc;
  /** The current value in words. */
  words: string;
}

export interface SettingChange { id: SettingId; before: number; after: number }

export interface CameraControls {
  /** Which settings this camera lets InFlight read (each also says whether it can be changed now). */
  settings(): Promise<SettingState[]>;
  /** Change one setting to one of the values the camera offers. Recorded so it can be undone. */
  change(id: SettingId, value: number): Promise<SettingState>;
  /** Put back the setting changed last, as it was. Null when there is nothing to undo. */
  undo(): Promise<SettingChange | null>;
  /** The changes made in this session, oldest first (shown to the person). */
  history(): readonly SettingChange[];
  /** Fire the shutter once. The new photo arrives through the tether like any other. */
  capture(): Promise<void>;
  canLiveView: boolean;
  /** One live view picture as JPEG bytes (starts live view on the first call). */
  liveView(): Promise<Uint8Array | null>;
  /** End live view (the camera's own screen comes back). */
  endLiveView(): Promise<void>;
}

function ok(code: number, what: string) {
  if (code !== PTP_RESPONSE.OK) throw new PtpError(`The camera refused to ${what} (${responseName(code)}).`, code);
}

/** The JPEG inside a live view reply: makers put their own header (focus point, level) before it. */
export function jpegFromLiveView(data: Uint8Array): Uint8Array | null {
  let start = -1;
  for (let i = 0; i + 2 < data.length; i++) if (data[i] === 0xff && data[i + 1] === 0xd8 && data[i + 2] === 0xff) { start = i; break; }
  if (start < 0) return null;
  let end = data.length;
  for (let i = data.length - 2; i > start; i--) if (data[i] === 0xff && data[i + 1] === 0xd9) { end = i + 2; break; }
  return data.subarray(start, end);
}

/**
 * Controls for a camera already in a PTP session (the tether opened it). `info` says what the camera supports: an
 * operation it does not list is never sent.
 */
export function cameraControls(transport: PtpTransport, info: Pick<PtpDeviceInfo, 'operations'> & Partial<Pick<PtpDeviceInfo, 'properties'>>): CameraControls {
  const changes: SettingChange[] = [];
  const has = (op: number) => info.operations.has(op);
  let liveViewOn = false;

  async function describe(id: SettingId): Promise<SettingState | null> {
    const response = await transport.transact({ code: CONTROL_OP.GetDevicePropDesc, params: [SETTING[id]] });
    if (response.code !== PTP_RESPONSE.OK) return null;
    const desc = parsePropDesc(response.data);
    return { id, desc, words: settingWords(id, desc.current) };
  }

  async function set(id: SettingId, value: number): Promise<SettingState> {
    const state = await describe(id);
    if (!state) throw new PtpError('The camera did not describe this setting.');
    if (!state.desc.writable) throw new PtpError('The camera does not let this be changed just now (its mode dial or a menu may decide it).');
    if (state.desc.choices.length && !state.desc.choices.includes(value)) throw new PtpError('The camera does not offer that value.');
    const response = await transport.transact({ code: CONTROL_OP.SetDevicePropValue, params: [SETTING[id]], dataOut: encodeValue(value, state.desc.dataType) });
    ok(response.code, 'change the setting');
    const after = await describe(id);
    if (!after) throw new PtpError('The camera did not describe this setting.');
    return after;
  }

  return {
    async settings() {
      if (!has(CONTROL_OP.GetDevicePropDesc)) return [];
      const ids = SETTING_IDS.filter((id) => !info.properties || info.properties.has(SETTING[id]));
      const out: SettingState[] = [];
      for (const id of ids) { const state = await describe(id).catch(() => null); if (state) out.push(state); }
      return out;
    },
    async change(id, value) {
      if (!has(CONTROL_OP.SetDevicePropValue)) throw new PtpError('This camera does not let a computer change its settings.');
      const before = (await describe(id))?.desc.current;
      const after = await set(id, value);
      if (before !== undefined && before !== after.desc.current) changes.push({ id, before, after: after.desc.current });
      return after;
    },
    async undo() {
      const last = changes.at(-1);
      if (!last) return null;
      await set(last.id, last.before);
      changes.pop();
      return last;
    },
    history: () => changes,
    async capture() {
      if (!has(CONTROL_OP.InitiateCapture)) throw new PtpError('This camera does not let a computer fire its shutter.');
      // 0, 0: the camera's own storage and its own format, as set on the camera.
      const response = await transport.transact({ code: CONTROL_OP.InitiateCapture, params: [0, 0] }, { timeoutMs: 30_000 });
      ok(response.code, 'take the picture');
    },
    canLiveView: has(CONTROL_OP.NikonStartLiveView) && has(CONTROL_OP.NikonGetLiveViewImg),
    async liveView() {
      if (!has(CONTROL_OP.NikonGetLiveViewImg)) return null;
      if (!liveViewOn) {
        const started = await transport.transact({ code: CONTROL_OP.NikonStartLiveView });
        if (started.code !== PTP_RESPONSE.OK && started.code !== PTP_RESPONSE.DeviceBusy) ok(started.code, 'start live view');
        liveViewOn = true;
        if (has(CONTROL_OP.NikonDeviceReady)) {
          for (let i = 0; i < 40; i++) {
            const ready = await transport.transact({ code: CONTROL_OP.NikonDeviceReady });
            if (ready.code !== PTP_RESPONSE.DeviceBusy) break;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
        }
      }
      const picture = await transport.transact({ code: CONTROL_OP.NikonGetLiveViewImg });
      if (picture.code !== PTP_RESPONSE.OK) return null;
      return jpegFromLiveView(picture.data);
    },
    async endLiveView() {
      if (!liveViewOn) return;
      liveViewOn = false;
      await transport.transact({ code: CONTROL_OP.NikonEndLiveView }).catch(() => undefined);
    },
  };
}


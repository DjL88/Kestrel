/**
 * Share › Video: H.264 encoding with WebCodecs and a minimal MP4 (ISO BMFF) muxer written here.
 *
 * No muxing dependency: package.json had no MIT/Apache MP4 muxer, and a single silent H.264 track needs only a few boxes
 * (ftyp, moov with one avc1 track, mdat). `muxMp4` is pure and unit-tested in Node; the WebCodecs part needs a browser.
 *
 * Never fakes output: when the browser cannot encode H.264 the caller gets `{ supported: false, reason }`, a message key.
 * Nothing here is user-visible text.
 */

export type VideoUnsupportedReason =
  | 'video.unsupported.noWebCodecs'
  | 'video.unsupported.noH264Encoder'
  | 'video.unsupported.noOffscreenCanvas';

export type VideoEncodeError = 'video.error.encoderFailed' | 'video.error.noDecoderConfig' | 'video.error.noFrames' | 'video.error.tooLarge';

export interface EncodeSettings { width: number; height: number; fps: number; bitrate?: number }

export type EncodeSupport = { supported: true; codec: string; config: VideoEncoderConfig } | { supported: false; reason: VideoUnsupportedReason };

/** H.264 profiles tried in order: High, Main, then Constrained Baseline, all at level 4.0 (covers 1080×1920 at 30 fps). */
export const H264_CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'] as const;

/** A comfortable bitrate for short clips: about 0.12 bits per pixel per frame (≈ 7.5 Mbit/s at 1080×1920, 30 fps). */
export function defaultBitrate({ width, height, fps }: EncodeSettings): number {
  return Math.round(width * height * fps * 0.12);
}

export async function detectVideoEncode(settings: EncodeSettings, env: { VideoEncoder?: typeof VideoEncoder } = globalThis as never): Promise<EncodeSupport> {
  const Encoder = env.VideoEncoder;
  if (typeof Encoder !== 'function' || typeof Encoder.isConfigSupported !== 'function') return { supported: false, reason: 'video.unsupported.noWebCodecs' };
  for (const codec of H264_CODECS) {
    const config: VideoEncoderConfig = {
      codec, width: settings.width, height: settings.height, framerate: settings.fps,
      bitrate: settings.bitrate ?? defaultBitrate(settings), latencyMode: 'quality', avc: { format: 'avc' },
    };
    try {
      const result = await Encoder.isConfigSupported(config);
      if (result.supported) return { supported: true, codec, config: { ...config, ...(result.config ?? {}), avc: { format: 'avc' } } };
    } catch { /* this codec string is not understood; try the next */ }
  }
  return { supported: false, reason: 'video.unsupported.noH264Encoder' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Encoder

export interface EncodedSample { data: Uint8Array; isKey: boolean; timestampUs: number }

export interface Mp4Encoder {
  /** Encode one frame. `index` sets its time (index / fps). Resolves once the encoder's queue has room again. */
  addFrame(source: CanvasImageSource, index: number): Promise<void>;
  /** Flush and mux. */
  finish(): Promise<Uint8Array>;
  /** Stop without output (cancel). Safe to call twice. */
  close(): void;
}

export class VideoEncodeFailure extends Error {
  constructor(readonly reason: VideoEncodeError, detail?: string) { super(detail ? `${reason}: ${detail}` : reason); this.name = 'VideoEncodeFailure'; }
}

/** Keyframe every 2 s, so platforms can trim the clip cleanly. */
const KEYFRAME_SECONDS = 2;
const MAX_QUEUE = 8;

export function createMp4Encoder(settings: EncodeSettings, support: Extract<EncodeSupport, { supported: true }>): Mp4Encoder {
  const samples: EncodedSample[] = [];
  let avcC: Uint8Array | undefined;
  let failure: Error | undefined;
  let closed = false;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const desc = meta?.decoderConfig?.description;
      if (desc && !avcC) avcC = toBytes(desc);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, isKey: chunk.type === 'key', timestampUs: chunk.timestamp });
    },
    error: (e) => { failure = e instanceof Error ? e : new Error(String(e)); },
  });
  encoder.configure(support.config);
  const frameUs = 1_000_000 / settings.fps;
  const keyEvery = Math.max(1, Math.round(settings.fps * KEYFRAME_SECONDS));

  const check = () => { if (failure) throw new VideoEncodeFailure('video.error.encoderFailed', failure.message); };

  return {
    async addFrame(source, index) {
      check();
      const frame = new VideoFrame(source, { timestamp: Math.round(index * frameUs), duration: Math.round(frameUs) });
      try { encoder.encode(frame, { keyFrame: index % keyEvery === 0 }); } finally { frame.close(); }
      while (encoder.encodeQueueSize > MAX_QUEUE && !failure) await new Promise((r) => setTimeout(r, 1));
      check();
    },
    async finish() {
      check();
      await encoder.flush();
      check();
      encoder.close(); closed = true;
      if (!samples.length) throw new VideoEncodeFailure('video.error.noFrames');
      if (!avcC) throw new VideoEncodeFailure('video.error.noDecoderConfig');
      return muxMp4({ width: settings.width, height: settings.height, fps: settings.fps, avcC, samples });
    },
    close() {
      if (closed) return;
      closed = true;
      try { encoder.close(); } catch { /* already closed */ }
    },
  };
}

function toBytes(src: AllowSharedBufferSource): Uint8Array {
  if (src instanceof ArrayBuffer) return new Uint8Array(src.slice(0));
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength) as ArrayBuffer);
  return new Uint8Array(src as ArrayBufferLike).slice();
}

// ---------------------------------------------------------------------------------------------------------------------
// MP4 muxer (ISO/IEC 14496-12 and 14496-15): one H.264 video track, all samples in one chunk, moov before mdat.

export interface MuxInput {
  width: number;
  height: number;
  fps: number;
  /** AVCDecoderConfigurationRecord (the `description` WebCodecs gives with `avc: { format: 'avc' }`). */
  avcC: Uint8Array;
  /** Samples in decode order, length-prefixed NAL units (AVCC format). */
  samples: EncodedSample[];
}

class Writer {
  private chunks: Uint8Array[] = [];
  size = 0;
  bytes(b: Uint8Array | number[]) { const u = b instanceof Uint8Array ? b : Uint8Array.from(b); this.chunks.push(u); this.size += u.length; return this; }
  u8(v: number) { return this.bytes([v & 0xff]); }
  u16(v: number) { return this.bytes([(v >>> 8) & 0xff, v & 0xff]); }
  u32(v: number) { return this.bytes([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]); }
  i32(v: number) { return this.u32(v >>> 0); }
  str(s: string) { return this.bytes([...s].map((c) => c.charCodeAt(0))); }
  zeros(n: number) { return this.bytes(new Uint8Array(n)); }
  out(): Uint8Array { const o = new Uint8Array(this.size); let p = 0; for (const c of this.chunks) { o.set(c, p); p += c.length; } return o; }
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const w = new Writer();
  const size = 8 + parts.reduce((n, p) => n + p.length, 0);
  w.u32(size).str(type);
  parts.forEach((p) => w.bytes(p));
  return w.out();
}

function fullBox(type: string, version: number, flags: number, body: Uint8Array, ...children: Uint8Array[]): Uint8Array {
  const head = new Writer().u8(version).u8(flags >>> 16).u16(flags & 0xffff).out();
  return box(type, head, body, ...children);
}

const UNITY_MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];
const MOVIE_TIMESCALE = 1000;

/** Builds a complete, playable MP4 (moov first, so it streams). Pure: works in Node for tests. */
export function muxMp4(input: MuxInput): Uint8Array {
  const { width, height, fps, avcC, samples } = input;
  if (!samples.length) throw new VideoEncodeFailure('video.error.noFrames');
  // Media timescale: fps × 1000 keeps integer durations for 30 fps (and 29.97-like rates if ever needed).
  const timescale = Math.round(fps * 1000);
  const sampleDelta = 1000;
  const n = samples.length;
  const mediaDuration = n * sampleDelta;
  const movieDuration = Math.round((mediaDuration / timescale) * MOVIE_TIMESCALE);
  const mdatPayload = samples.reduce((s, x) => s + x.data.length, 0);
  if (mdatPayload + 8 > 0xffffffff) throw new VideoEncodeFailure('video.error.tooLarge');

  // Composition offsets, only needed when presentation order differs from decode order (B-frames).
  const dtsUs = samples.map((_, i) => (i * 1_000_000) / fps);
  const t0 = samples[0].timestampUs;
  const ctts = samples.map((s, i) => Math.round((((s.timestampUs - t0) - dtsUs[i]) * timescale) / 1_000_000));
  const needsCtts = ctts.some((c) => c !== 0);

  const ftyp = box('ftyp', new Writer().str('isom').u32(0x200).str('isom').str('iso2').str('avc1').str('mp41').out());

  const buildMoov = (chunkOffset: number) => {
    const mvhd = fullBox('mvhd', 0, 0, (() => {
      const w = new Writer().u32(0).u32(0).u32(MOVIE_TIMESCALE).u32(movieDuration).u32(0x00010000).u16(0x0100).zeros(10);
      UNITY_MATRIX.forEach((m) => w.u32(m));
      return w.zeros(24).u32(2).out(); // next_track_ID
    })());
    const tkhd = fullBox('tkhd', 0, 0x000003, (() => {
      const w = new Writer().u32(0).u32(0).u32(1).u32(0).u32(movieDuration).zeros(8).u16(0).u16(0).u16(0).u16(0);
      UNITY_MATRIX.forEach((m) => w.u32(m));
      return w.u32(width * 0x10000).u32(height * 0x10000).out();
    })());
    const mdhd = fullBox('mdhd', 0, 0, new Writer().u32(0).u32(0).u32(timescale).u32(mediaDuration).u16(0x55c4 /* 'und' */).u16(0).out());
    const hdlr = fullBox('hdlr', 0, 0, new Writer().u32(0).str('vide').zeros(12).str('VideoHandler').u8(0).out());
    const vmhd = fullBox('vmhd', 0, 1, new Writer().u16(0).zeros(6).out());
    const dinf = box('dinf', fullBox('dref', 0, 0, new Writer().u32(1).out(), fullBox('url ', 0, 1, new Uint8Array(0))));
    const avc1 = box('avc1',
      new Writer().zeros(6).u16(1).zeros(16).u16(width).u16(height).u32(0x00480000).u32(0x00480000).u32(0).u16(1).zeros(32).u16(0x0018).u16(0xffff).out(),
      box('avcC', avcC),
      box('pasp', new Writer().u32(1).u32(1).out()));
    const stsd = fullBox('stsd', 0, 0, new Writer().u32(1).out(), avc1);
    const stts = fullBox('stts', 0, 0, new Writer().u32(1).u32(n).u32(sampleDelta).out());
    const keys = samples.map((s, i) => (s.isKey ? i + 1 : 0)).filter(Boolean);
    const stssW = new Writer().u32(keys.length); keys.forEach((k) => stssW.u32(k));
    const stss = fullBox('stss', 0, 0, stssW.out());
    const stszW = new Writer().u32(0).u32(n); samples.forEach((s) => stszW.u32(s.data.length));
    const stsz = fullBox('stsz', 0, 0, stszW.out());
    const stsc = fullBox('stsc', 0, 0, new Writer().u32(1).u32(1).u32(n).u32(1).out());
    const stco = fullBox('stco', 0, 0, new Writer().u32(1).u32(chunkOffset).out());
    const stblParts = [stsd, stts];
    if (needsCtts) {
      const w = new Writer().u32(n); ctts.forEach((c) => w.u32(1).i32(c));
      stblParts.push(fullBox('ctts', 1, 0, w.out()));
    }
    stblParts.push(stss, stsz, stsc, stco);
    const stbl = box('stbl', ...stblParts);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, mdia);
    return box('moov', mvhd, trak);
  };

  // The moov's size does not depend on the offset's value, so build once to measure, then again with the real offset.
  const moovSize = buildMoov(0).length;
  const moov = buildMoov(ftyp.length + moovSize + 8);
  const mdatHead = new Writer().u32(8 + mdatPayload).str('mdat').out();
  const out = new Uint8Array(ftyp.length + moov.length + mdatHead.length + mdatPayload);
  let p = 0;
  for (const part of [ftyp, moov, mdatHead]) { out.set(part, p); p += part.length; }
  for (const s of samples) { out.set(s.data, p); p += s.data.length; }
  return out;
}

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { detectVideoEncode, muxMp4, type EncodedSample } from './videoEncode';

interface Box { type: string; start: number; size: number; body: number }

function readBoxes(buf: Uint8Array, start = 0, end = buf.length): Box[] {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    const size = dv.getUint32(p);
    const type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
    assert.ok(size >= 8 && p + size <= end, `box ${type} at ${p} has a bad size ${size}`);
    out.push({ type, start: p, size, body: p + 8 });
    p += size;
  }
  assert.equal(p, end, 'boxes fill their parent exactly');
  return out;
}

function find(buf: Uint8Array, path: string[]): Box {
  let boxes = readBoxes(buf);
  let found: Box | undefined;
  for (const [i, type] of path.entries()) {
    found = boxes.find((b) => b.type === type);
    assert.ok(found, `no ${path.slice(0, i + 1).join('/')}`);
    // stsd has an 8-byte header (version/flags + count) and avc1 a 78-byte sample entry before their children.
    const skip = type === 'stsd' ? 8 : type === 'avc1' ? 78 : 0;
    if (i < path.length - 1) boxes = readBoxes(buf, found.body + skip, found.start + found.size);
  }
  return found!;
}

const fakeAvcC = Uint8Array.from([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 2, 0x68, 0xee]);
const sample = (n: number, isKey: boolean, i: number): EncodedSample => ({ data: Uint8Array.from({ length: n }, (_, k) => (k + i) & 0xff), isKey, timestampUs: Math.round((i * 1e6) / 30) });

test('muxMp4 lays out ftyp, moov (before mdat) and mdat, and stco points at the first sample', () => {
  const samples = [sample(100, true, 0), sample(40, false, 1), sample(55, false, 2)];
  const mp4 = muxMp4({ width: 1080, height: 1920, fps: 30, avcC: fakeAvcC, samples });
  assert.deepEqual(readBoxes(mp4).map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  const dv = new DataView(mp4.buffer);
  const stco = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stco']);
  const offset = dv.getUint32(stco.body + 8);
  assert.deepEqual([...mp4.subarray(offset, offset + 100)], [...samples[0].data]);
  const stsz = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsz']);
  assert.equal(dv.getUint32(stsz.body + 8), 3);
  assert.deepEqual([0, 1, 2].map((i) => dv.getUint32(stsz.body + 12 + i * 4)), [100, 40, 55]);
  const stss = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stss']);
  assert.equal(dv.getUint32(stss.body + 4), 1);
  assert.equal(dv.getUint32(stss.body + 8), 1);
  const avcC = find(mp4, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'avc1', 'avcC']);
  assert.deepEqual([...mp4.subarray(avcC.body, avcC.start + avcC.size)], [...fakeAvcC]);
  const tkhd = find(mp4, ['moov', 'trak', 'tkhd']);
  assert.equal(dv.getUint32(tkhd.start + tkhd.size - 8) / 65536, 1080);
  assert.equal(dv.getUint32(tkhd.start + tkhd.size - 4) / 65536, 1920);
  const mdhd = find(mp4, ['moov', 'trak', 'mdia', 'mdhd']);
  // mdhd body: version/flags, creation, modification, timescale, duration. 3 frames at 30 fps = 0.1 s.
  assert.ok(Math.abs(dv.getUint32(mdhd.body + 16) / dv.getUint32(mdhd.body + 12) - 0.1) < 1e-9);
});

test('muxMp4 adds ctts only when presentation order differs from decode order', () => {
  const inOrder = muxMp4({ width: 16, height: 16, fps: 30, avcC: fakeAvcC, samples: [sample(10, true, 0), sample(10, false, 1)] });
  const stbl = find(inOrder, ['moov', 'trak', 'mdia', 'minf', 'stbl']);
  assert.ok(!readBoxes(inOrder, stbl.body, stbl.start + stbl.size).some((b) => b.type === 'ctts'));
  const s = [sample(10, true, 0), sample(10, false, 2), sample(10, false, 1)];
  s[1].timestampUs = Math.round(2e6 / 30); s[2].timestampUs = Math.round(1e6 / 30);
  const reordered = muxMp4({ width: 16, height: 16, fps: 30, avcC: fakeAvcC, samples: s });
  find(reordered, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'ctts']);
});

test('muxMp4 refuses an empty clip', () => {
  assert.throws(() => muxMp4({ width: 16, height: 16, fps: 30, avcC: fakeAvcC, samples: [] }), /video\.error\.noFrames/);
});

test('detectVideoEncode reports plainly when WebCodecs is missing or cannot do H.264 — never fakes support', async () => {
  assert.deepEqual(await detectVideoEncode({ width: 1080, height: 1920, fps: 30 }, {}), { supported: false, reason: 'video.unsupported.noWebCodecs' });
  const NoH264 = Object.assign(function () { /* stand-in */ }, { isConfigSupported: async () => ({ supported: false }) }) as unknown as typeof VideoEncoder;
  assert.deepEqual(await detectVideoEncode({ width: 1080, height: 1920, fps: 30 }, { VideoEncoder: NoH264 }), { supported: false, reason: 'video.unsupported.noH264Encoder' });
  const tried: string[] = [];
  const MainOnly = Object.assign(function () { /* stand-in */ }, { isConfigSupported: async (c: VideoEncoderConfig) => { tried.push(c.codec); return { supported: c.codec === 'avc1.4d0028', config: c }; } }) as unknown as typeof VideoEncoder;
  const ok = await detectVideoEncode({ width: 1080, height: 1920, fps: 30 }, { VideoEncoder: MainOnly });
  assert.equal(ok.supported, true);
  assert.equal(ok.supported && ok.codec, 'avc1.4d0028');
  assert.deepEqual(tried, ['avc1.640028', 'avc1.4d0028']);
});

/** Split an Annex B stream (with access unit delimiters) into AVCC samples, plus the SPS and PPS. */
function annexBToSamples(stream: Uint8Array) {
  const nals: Uint8Array[] = [];
  let i = 0, start = -1;
  while (i + 3 <= stream.length) {
    const sc3 = stream[i] === 0 && stream[i + 1] === 0 && stream[i + 2] === 1;
    if (sc3) {
      if (start >= 0) { let end = i; while (end > start && stream[end - 1] === 0) end--; nals.push(stream.subarray(start, end)); }
      i += 3; start = i;
    } else i++;
  }
  if (start >= 0) nals.push(stream.subarray(start));
  let sps: Uint8Array | undefined, pps: Uint8Array | undefined;
  const aus: Uint8Array[][] = [];
  for (const nal of nals) {
    const type = nal[0] & 0x1f;
    if (type === 9) { aus.push([]); continue; }
    if (type === 7) { sps ??= nal; continue; }
    if (type === 8) { pps ??= nal; continue; }
    (aus[aus.length - 1] ??= (aus.push([]), aus[aus.length - 1])).push(nal);
  }
  const samples: EncodedSample[] = aus.filter((a) => a.length).map((au, k) => {
    const len = au.reduce((n, x) => n + 4 + x.length, 0);
    const data = new Uint8Array(len); const dv = new DataView(data.buffer); let p = 0;
    for (const x of au) { dv.setUint32(p, x.length); data.set(x, p + 4); p += 4 + x.length; }
    return { data, isKey: au.some((x) => (x[0] & 0x1f) === 5), timestampUs: Math.round((k * 1e6) / 30) };
  });
  assert.ok(sps && pps);
  const avcC = Uint8Array.from([1, sps[1], sps[2], sps[3], 0xff, 0xe1, sps.length >> 8, sps.length & 0xff, ...sps, 1, pps.length >> 8, pps.length & 0xff, ...pps]);
  return { samples, avcC };
}

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;

test('muxMp4 output of real H.264 (1 s, synthetic test pattern) is read by ffprobe and decodes without errors',
  { skip: hasFfmpeg ? false : 'NOT RUN: ffmpeg/ffprobe not installed' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'kestrel-mux-'));
    try {
      const h264 = join(dir, 'in.h264');
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30', '-t', '1', '-c:v', 'libx264',
        '-bf', '0', '-g', '60', '-pix_fmt', 'yuv420p', '-x264-params', 'aud=1', '-f', 'h264', h264]);
      const { samples, avcC } = annexBToSamples(new Uint8Array(readFileSync(h264)));
      assert.equal(samples.length, 30);
      const mp4 = join(dir, 'out.mp4');
      writeFileSync(mp4, muxMp4({ width: 360, height: 640, fps: 30, avcC, samples }));
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', mp4]).toString());
      const v = probe.streams[0];
      assert.equal(v.codec_name, 'h264');
      assert.equal(v.width, 360);
      assert.equal(v.height, 640);
      assert.equal(v.r_frame_rate, '30/1');
      assert.equal(Number(v.nb_read_frames), 30);
      assert.equal(probe.streams.length, 1, 'silent: no audio track');
      assert.ok(Math.abs(Number(probe.format.duration) - 1) < 0.01);
      const decode = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', mp4, '-f', 'null', '-']);
      assert.equal(decode.status, 0);
      assert.equal(decode.stderr.toString().trim(), '');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

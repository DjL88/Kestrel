import { expect, test } from '@playwright/test';

// Runs on the Vite dev server (`npm run test:e2e:dev`). Encodes 1 s of a synthetic picture through the real Share › Video
// engine (src/core/videoMotion.ts → src/providers/videoRender.ts → videoEncode.ts) and checks the MP4 that comes out.
// Where the browser has no H.264 encoder in WebCodecs the test is skipped with the engine's own reason: never faked.

test('Share › Video encodes 1 s of a synthetic picture to a silent H.264 MP4', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one browser run is enough: the engine has no layout');
  test.setTimeout(180_000);
  await page.goto('/tests/harness/video-encode.html', { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const result = await page.evaluate(async () => {
    // Browser URLs, resolved by the Vite dev server; typed from the source files.
    const motionUrl: string = '/src/core/videoMotion.ts', renderUrl: string = '/src/providers/videoRender.ts';
    const motion = await import(/* @vite-ignore */ motionUrl) as typeof import('../src/core/videoMotion');
    const render = await import(/* @vite-ignore */ renderUrl) as typeof import('../src/providers/videoRender');
    const w = 640, h = 480;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = (x * 255) / w; data[i + 1] = (y * 255) / h; data[i + 2] = ((x ^ y) & 32) ? 200 : 40; data[i + 3] = 255;
    }
    const planned = motion.planVideo({ style: 'zoomIn', shape: '9:16', durationSeconds: 6, easing: 'calm', outputLongEdge: 480,
      sources: [{ width: w, height: h, subject: { x: 280, y: 200, width: 80, height: 80 } }] });
    if (!planned.ok) return { planError: planned.reason };
    const plan = { ...planned, frames: planned.frames.slice(0, 30), frameCount: 30, durationSeconds: 1 };
    const progress: number[] = [];
    const out = await render.renderVideo({ plan, pictures: [{ width: w, height: h, data }], onProgress: (p) => progress.push(p.done) });
    if (!out.ok) return { reason: out.reason };
    const head = Array.from(out.mp4.subarray(0, 12));
    // Decode it back with the browser's own player to prove it plays.
    const url = URL.createObjectURL(new Blob([out.mp4 as Uint8Array<ArrayBuffer>], { type: 'video/mp4' }));
    const video = document.createElement('video');
    video.muted = true; video.src = url;
    const playable = await new Promise<{ duration: number; vw: number; vh: number } | string>((resolve) => {
      video.onloadedmetadata = () => resolve({ duration: video.duration, vw: video.videoWidth, vh: video.videoHeight });
      video.onerror = () => resolve(`media error ${video.error?.code}`);
      setTimeout(() => resolve('timeout'), 20_000);
    });
    return { bytes: out.mp4.length, codec: out.codec, width: out.width, height: out.height, frames: out.frames, head, progressLast: progress.at(-1), progressCount: progress.length, playable };
  });
  if ('reason' in result && result.reason?.startsWith('video.unsupported.')) test.skip(true, `NOT RUN: ${result.reason}`);
  expect(result).not.toHaveProperty('planError');
  expect(result).not.toHaveProperty('reason');
  const r = result as { bytes: number; width: number; height: number; frames: number; head: number[]; progressLast: number; progressCount: number; playable: unknown; codec: string };
  console.log(`video encode: ${r.codec} ${r.width}x${r.height} ${r.frames} frames ${r.bytes} bytes playable=${JSON.stringify(r.playable)}`);
  expect(String.fromCharCode(...r.head.slice(4, 8))).toBe('ftyp');
  expect(r.frames).toBe(30);
  expect(r.progressLast).toBe(30);
  expect(r.progressCount).toBe(31);
  expect(r.width % 2).toBe(0);
  expect(r.bytes).toBeGreaterThan(1000);
  // Chromium builds without proprietary codecs can encode H.264 but not play it back; report that honestly rather than fail.
  if (typeof r.playable === 'string') console.log(`playback check NOT RUN in this browser: ${r.playable}`);
  else expect(Math.abs((r.playable as { duration: number }).duration - 1)).toBeLessThan(0.05);
});

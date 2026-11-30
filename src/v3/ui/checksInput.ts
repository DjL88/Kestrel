/**
 * What the Auto tab's checks read, gathered from what the page has (pure; checksInput.test.ts).
 *
 * LOCAL ADAPTER (contract need for the integrator, see the P5 report): `clippedSky.measureSkyClip` wants the 16-bit
 * develop and the sensor's clip levels, which live in the engine. Until the engine offers that measure (proposed:
 * `V3Engine.skyClip(id): Promise<SkyClipReport | null>`), the page measures what it can honestly see:
 * - "looks white": the picture on screen (the exact render, display-encoded) at or above 254 in any channel, OR the
 *   working stage clipped in any channel. The second matters: a highlight shoulder can lay a blown sky down to a flat
 *   253 grey, which is still clipped and must never read as "nothing clipped";
 * - of those, the working stage (the engine's proxy, before tone) tells whether the stage still held detail there
 *   ("brought back": the edit pushed it to white, a highlight shoulder brings it back), was clipped in some channels
 *   ("partly clipped") or in all three ("blown": nothing to bring back).
 * The sky region is the classical estimate, so it is always labelled approximate. Without the stage there is no split,
 * so no Fix is offered (unknown stays unknown).
 */
import { estimateSky, type ClipShares, type SkyClipReport } from '../../core/clippedSky';
import type { V3Photo } from '../contract';

export interface Rgba { data: Uint8ClampedArray | Uint8Array; width: number; height: number }

const WHITE = 254;
const MAP_EDGE = 64;

/** The photo's burst: its size and where it ranks by measured sharpness (0 = sharpest). Null when alone. */
export function burstSharpness(photos: readonly V3Photo[], photo: V3Photo): { size: number; sharpnessRank: number } | null {
  if (!photo.measures || photo.groupSize < 2) return null;
  const group = photos.filter((p) => p.groupId === photo.groupId && p.measures);
  if (group.length < 2) return null;
  const mine = photo.measures.peakSharpness;
  const rank = group.filter((p) => p.id !== photo.id && (p.measures!.peakSharpness > mine)).length;
  return { size: group.length, sharpnessRank: rank };
}

const valid = (p: Rgba | null | undefined): p is Rgba =>
  !!p && Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height) && p.width >= 8 && p.height >= 8 && p.data.length === p.width * p.height * 4;

/** RGBA bytes as the 16-bit RGB `clippedSky` reads (×257, so 255 is 65535). */
export function rgbaTo16(p: Rgba): { data: Uint16Array; width: number; height: number } {
  const data = new Uint16Array(p.width * p.height * 3);
  for (let i = 0, j = 0; j < data.length; i += 4, j += 3) { data[j] = p.data[i] * 257; data[j + 1] = p.data[i + 1] * 257; data[j + 2] = p.data[i + 2] * 257; }
  return { data, width: p.width, height: p.height };
}

/** The clipped-sky measure from the picture on screen and the working stage, both at the same size. */
export function skyClipFromPreview(after: Rgba | null | undefined, stage: Rgba | null | undefined): SkyClipReport | null {
  if (!valid(after) || !valid(stage) || after.width !== stage.width || after.height !== stage.height) return null;
  const { width, height } = after;
  const n = width * height;
  // The sky is found on the brighter of the two pictures, so a sky the edit laid down to grey is still found.
  const brighter: Rgba = { data: new Uint8ClampedArray(after.data.length), width, height };
  for (let i = 0; i < after.data.length; i += 1) brighter.data[i] = Math.max(after.data[i], stage.data[i]);
  const sky = estimateSky(rgbaTo16(brighter), WHITE * 257);
  let area = 0;
  for (let i = 0; i < n; i += 1) if (sky[i] >= 128) area += 1;
  const useSky = area / n >= 0.02;
  const counts = { looksWhite: 0, recoverable: 0, rebuildable: 0, blown: 0 };
  const frameCounts = { looksWhite: 0, recoverable: 0, rebuildable: 0, blown: 0 };
  const headroom: number[] = [];
  const mapW = Math.min(MAP_EDGE, width), mapH = Math.max(1, Math.round(mapW * height / width));
  const mapBlown = new Uint32Array(mapW * mapH), mapAll = new Uint32Array(mapW * mapH);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const x = p % width, y = (p - x) / width;
    const cell = Math.min(mapH - 1, Math.floor(y * mapH / height)) * mapW + Math.min(mapW - 1, Math.floor(x * mapW / width));
    mapAll[cell] += 1;
    const r = stage.data[i], g = stage.data[i + 1], b = stage.data[i + 2];
    const clipped = (r >= WHITE ? 1 : 0) + (g >= WHITE ? 1 : 0) + (b >= WHITE ? 1 : 0);
    if (clipped === 0 && !(after.data[i] >= WHITE || after.data[i + 1] >= WHITE || after.data[i + 2] >= WHITE)) continue;
    const kind = clipped === 0 ? 'recoverable' : clipped === 3 ? 'blown' : 'rebuildable';
    const inArea = !useSky || sky[p] >= 128;
    for (const c of inArea ? [counts, frameCounts] : [frameCounts]) { c.looksWhite += 1; c[kind] += 1; }
    if (kind === 'blown') mapBlown[cell] += 1;
    if (kind === 'recoverable' && inArea) headroom.push(Math.log2(255 / Math.max(1, Math.max(r, g, b))));
  }
  const areaPixels = useSky ? area : n;
  const share = (c: typeof counts, of: number): ClipShares => ({
    looksWhite: of ? c.looksWhite / of : 0, recoverable: of ? c.recoverable / of : 0, rebuildable: of ? c.rebuildable / of : 0, blown: of ? c.blown / of : 0,
  });
  headroom.sort((a, b) => a - b);
  const p99 = headroom.length ? headroom[Math.min(headroom.length - 1, Math.floor(0.99 * headroom.length))] : 0;
  return {
    scope: useSky ? 'sky-approximate' : 'frame',
    shares: share(counts, areaPixels),
    ofFrame: share(frameCounts, n),
    areaShare: areaPixels / n,
    headroomEv: Math.max(0, Math.round(p99 * 100) / 100),
    blownMap: { w: mapW, h: mapH, cells: Uint8Array.from(mapBlown, (v, k) => (mapAll[k] ? Math.round(255 * v / mapAll[k]) : 0)) },
    samples: n,
  };
}

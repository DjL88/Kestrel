/**
 * The pixel readout: which picture is on screen, how many pixels it has, how far it is enlarged, and where the time
 * went before it landed. It tells a thumbnail waiting in the queue (source thumb512 while the status is Waiting or
 * Editing) from a finished picture shown past its pixels (upscale above 1.1 on exactBitmap or afterJpeg).
 *
 * The data attributes (`pixelAttrs`) are always on the picture: cheap, and the browser tests read them. The overlay is
 * only drawn with `?debug=pixels` in the address; it is off by default, and nothing in it leaves the device.
 */
import type { V3DevelopPool, V3EditState } from '../contract';

/**
 * Which picture is on top: the 512 px thumbnail, the camera's mid preview (or the picture at 2,048 px) shown while
 * waiting, the review JPEGs, the exact bitmap, the GPU draft or 100% tiles.
 */
export type PixelSource = 'none' | 'thumb512' | 'screenPreview' | 'afterJpeg' | 'beforeJpeg' | 'exactBitmap' | 'draft' | 'tiles';

export interface PixelSize { width: number; height: number }

export type EditTiming = NonNullable<V3EditState['timing']>;

const longEdge = (size: PixelSize) => Math.max(size.width, size.height);

/**
 * How far the source is enlarged on screen: the CSS long edge × device pixels × zoom over the source's long edge, to 2 dp.
 * Null when any part is unknown, never a guess.
 */
export function upscaleOf(content: PixelSize, source: PixelSize | null, dpr: number, scale: number): number | null {
  if (!source || !(longEdge(source) > 0) || !(longEdge(content) > 0) || !(dpr > 0) || !(scale > 0)) return null;
  return Math.round((longEdge(content) * dpr * scale / longEdge(source)) * 100) / 100;
}

/**
 * The size an img with `object-fit: contain` draws its picture at inside its box: scaled up or down to fit, never capped
 * at the picture's own pixels (unlike the Edit canvas's fit). Null when any part is unknown.
 */
export function containedSize(box: PixelSize, pixels: PixelSize | null): PixelSize | null {
  if (!pixels || !(box.width > 0) || !(box.height > 0) || !(pixels.width > 0) || !(pixels.height > 0)) return null;
  const ratio = Math.min(box.width / pixels.width, box.height / pixels.height);
  return { width: pixels.width * ratio, height: pixels.height * ratio };
}

/**
 * The top picture in the Edit canvas, in the order it stacks them (img, exact layer, live draft, detail tiles). `screen`
 * says the waiting picture is the mid preview rather than the thumbnail.
 */
export function editSource(shown: {
  picture: boolean; after: boolean; before: boolean; exact: boolean; draft: boolean; tiles: boolean; screen?: boolean;
}): PixelSource {
  if (!shown.picture) return 'none';
  const waiting: PixelSource = shown.screen ? 'screenPreview' : 'thumb512';
  if (shown.before) return shown.after ? 'beforeJpeg' : waiting;
  if (shown.tiles) return 'tiles';
  if (shown.draft) return 'draft';
  if (shown.exact) return 'exactBitmap';
  return shown.after ? 'afterJpeg' : waiting;
}

/** The data attributes for the picture element: always set, empty when a value is unknown. */
export function pixelAttrs(source: PixelSource, size: PixelSize | null, upscale: number | null) {
  return {
    'data-source': source,
    'data-source-px': size ? `${size.width}x${size.height}` : '',
    'data-upscale': upscale === null ? '' : String(upscale),
  };
}

/** The overlay is on only with `debug=pixels` in the address. */
export function pixelDebugOn(search: string): boolean {
  return /[?&]debug=pixels(&|$)/.test(search);
}

const ms = (value: number) => `${Math.round(value)} ms`;

/** Where the time went for this photo's edit: the wait in the queue (and for the one full-size lock), develop, analyse. */
export function timingWords(timing: EditTiming | undefined): string[] {
  if (!timing) return [];
  const words: string[] = [];
  if (timing.queuedAt !== undefined && timing.startedAt !== undefined) words.push(`Waited ${ms(timing.startedAt - timing.queuedAt)}`);
  if (timing.developMs !== undefined) words.push(`Develop ${ms(timing.developMs)}`);
  if (timing.analyseMs !== undefined) words.push(`Analyse ${ms(timing.analyseMs)}`);
  return words;
}

const debugOn = () => typeof location !== 'undefined' && pixelDebugOn(location.search);

/** The small overlay, only with ?debug=pixels. An engineer's readout, so plain English rather than translated words. */
/** The develop pool line: how many photos are developed at once, from what, and how many are running now. */
export function poolWords(pool: V3DevelopPool | null | undefined): string[] {
  if (!pool) return [];
  const from = { measured: 'measured free memory', device: 'browser memory', unknown: 'memory unknown', setting: 'Faster saves' }[pool.memoryFrom];
  return [`Develops at once ${pool.size} (${from}), running ${pool.running}`];
}

export function PixelDebug({ source, size, upscale, status, timing, pool }: {
  source: PixelSource;
  size: PixelSize | null;
  upscale: number | null;
  status?: string;
  timing?: EditTiming;
  /** The develop pool now (engine.developPool()). */
  pool?: V3DevelopPool | null;
}) {
  if (!debugOn()) return null;
  const lines = [
    `Source ${source}`,
    `Pixels ${size ? `${size.width} × ${size.height}` : 'unknown'}`,
    `Upscale ${upscale === null ? 'unknown' : `${upscale.toFixed(2)}×`}`,
    ...(status ? [`Status ${status}`] : []),
    ...timingWords(timing),
    ...poolWords(pool),
  ];
  return (
    <div data-testid="v3-pixel-debug" aria-hidden="true" style={{
      position: 'absolute', left: 8, top: 8, zIndex: 5, pointerEvents: 'none', padding: '4px 8px', borderRadius: 4,
      background: 'rgba(0, 0, 0, 0.72)', color: '#fff', font: '12px/1.4 ui-monospace, Menlo, Consolas, monospace', whiteSpace: 'pre',
    }}>
      {lines.join('\n')}
    </div>
  );
}

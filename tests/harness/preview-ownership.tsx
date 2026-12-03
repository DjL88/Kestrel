import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { DEFAULT_EDIT, type PhotoEdit } from '../../src/core/photoEdits';
import type { V3Engine, V3Proxy } from '../../src/v3/contract';
import { LivePreview } from '../../src/v3/ui/live/LivePreview';
import { ExactPreview } from '../../src/v3/ui/live/ExactPreview';

// Actual display components, synthetic pixels and deliberately delayed engine replies. No production test hooks.
const root = createRoot(document.getElementById('preview')!);
const requests: { id: string; resolve: (proxy: V3Proxy | null) => void }[] = [];
const bitmaps: ImageBitmap[] = [];
const available: boolean[] = [];
const painted: { id: string; seq: number }[] = [];
let bitmap: ImageBitmap | null = null;
let props = { id: 'a', stageKey: 'first', ready: true, draft: { ...DEFAULT_EDIT } as PhotoEdit | null, seq: 1, hidden: false };
const engine = {
  proxy: (id: string) => new Promise<V3Proxy | null>(resolve => requests.push({ id, resolve })),
  exactBitmap: () => bitmap,
} as unknown as V3Engine;
const render = () => flushSync(() => root.render(<>
  <LivePreview engine={engine} id={props.id} stageKey={props.stageKey} ready={props.ready} draft={props.draft}
    onAvailable={value => available.push(value)} />
  <ExactPreview engine={engine} id={props.id} seq={props.seq} hidden={props.hidden} onDrawn={value => painted.push(value)} />
</>));
async function picture(colour: string, width = 8, height = 8) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d')!;
  context.fillStyle = colour; context.fillRect(0, 0, width, height);
  const result = await createImageBitmap(canvas);
  bitmaps.push(result);
  return result;
}
const realCancel = window.cancelAnimationFrame.bind(window);
const queued = new Map<number, FrameRequestCallback>();
let nextFrame = 100000;
export const harness = {
  update(next: Partial<typeof props>) { props = { ...props, ...next }; render(); },
  async reply(index: number, id: string, stageKey: string, colour = '#ff0000') {
    const result = await picture(colour);
    requests[index].resolve({ id, stageKey, bitmap: result, width: 8, height: 8, edge: 8, maskAlphas: [] });
  },
  async exact(colour: string | null, seq: number, width = 8, height = 8, closed = false) {
    bitmap = colour ? await picture(colour, width, height) : null;
    if (closed) bitmap?.close();
    props = { ...props, seq }; render();
  },
  holdFrames() {
    window.requestAnimationFrame = callback => { const id = ++nextFrame; queued.set(id, callback); return id; };
    window.cancelAnimationFrame = id => { if (!queued.delete(id)) realCancel(id); };
  },
  flushFrames() { const callbacks = [...queued.values()]; queued.clear(); callbacks.forEach(callback => callback(performance.now())); },
  unmount() { flushSync(() => root.unmount()); },
  state() { return { requests: requests.map(r => r.id), bitmapWidths: bitmaps.map(b => b.width), available, painted, frames: queued.size }; },
};
declare global { interface Window { previewHarness: typeof harness } }
window.previewHarness = harness;
render();

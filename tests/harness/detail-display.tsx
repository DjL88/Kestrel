import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { V3Engine, V3DetailTile, V3PixelRect } from '../../src/v3/contract';
import { DetailTiles } from '../../src/v3/ui/DetailTiles';

const root = createRoot(document.getElementById('detail')!);
const frameEl = document.getElementById('detail')!;
const requests: { id: string; owner: number; rects: readonly V3PixelRect[]; resolve: (tiles: V3DetailTile[]) => void }[] = [];
const bitmaps: ImageBitmap[] = [];
const covered: boolean[] = [];
const counts: number[] = [];
const cancels: string[] = [];
let owner = 0;
const makeEngine = () => {
  const current = owner;
  return {
    detailTiles: (id: string, rects: readonly V3PixelRect[]) => new Promise<V3DetailTile[]>(resolve => requests.push({ id, owner: current, rects, resolve })),
    cancelDetail: (id: string) => cancels.push(`${current}:${id}`),
  } as unknown as V3Engine;
};
let engine = makeEngine();
let props = { id: 'a', seq: 1, step: 1, retry: 0, dpr: 1.5, pixels: { width: 1024, height: 512 },
  visible: { x: 0, y: 0, width: 1024, height: 512 }, frame: { width: 1024 / 1.5, height: 512 / 1.5 },
  zoom: { scale: 1, pan: { x: 0, y: 0 } }, ratio: 1 / 1.5 };
const render = () => flushSync(() => root.render(<DetailTiles {...props} engine={engine} frameEl={frameEl}
  onCovered={value => covered.push(value)} onCount={value => counts.push(value)} />));
export const harness = {
  update(next: Partial<typeof props>) { props = { ...props, ...next }; render(); },
  replaceEngine() { owner++; engine = makeEngine(); render(); },
  async reply(index: number, colour = '#ff0000', closed = false) {
    const request = requests[index];
    const tiles = await Promise.all(request.rects.map(async rect => {
      const canvas = document.createElement('canvas'); canvas.width = Math.ceil(rect.width / props.step); canvas.height = Math.ceil(rect.height / props.step);
      const g = canvas.getContext('2d')!; g.fillStyle = colour; g.fillRect(0, 0, canvas.width, canvas.height);
      const bitmap = await createImageBitmap(canvas); bitmaps.push(bitmap); if (closed) bitmap.close();
      return { id: request.id, rect, bitmap };
    }));
    request.resolve(tiles);
  },
  unmount() { flushSync(() => root.unmount()); },
  state() { return { requests: requests.map(({id, owner, rects}) => ({id, owner, rects})), widths: bitmaps.map(b => b.width), covered, counts, cancels }; },
};
declare global { interface Window { detailHarness: typeof harness } }
window.detailHarness = harness;
render();

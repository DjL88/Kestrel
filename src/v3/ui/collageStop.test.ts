import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCollage } from '../../core/collage';
import { encodeJpeg } from '../../core/jpegEncode';
import type { V3Engine, V3Photo } from '../contract';
import { saveCollage, saveCollagePdf } from './share/shareSave';

for (const format of ['JPEG', 'PDF'] as const) {
  test(`Collage Stop refuses the ${format} destination once an in-flight encode settles`, async (t) => {
    const stop = new AbortController();
    const ended: string[] = [];
    let canvasesReleased = 0;
    let photoReleased = 0;
    let cancelDetail = 0;
    let started = 0;
    const noop = () => {};
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    t.after(() => {
      if (original) Object.defineProperty(globalThis, 'document', original);
      else Reflect.deleteProperty(globalThis, 'document');
    });
    // Keep the fake browser's download URL cleanup from holding the Node process open.
    t.mock.timers.enable({ apis: ['setTimeout'] });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        body: { appendChild: noop },
        createElement: (tag: string) => tag === 'a'
          ? { style: {}, click() { ended.push('download'); }, remove: noop }
          : {
            set width(value: number) { if (value === 0) canvasesReleased += 1; },
            getContext: () => ({ fillRect: noop, save: noop, restore: noop, translate: noop, rotate: noop, beginPath: noop, rect: noop, clip: noop, drawImage: noop }),
            toBlob(callback: (blob: Blob) => void) {
              started += 1;
              queueMicrotask(() => {
                stop.abort();
                callback(new Blob([Uint8Array.from(encodeJpeg({ width: 1, height: 1, data: new Uint8ClampedArray([160, 170, 180, 255]) }, 90))], { type: 'image/jpeg' }));
              });
            },
          },
      },
    });

    const photo = { id: 'a', edit: { pixels: { width: 3000, height: 2900 } } } as V3Photo;
    const engine = {
      detailTiles: async () => [{ bitmap: { width: 3000, height: 2900, close: () => { photoReleased += 1; } } }],
      cancelDetail: () => { cancelDetail += 1; },
    } as unknown as V3Engine;
    const photos = new Map([['a', photo]]);
    const doc = createCollage(['a']);
    const result = format === 'PDF'
      ? await saveCollagePdf(engine, doc, 'a4', photos, noop, undefined, stop.signal)
      : await saveCollage(engine, doc, 'square', photos, noop, undefined, null, stop.signal);
    assert.equal(started, 1, 'Stop interrupted a render that actually started');
    assert.deepEqual(ended, [], 'no download was handed to the browser');
    assert.equal(result.saved, 0);
    assert.equal(result.stopped, true);
    assert.deepEqual(result.failed, []);
    assert.equal(canvasesReleased, 1);
    assert.equal(photoReleased, 1);
    assert.equal(cancelDetail, 1);
  });
}

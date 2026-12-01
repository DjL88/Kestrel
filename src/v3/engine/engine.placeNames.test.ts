/**
 * Place names from GPS in the engine (owner, 1 Dec 2026): worked out once when a photo is measured, on this device, and
 * kept with its measures; the place table is read only when a photo has GPS. Driven under Node with a stand-in measure
 * worker, an in-memory IndexedDB and the app's real GeoNames table served by a stand-in fetch that counts its calls.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { MeasureJob, MeasureReply } from './protocol';
import type { V3Engine, V3Exif, V3Measures } from '../contract';

/** The EXIF each file name's measure gives: Rhayader (mid Wales), the middle of the Atlantic, no GPS. */
const EXIF: Record<string, V3Exif> = {
  'rhayader.jpg': { model: 'Test camera', gps: { latitude: 52.3013, longitude: -3.5101 } },
  'atlantic.jpg': { model: 'Test camera', gps: { latitude: 40, longitude: -35 } },
  'plain.jpg': { model: 'Test camera' },
};

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  private readonly measure: boolean;
  constructor(url: URL | string) { this.measure = String(url).includes('measureWorker'); }
  terminate() { /* nothing running */ }
  postMessage(message: unknown) {
    if (!this.measure) return;
    const job = message as MeasureJob;
    const measures: V3Measures = {
      peakSharpness: 0.8, focusSharpness: null, exposure: 0.5, clippedHighlights: 0, clippedShadows: 0, noise: 2, separation: 0.5,
      dhash: '0123456789abcdef', meanLab: [50, 0, 0], score: 60, reasons: [],
    };
    const reply: MeasureReply = { type: 'measured', job: job.job, exif: structuredClone(EXIF[job.name] ?? {}), measures, thumb: new Blob(['tile']), width: 64, height: 48 };
    setTimeout(() => this.onmessage?.({ data: reply }), 0);
  }
}

const tables = new Map<string, Map<string, unknown>>();
function fakeRequest<T>(result: () => T) {
  const req: { result?: T; onsuccess?: () => void; onerror?: () => void } = {};
  setTimeout(() => { req.result = result(); req.onsuccess?.(); }, 0);
  return req;
}
const fakeDbNamed = (name: string) => {
  const table = tables.get(name) ?? new Map<string, unknown>();
  tables.set(name, table);
  return {
    objectStoreNames: { contains: () => true },
    createObjectStore() { /* already there */ },
    close() { /* nothing open */ },
    transaction() {
      const tx: { oncomplete?: () => void; onerror?: () => void; onabort?: () => void; objectStore: () => unknown } = {
        objectStore: () => ({
          get: (key: string) => fakeRequest(() => structuredClone(table.get(key))),
          put: (value: unknown, key: string) => { table.set(key, structuredClone(value)); setTimeout(() => tx.oncomplete?.(), 0); },
          count: () => fakeRequest(() => table.size),
        }),
      };
      return tx;
    },
  };
};

const placeFile = readFileSync(new URL('../../../public/places/geonames-cities1000.bin', import.meta.url));
const fetched: string[] = [];
const g = globalThis as unknown as Record<string, unknown>;
g.Worker = FakeWorker;
g.indexedDB = { open: (name: string) => fakeRequest(() => fakeDbNamed(name)) };
g.document = { body: { appendChild() {} }, createElement: () => ({ click() {}, remove() {}, style: {} }), hidden: true };
g.fetch = async (url: string) => {
  fetched.push(String(url));
  if (!String(url).includes('/places/')) return { ok: false, arrayBuffer: async () => new ArrayBuffer(0) };
  return { ok: true, arrayBuffer: async () => placeFile.buffer.slice(placeFile.byteOffset, placeFile.byteOffset + placeFile.byteLength) };
};
const realSetTimeout = setTimeout;
g.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
  const timer = realSetTimeout(fn, ms, ...rest);
  if ((ms ?? 0) >= 2_000) (timer as unknown as { unref?: () => void }).unref?.();
  return timer;
}) as typeof setTimeout;

const settle = async (until: () => boolean, ms = 8000) => {
  const start = Date.now();
  while (!until()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const jpeg = (name: string) => {
  const bytes = new Uint8Array(4096).fill(7);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  bytes[3000] = name.length;
  return new File([bytes], name, { type: 'image/jpeg', lastModified: 1_700_000_000_000 });
};

async function shoot(names: string[]): Promise<V3Engine> {
  const { createV3Engine } = await import('./engine');
  const engine = createV3Engine();
  engine.addFiles(names.map(jpeg));
  await settle(() => engine.snapshot().counts.measured === names.length);
  return engine;
}

const placeTableReads = () => fetched.filter((url) => url.includes('/places/')).length;

test('a shoot with no GPS never reads the place table, and its photos have no place', async () => {
  const engine = await shoot(['plain.jpg']);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(placeTableReads(), 0);
  assert.equal(engine.snapshot().photos[0].place, undefined);
  assert.equal(engine.snapshot().photos[0].exif.gps, undefined);
  engine.dispose();
});

test('a photo with GPS is named near its town, once; far out at sea nothing is named; the place is kept with its measures', async () => {
  const engine = await shoot(['rhayader.jpg', 'atlantic.jpg']);
  await settle(() => engine.snapshot().photos.every((p) => p.place !== undefined));
  const byName = new Map(engine.snapshot().photos.map((p) => [p.name, p]));
  assert.equal(byName.get('rhayader.jpg')!.place!.near, 'Rhayader');
  assert.equal(byName.get('rhayader.jpg')!.place!.country, 'GB');
  assert.deepEqual(byName.get('atlantic.jpg')!.place, {}, 'nothing named in mid-ocean (never a guess)');
  assert.equal(placeTableReads(), 1, 'the table is read once a session');
  await new Promise((resolve) => setTimeout(resolve, 800)); // kept after 500 ms (measureCache.ts)
  const kept = [...(tables.get('inflight-v3-measures')?.values() ?? [])] as { exif: V3Exif; place?: { near?: string } }[];
  const rhayader = kept.find((entry) => entry.exif.gps?.latitude === 52.3013);
  assert.equal(rhayader?.place?.near, 'Rhayader', 'the kept entry carries the place');
  engine.dispose();

  // Reopened: the place comes back with the kept measures, without being worked out again or the photo measured again.
  const again = await shoot(['rhayader.jpg']);
  assert.equal(again.snapshot().photos[0].place?.near, 'Rhayader');
  assert.equal(placeTableReads(), 1);
  again.dispose();
});

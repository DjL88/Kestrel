import test from 'node:test';
import assert from 'node:assert/strict';
import { answerSubjectStep, answerTransfer } from './subjectStepsAnswer.ts';
import { SUBJECT_MODEL } from '../core/subjectModel.ts';
import { detailStep, outlineStep, standInMapStep } from '../core/subjectSteps.ts';

// The page side of the subject steps (subjectSteps.ts) with a stand-in Worker that does what subjectStepsWorker.ts
// does, through structured cloning with the same transfers as postMessage: the answers are the page's own, the pixels
// are handed over rather than copied (and only once the worker has said it is running), an error keeps its message,
// and a worker that never starts or stops hands the work back to the page.

const SIZE = SUBJECT_MODEL.inputSize;
const workers: FakeWorker[] = [];
/** How the next stand-in worker behaves: it starts and answers, or it is made but its script never runs. */
let nextWorker: 'starts' | 'neverStarts' = 'starts';

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  posted = 0;
  stopped = false;
  readonly behaviour = nextWorker;
  constructor() {
    workers.push(this);
    // A real worker's script says 'ready' when it runs; one whose script is blocked or missing fires `error` instead.
    setTimeout(() => {
      if (this.behaviour === 'starts') this.onmessage?.({ data: { type: 'ready' } });
      else this.onerror?.({ preventDefault() {} });
    }, 1);
  }
  postMessage(data: { id: number; request: Parameters<typeof answerSubjectStep>[0] }, transfer: ArrayBuffer[] = []) {
    this.posted += 1;
    const { id, request } = structuredClone(data, { transfer });
    setTimeout(() => {
      if (this.stopped) return;
      let reply: unknown;
      let back: ArrayBuffer[] = [];
      try { const answer = answerSubjectStep(request); reply = { id, answer }; back = answerTransfer(answer) as ArrayBuffer[]; }
      catch (problem) { reply = { id, error: (problem as Error).message }; }
      this.onmessage?.({ data: structuredClone(reply, { transfer: back }) });
    }, 1);
  }
  terminate() { this.stopped = true; }
}
(globalThis as { Worker?: unknown }).Worker = FakeWorker;
type Steps = typeof import('./subjectSteps.ts');
/** A fresh copy of subjectSteps.ts (its worker is started once per page), so each case starts from no worker. */
const freshSteps = (name: string): Promise<Steps> => import(`./subjectSteps.ts?${name}`) as Promise<Steps>;
const { subjectStep } = await freshSteps('main');

function photo(size: number) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const i = (y * size + x) * 4;
    const on = Math.hypot(x - size * 0.5, y - size * 0.55) < size * 0.25 + 3 * Math.sin(x * 0.4);
    rgba[i] = on ? 230 : 40 + x % 7; rgba[i + 1] = on ? 200 : 60; rgba[i + 2] = on ? 150 : 80 + y % 5; rgba[i + 3] = 255;
  }
  return rgba;
}

test('in the worker, each step answers exactly what the page would, and the pixels are handed over, not copied', async () => {
  const rgba = photo(SIZE);
  const expectedMap = standInMapStep(rgba, SIZE);
  const sent = rgba.slice();
  const map = await subjectStep({ type: 'standInMap', rgba: sent, size: SIZE });
  assert.equal(sent.byteLength, 0, 'the pixels went to the worker');
  assert.deepEqual(map, expectedMap);
  assert.deepEqual(await subjectStep({ type: 'outline', map: map.slice(), size: SIZE, w: 128, h: 192, maxCoverage: 0.98 }), outlineStep(map, SIZE, 128, 192, 0.98));
  assert.deepEqual(await subjectStep({ type: 'detail', map: map.slice(), size: SIZE, rgba: rgba.slice(), w: SIZE, h: SIZE }), detailStep(map, SIZE, rgba, SIZE, SIZE));
  assert.equal(workers.length, 1, 'one worker for every step');
  assert.equal(workers[0].posted, 3);
});

test('a step that fails in the worker fails with the page\'s own message', async () => {
  const request = { type: 'nonsense' } as unknown as Parameters<typeof subjectStep>[0];
  assert.throws(() => answerSubjectStep(request), /Unknown subject step/);
  await assert.rejects(subjectStep(request), /Unknown subject step/);
});

test('when the worker stops, the step in flight fails like a failed search, and later steps run on the page', async () => {
  const worker = workers[0];
  const inFlight = subjectStep({ type: 'outline', map: standInMapStep(photo(SIZE), SIZE), size: SIZE, w: 64, h: 64 });
  worker.stopped = true;
  worker.onerror?.({ preventDefault() {} });
  await assert.rejects(inFlight, /could not be worked out/);
  const map = standInMapStep(photo(SIZE), SIZE);
  const posted = worker.posted;
  assert.deepEqual(await subjectStep({ type: 'outline', map, size: SIZE, w: 64, h: 64 }), outlineStep(map, SIZE, 64, 64));
  assert.equal(worker.posted, posted, 'nothing more was sent to the stopped worker');
  assert.equal(workers.length, 1, 'no new worker is started after one stopped');
});

test('a worker that is made but never runs gets nothing handed over: its steps are worked out on the page', async () => {
  nextWorker = 'neverStarts';
  const before = workers.length;
  const steps = await freshSteps('never-starts');
  const rgba = photo(SIZE);
  const sent = rgba.slice();
  const expectedMap = standInMapStep(rgba, SIZE);
  const map = await steps.subjectStep({ type: 'standInMap', rgba: sent, size: SIZE });
  assert.equal(workers.length, before + 1, 'a worker was made');
  assert.equal(workers[before].posted, 0, 'nothing was sent to a worker that never said it was running');
  assert.equal(sent.byteLength, rgba.byteLength, 'the pixels stayed on the page');
  assert.deepEqual(map, expectedMap, 'the page gave the same answer');
  assert.deepEqual(await steps.subjectStep({ type: 'outline', map: map.slice(), size: SIZE, w: 64, h: 64 }), outlineStep(map, SIZE, 64, 64));
  assert.equal(workers.length, before + 1, 'no second worker is tried');
  nextWorker = 'starts';
});

test('an answer the page cannot read stops the worker; an eye search in flight says so in its own words', async () => {
  const before = workers.length;
  const steps = await freshSteps('message-error');
  const rgba = photo(SIZE);
  // Started and answering: the first step proves it.
  assert.deepEqual(await steps.subjectStep({ type: 'standInMap', rgba: rgba.slice(), size: SIZE }), standInMapStep(rgba, SIZE));
  const worker = workers[before];
  const grid = outlineStep(standInMapStep(rgba, SIZE), SIZE, 32, 32).grid;
  const inFlight = steps.subjectStep({ type: 'eye', rgba: rgba.slice(), width: SIZE, height: SIZE, grid, region: { x: 0, y: 0, width: 1, height: 1 } });
  worker.stopped = true;
  worker.onmessageerror?.({});
  await assert.rejects(inFlight, (problem: Error) => /eye/.test(problem.message) && !/outline/.test(problem.message));
  const posted = worker.posted;
  const map = standInMapStep(rgba, SIZE);
  assert.deepEqual(await steps.subjectStep({ type: 'outline', map, size: SIZE, w: 64, h: 64 }), outlineStep(map, SIZE, 64, 64));
  assert.equal(worker.posted, posted, 'later steps run on the page');
});

test('a step for a cancelled photo is never sent and rejects as a cancellation', async () => {
  const before = workers.length;
  const steps = await freshSteps('cancelled');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(steps.subjectStep({ type: 'standInMap', rgba: photo(SIZE), size: SIZE }, controller.signal), { name: 'AbortError' });
  // Cancelled while it waits for the worker to start: still never sent.
  const waiting = new AbortController();
  const queued = steps.subjectStep({ type: 'standInMap', rgba: photo(SIZE), size: SIZE }, waiting.signal);
  waiting.abort();
  await assert.rejects(queued, { name: 'AbortError' });
  assert.equal(workers[before]?.posted ?? 0, 0);
});

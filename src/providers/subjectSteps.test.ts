import test from 'node:test';
import assert from 'node:assert/strict';
import { answerSubjectStep, answerTransfer } from './subjectStepsAnswer.ts';
import { SUBJECT_MODEL } from '../core/subjectModel.ts';
import { detailStep, outlineStep, standInMapStep } from '../core/subjectSteps.ts';

// The page side of the subject steps (subjectSteps.ts) with a stand-in Worker that does what subjectStepsWorker.ts
// does, through structured cloning with the same transfers as postMessage: the answers are the page's own, the pixels
// are handed over rather than copied, an error keeps its message, and a stopped worker hands the work back to the page.

const SIZE = SUBJECT_MODEL.inputSize;
const workers: FakeWorker[] = [];

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  posted = 0;
  stopped = false;
  constructor() { workers.push(this); }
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
const { subjectStep } = await import('./subjectSteps.ts');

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

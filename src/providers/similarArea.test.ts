import assert from 'node:assert/strict';
import test from 'node:test';
import { createSimilarArea } from './similarArea';
import type { SimilarReply, SimilarRequest } from './similarAreaWorker';

/** A 60 × 40 picture: a pale disc on a dark ground. */
function picture() {
  const w = 60, h = 40;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = (x - 20) ** 2 + (y - 20) ** 2 <= 100;
    const i = (y * w + x) * 4;
    rgba[i] = inside ? 230 : 40; rgba[i + 1] = inside ? 225 : 50; rgba[i + 2] = inside ? 215 : 60; rgba[i + 3] = 255;
  }
  return { w, h, rgba };
}

test('without workers the same selection runs here, after a yield, and asks for a prepared photo', async () => {
  const area = createSimilarArea(() => null);
  const { w, h, rgba } = picture();
  await assert.rejects(area.select('a', [{ x: 0.33, y: 0.5, add: true }]), /not ready/);
  await area.prepare('a', w, h, rgba);
  const result = await area.select('a', [{ x: 20 / 60, y: 0.5, add: true }]);
  assert.equal(result.refused, null);
  assert.equal(result.mask.w, w);
  assert.ok(result.mask.coverage > 0.1 && result.mask.coverage < 0.2, `coverage ${result.mask.coverage}`);
  assert.equal(result.mask.score, 0);
  await assert.rejects(area.select('b', [{ x: 0.33, y: 0.5, add: true }]), /not ready/, 'another photo is never answered from this one');
  area.forget();
  await assert.rejects(area.select('a', [{ x: 0.33, y: 0.5, add: true }]), /not ready/);
});

test('a worker that stops is let go, and the work carries on here with nothing lost', async () => {
  let terminated = false;
  const broken = {
    onmessage: null as ((event: MessageEvent<SimilarReply>) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
    postMessage() { setTimeout(() => this.onerror?.({ preventDefault() {} } as ErrorEvent), 0); },
    terminate() { terminated = true; },
  };
  const area = createSimilarArea(() => broken as unknown as Worker);
  const { w, h, rgba } = picture();
  await area.prepare('a', w, h, rgba);
  assert.ok(terminated);
  const result = await area.select('a', [{ x: 20 / 60, y: 0.5, add: true }]);
  assert.ok(result.mask.coverage > 0.1);
});

test('the worker\'s answer is read back into the stored shape, and its error words are passed on', async () => {
  const sent: SimilarRequest[] = [];
  let fail = false;
  const fake = {
    onmessage: null as ((event: MessageEvent<SimilarReply>) => void) | null,
    onerror: null,
    postMessage(request: SimilarRequest) {
      sent.push(request);
      const reply: SimilarReply = request.type === 'prepare' ? { id: request.id, ok: true, prepared: true }
        : fail ? { id: request.id, ok: false, error: 'Select similar area stopped.' }
          : { id: request.id, ok: true, w: 2, h: 1, data: new Uint8Array([1, 0]).buffer, soft: new Uint8Array([255, 40]).buffer, coverage: 0.5, share: 0.5, refused: null };
      setTimeout(() => this.onmessage?.({ data: reply } as MessageEvent<SimilarReply>), 0);
    },
    terminate() {},
  };
  const area = createSimilarArea(() => fake as unknown as Worker);
  await area.prepare('k', 2, 1, new Uint8ClampedArray(8));
  const result = await area.select('k', [{ x: 0, y: 0, add: true, scope: 'background' }]);
  assert.deepEqual([...result.mask.data], [1, 0]);
  assert.deepEqual([...result.mask.soft!], [255, 40]);
  assert.equal(result.mask.coverage, 0.5);
  assert.deepEqual(sent.map((request) => request.type), ['prepare', 'select']);
  assert.equal((sent[1] as Extract<SimilarRequest, { type: 'select' }>).taps[0].scope, 'background');
  fail = true;
  await assert.rejects(area.select('k', [{ x: 0, y: 0, add: true }]), /stopped/);
});

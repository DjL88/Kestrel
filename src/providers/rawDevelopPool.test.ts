import assert from 'node:assert/strict';
import test from 'node:test';
import { RawDevelopPool, type DecoderWorker } from './rawDevelopPool';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A stand-in decoder: records what it was sent; the test answers by hand. */
class FakeWorker implements DecoderWorker {
  static made: FakeWorker[] = [];
  sent: { id: number; name: string }[] = [];
  terminated = false;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor() { FakeWorker.made.push(this); }
  postMessage(message: unknown) { const m = message as { id: number; name: string }; this.sent.push({ id: m.id, name: m.name }); }
  terminate() { this.terminated = true; }
  answer(type = 'developed16', message?: string) {
    const last = this.sent[this.sent.length - 1];
    this.onmessage?.({ data: { id: last.id, type, message, name: last.name } } as MessageEvent);
  }
  die() { this.onerror?.({ preventDefault() {} } as Event); }
}

const errors = { died: () => new Error('died'), timedOut: () => new Error('timed out') };
const fresh = (size: number) => { FakeWorker.made = []; return new RawDevelopPool(() => new FakeWorker(), errors, size); };
const names = (reply: Promise<unknown>) => reply.then((r) => (r as { name: string }).name);

test('size 1 is the old one-at-a-time queue, in arrival order', async () => {
  const pool = fresh(1);
  const a = names(pool.ask({ name: 'a' }, []));
  const b = names(pool.ask({ name: 'b' }, []));
  await tick();
  assert.equal(FakeWorker.made.length, 1);
  assert.deepEqual(FakeWorker.made[0].sent.map((m) => m.name), ['a']);
  assert.equal(pool.waiting(), 1);
  FakeWorker.made[0].answer();
  assert.equal(await a, 'a');
  await tick();
  assert.deepEqual(FakeWorker.made[0].sent.map((m) => m.name), ['a', 'b']);
  FakeWorker.made[0].answer();
  assert.equal(await b, 'b');
});

test('size 3 develops three files side by side on three workers; the fourth waits for the first free one', async () => {
  const pool = fresh(3);
  const replies = ['a', 'b', 'c', 'd'].map((name) => names(pool.ask({ name }, [])));
  await tick();
  assert.equal(FakeWorker.made.length, 3);
  assert.equal(pool.running(), 3);
  assert.equal(pool.waiting(), 1);
  FakeWorker.made[1].answer();
  assert.equal(await replies[1], 'b');
  await tick();
  assert.deepEqual(FakeWorker.made[1].sent.map((m) => m.name), ['b', 'd'], 'the free worker takes the next file');
  assert.equal(FakeWorker.made.length, 3, 'no fourth worker');
  for (const w of [FakeWorker.made[0], FakeWorker.made[2], FakeWorker.made[1]]) w.answer();
  assert.deepEqual(await Promise.all(replies), ['a', 'b', 'c', 'd']);
});

test('shrinking never stops a running develop; idle workers above the size are let go', async () => {
  const pool = fresh(2);
  const a = names(pool.ask({ name: 'a' }, []));
  const b = names(pool.ask({ name: 'b' }, []));
  await tick();
  pool.resize(1);
  assert.equal(FakeWorker.made.filter((w) => w.terminated).length, 0, 'both still developing');
  const c = names(pool.ask({ name: 'c' }, []));
  FakeWorker.made[0].answer();
  assert.equal(await a, 'a');
  await tick();
  // Two workers are still alive while b runs, so c waits: the size is 1.
  assert.equal(pool.running(), 1);
  assert.equal(pool.waiting(), 1);
  FakeWorker.made[1].answer();
  assert.equal(await b, 'b');
  await tick();
  assert.equal(pool.running(), 1);
  const alive = FakeWorker.made.filter((w) => !w.terminated);
  assert.equal(alive.length, 1);
  alive[0].answer();
  assert.equal(await c, 'c');
});

test('growing starts the waiting files at once', async () => {
  const pool = fresh(1);
  const replies = ['a', 'b', 'c'].map((name) => names(pool.ask({ name }, [])));
  await tick();
  assert.equal(pool.running(), 1);
  pool.resize(3);
  await tick();
  assert.equal(pool.running(), 3);
  for (const w of FakeWorker.made) w.answer();
  assert.deepEqual(await Promise.all(replies), ['a', 'b', 'c']);
});

test('a worker that dies fails only its own file; the others carry on and the next file gets a fresh worker', async () => {
  const pool = fresh(2);
  const a = pool.ask({ name: 'a' }, []);
  const b = names(pool.ask({ name: 'b' }, []));
  await tick();
  FakeWorker.made[0].die();
  await assert.rejects(a, /died/);
  assert.ok(FakeWorker.made[0].terminated);
  FakeWorker.made[1].answer();
  assert.equal(await b, 'b');
  const c = names(pool.ask({ name: 'c' }, []));
  await tick();
  const worker = FakeWorker.made.find((w) => w.sent.some((m) => m.name === 'c'))!;
  assert.notEqual(worker, FakeWorker.made[0]);
  worker.answer();
  assert.equal(await c, 'c');
});

test('a time limit stops only its own worker, counted from when the file starts', async () => {
  const pool = fresh(1);
  const a = names(pool.ask({ name: 'a' }, []));
  const b = pool.ask({ name: 'b' }, [], { timeoutMs: 20 });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(FakeWorker.made[0].terminated, false, 'waiting for a free worker does not count');
  FakeWorker.made[0].answer();
  assert.equal(await a, 'a');
  await assert.rejects(b, /timed out/);
  assert.ok(FakeWorker.made[0].terminated);
});

test('an error reply rejects with its message and frees the worker', async () => {
  const pool = fresh(1);
  const a = pool.ask({ name: 'a' }, []);
  const b = names(pool.ask({ name: 'b' }, []));
  await tick();
  FakeWorker.made[0].answer('error', 'bad file');
  await assert.rejects(a, /bad file/);
  await tick();
  FakeWorker.made[0].answer();
  assert.equal(await b, 'b');
});

test('background work has one worker of its own: it never holds up the others, and runs one at a time', async () => {
  const pool = fresh(1);
  const bg = names(pool.ask({ name: 'bg' }, [], { background: true }));
  const bg2 = names(pool.ask({ name: 'bg2' }, [], { background: true }));
  await tick();
  const a = names(pool.ask({ name: 'a' }, []));
  await tick();
  assert.equal(pool.running(), 2, 'the photo on screen starts at once beside the background develop');
  const bgWorker = FakeWorker.made.find((w) => w.sent.some((m) => m.name === 'bg'))!;
  const aWorker = FakeWorker.made.find((w) => w.sent.some((m) => m.name === 'a'))!;
  assert.notEqual(bgWorker, aWorker);
  assert.equal(pool.waiting(), 1, 'the second background develop waits for the first');
  aWorker.answer();
  assert.equal(await a, 'a');
  await tick();
  assert.equal(aWorker.sent.length, 1, 'background work never moves onto the pool\'s workers');
  bgWorker.answer();
  assert.equal(await bg, 'bg');
  await tick();
  assert.deepEqual(bgWorker.sent.map((m) => m.name), ['bg', 'bg2']);
  bgWorker.answer();
  assert.equal(await bg2, 'bg2');
});

test('the photo on screen is served ahead of waiting exports, and an export is not starved', async () => {
  const pool = fresh(1);
  void pool.ask({ name: 'running' }, []);
  for (const name of ['e1', 'e2']) void pool.ask({ name }, [], { priority: 'export' });
  for (const name of ['v1', 'v2', 'v3', 'v4']) void pool.ask({ name }, [], { priority: 'view' });
  await tick();
  const order: string[] = [];
  const w = FakeWorker.made[0];
  for (let i = 0; i < 6; i += 1) {
    w.answer(); await tick();
    order.push(w.sent[w.sent.length - 1].name);
  }
  // Three views jump the queue, then the oldest export is served, then the view ahead of the last export.
  assert.deepEqual(order, ['v1', 'v2', 'v3', 'e1', 'v4', 'e2']);
});

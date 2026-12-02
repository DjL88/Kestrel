import assert from 'node:assert/strict';
import test from 'node:test';
import { createPhotoPipeline, memoryCache, speciesAnswerFrom, type PipelinePhoto, type PipelineRunners } from './pipeline';
import { createPipelineRunners, PACK_PROVIDERS } from './pipelineRunners';
import type { PoolPlan } from './pipelineScheduler';

const plan: PoolPlan = { workers: 4, developSlots: 1, memoryBudgetMB: 6000 };
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const picture = { width: 512, height: 341, source: {} as CanvasImageSource };

const photo = (id: string, patch: Partial<PipelinePhoto> = {}): PipelinePhoto => ({
  id, key: `${id}.nef:1:1`, isRaw: true, focusBox: { x: 0.4, y: 0.4, w: 0.05, h: 0.05 }, role: 'rest',
  picture: async () => picture, ...patch,
});

const stubRunners = (log: string[] = []): PipelineRunners => ({
  models: {
    boxes: { id: 'rfdetr-nano-fp16', memoryMB: 250 }, labels: { id: 'siglip2-base-p16-224-int8', memoryMB: 450 },
    species: { id: 'bioclip2-image-fp16', memoryMB: 1400 }, mask: { id: 'sam21-hiera-tiny', memoryMB: 400 },
  },
  boxes: async () => { log.push('boxes'); return [{ label: 'bird', score: 0.8, box: { x: 0.35, y: 0.35, w: 0.2, h: 0.2 } }, { label: 'bird', score: 0.95, box: { x: 0.8, y: 0.1, w: 0.1, h: 0.1 } }]; },
  labels: async () => { log.push('labels'); return [{ label: 'a bird on a branch', score: 0.7 }]; },
  species: async () => { log.push('species'); return { common: 'Dipper', scientific: 'Cinclus cinclus', share: 0.9 }; },
  mask: async () => { log.push('mask'); return { width: 2, height: 2, data: [0, 255, 255, 0] }; },
  develop: async () => { log.push('develop'); return { half: true }; },
  edit: async () => { log.push('edit'); return true; },
});

test('with every model off, every photo gets the classical answers and is ready to edit', async () => {
  // The real runners with a gate that refuses everything and no half-size develop: what V3 does with all models off.
  const runners = createPipelineRunners({ fileOf: () => null, gate: (id) => ({ ok: false, id, why: 'switched-off' }), halfDevelop: null });
  assert.deepEqual(runners.models, {});
  assert.equal(runners.boxes ?? runners.labels ?? runners.species ?? runners.mask ?? runners.develop ?? null, null);
  let pictureReads = 0;
  const p = createPhotoPipeline({ plan, runners });
  p.add(photo('a', { role: 'pick', picture: async () => { pictureReads += 1; return picture; } }));
  await settle();
  const ready = p.readiness('a');
  assert.deepEqual(ready, { subject: 'classical', labels: 'classical', species: 'classical', mask: 'classical', develop: 'skipped', edit: 'skipped', readyToEdit: true });
  const results = p.results('a')!;
  assert.equal(results.subject?.source, 'focus-point', 'the AF box is the subject hint');
  assert.equal(results.species, 'unknown');
  assert.equal(results.mask?.source, 'classical');
  assert.equal(pictureReads, 0, 'no picture is decoded when no model can run');
});

test('the full chain for a pick: boxes fused with the AF point, labels, species, mask, develop, then the edit', async () => {
  const log: string[] = [];
  const p = createPhotoPipeline({ plan, runners: stubRunners(log) });
  p.add(photo('a', { role: 'pick' }));
  await settle();
  assert.deepEqual(p.readiness('a'), { subject: 'done', labels: 'done', species: 'done', mask: 'done', develop: 'done', edit: 'done', readyToEdit: true });
  const r = p.results('a')!;
  assert.equal(r.subject?.source, 'detector-at-focus');
  assert.deepEqual(r.subject?.box, { x: 0.35, y: 0.35, w: 0.2, h: 0.2 }, 'the AF point beats the stronger detection elsewhere');
  assert.equal(r.mask?.source, 'model');
  assert.ok(log.indexOf('edit') > log.indexOf('mask') && log.indexOf('edit') > log.indexOf('develop'), 'the edit waits for its inputs');
  assert.deepEqual(p.takeDevelop('a'), { half: true });
  assert.equal(p.takeDevelop('a'), null, 'handed over once');
});

test('desktop (native develop): with no develop runner a RAW pick\'s develop is skipped, and its edit still runs at once', async () => {
  const log: string[] = [];
  const runners = { ...stubRunners(log), develop: undefined };
  const p = createPhotoPipeline({ plan, runners });
  p.add(photo('a', { role: 'pick' }));
  await settle();
  assert.deepEqual(p.readiness('a'), { subject: 'done', labels: 'done', species: 'done', mask: 'done', develop: 'skipped', edit: 'done', readyToEdit: true });
  assert.ok(!log.includes('develop'), 'no WebAssembly half develop is run');
  assert.equal(p.takeDevelop('a'), null, 'nothing to hand over: the edit develops natively');
});

test('ordinary frames get boxes and labels only; species and mask wait until the photo is best or picked', async () => {
  const log: string[] = [];
  const p = createPhotoPipeline({ plan, runners: stubRunners(log) });
  p.add(photo('a'));
  await settle();
  assert.equal(p.readiness('a').species, 'skipped');
  assert.equal(p.readiness('a').mask, 'skipped');
  assert.ok(!log.includes('species') && !log.includes('develop'));
  p.setRole('a', 'best');
  await settle();
  assert.equal(p.readiness('a').species, 'done');
  assert.equal(p.readiness('a').mask, 'done');
  assert.equal(p.readiness('a').develop, 'skipped', 'only picks are developed ahead');
});

test('a model that fails falls back to the classical answer for that step only', async () => {
  const runners = stubRunners();
  runners.species = async () => { throw new Error('session lost'); };
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    const p = createPhotoPipeline({ plan, runners });
    p.add(photo('a', { role: 'pick' }));
    await settle();
    assert.equal(p.readiness('a').species, 'classical');
    assert.equal(p.results('a')!.species, 'unknown');
    assert.equal(p.readiness('a').mask, 'done');
  } finally { console.warn = warn; }
});

test('answers are cached per file and model: a reopened shoot runs nothing again', async () => {
  const cache = memoryCache();
  const first: string[] = [];
  const a = createPhotoPipeline({ plan, runners: stubRunners(first), cache });
  a.add(photo('a', { role: 'best' }));
  await settle();
  assert.ok(cache.size() >= 4);
  const second: string[] = [];
  const b = createPhotoPipeline({ plan, runners: stubRunners(second), cache });
  b.add(photo('a2', { key: 'a.nef:1:1', role: 'best' }));
  await settle();
  assert.deepEqual(second, [], 'every model answer came from the cache');
  assert.equal(b.readiness('a2').species, 'done');
});

test('a cached answer is not shown once the model is switched off (the person\'s "Use" or an owner kill switch)', async () => {
  const cache = memoryCache();
  const a = createPhotoPipeline({ plan, runners: stubRunners(), cache });
  a.add(photo('a', { role: 'best' }));
  await settle();
  assert.equal(a.readiness('a').species, 'done');
  const off = stubRunners();
  off.usable = { species: async () => false, labels: async () => false };
  const b = createPhotoPipeline({ plan, runners: off, cache });
  b.add(photo('a2', { key: 'a.nef:1:1', role: 'best' }));
  await settle();
  assert.equal(b.readiness('a2').species, 'classical');
  assert.equal(b.results('a2')!.species, 'unknown', 'the cached species name is not used');
  assert.equal(b.results('a2')!.labels?.length ?? 0, 0, 'nor the cached labels');
  assert.equal(b.readiness('a2').subject, 'done', 'a model still on keeps its cached answer');
});

test('species runs only when the labels (or the detector) say a living subject', async () => {
  const { livingSubject } = await import('./pipeline');
  const log: string[] = [];
  const runners = stubRunners(log);
  runners.labels = async () => [{ label: 'aircraft', score: 0.6 }];
  runners.boxes = async () => [{ label: 'bird', score: 0.8, box: { x: 0.35, y: 0.35, w: 0.2, h: 0.2 } }];
  const p = createPhotoPipeline({ plan, runners });
  p.add(photo('a', { role: 'pick' }));
  await settle();
  assert.equal(p.readiness('a').species, 'skipped', 'the labels say aircraft: no species model');
  assert.equal(p.results('a')!.species, null);
  assert.ok(!log.includes('species'));
  assert.equal(livingSubject({ labels: [{ label: 'raptor', score: 0.3 }], subject: null }), true);
  assert.equal(livingSubject({ labels: [], subject: { box: null, label: 'bird', score: 0.8, source: 'detector', agreesWithFocus: null, others: [] } }), true);
  assert.equal(livingSubject({ labels: [], subject: { box: { x: 0, y: 0, w: 0.1, h: 0.1 }, label: null, score: 0, source: 'focus-point', agreesWithFocus: true, others: [] } }), false,
    'an AF point alone says nothing about what is there');
});

test('removing a photo cancels its work; its late answers are ignored', async () => {
  let release!: () => void;
  const runners = stubRunners();
  runners.boxes = () => new Promise((resolve) => { release = () => resolve([]); });
  const p = createPhotoPipeline({ plan, runners });
  p.add(photo('a'));
  await settle();
  assert.equal(p.readiness('a').subject, 'running');
  p.remove('a');
  release();
  await settle();
  assert.equal(p.results('a'), null);
  assert.equal(p.readiness('a').readyToEdit, false);
});

test('the photo on screen is served first', async () => {
  const order: string[] = [];
  const runners: PipelineRunners = { models: { boxes: { id: 'rfdetr-nano-fp16', memoryMB: 250 } }, boxes: async (pic) => { order.push(String((pic as unknown as { id: string }).id)); return []; } };
  const p = createPhotoPipeline({ plan: { workers: 1, developSlots: 1, memoryBudgetMB: 4000 }, runners });
  p.pause(true);
  for (const id of ['a', 'b', 'c']) p.add(photo(id, { picture: async () => ({ ...picture, id } as never) }));
  p.focus('c');
  await settle();
  p.pause(false);
  await settle();
  assert.equal(order[0], 'c');
});

test('species is named only when the model clearly prefers it; otherwise unknown', () => {
  const label = (common: string) => ({ common, scientific: `${common} sp.` }) as never;
  assert.deepEqual(speciesAnswerFrom([{ label: label('Dipper'), probability: 0.9 }, { label: label('Wren'), probability: 0.05 }]),
    { common: 'Dipper', scientific: 'Dipper sp.', share: 0.9 });
  assert.equal(speciesAnswerFrom([{ label: label('Dipper'), probability: 0.5 }]), 'unknown', 'below the bar');
  assert.equal(speciesAnswerFrom([{ label: label('Dipper'), probability: 0.62 }, { label: label('Wren'), probability: 0.35 }]), 'unknown', 'no clear lead');
  assert.equal(speciesAnswerFrom([]), 'unknown');
});

test('the pack door runners: labels and outline come from SigLIP 2 and SAM 2.1 when usable; an AF-only box is given as the AF area', async () => {
  const saved = { ...PACK_PROVIDERS };
  const asked: { box: unknown; options: unknown }[] = [];
  let usable = true;
  PACK_PROVIDERS.labels = async () => ({ labelsUsable: async () => usable, labelPicture: async () => [{ label: 'raptor', score: 0.21 }] });
  PACK_PROVIDERS.mask = async () => ({
    outlineUsable: async () => usable,
    outlineFromBox: async (_picture, box, options) => { asked.push({ box, options: { afBox: options?.afBox, score: options?.score } }); return { width: 2, height: 2, data: [0, 255, 255, 0], confidence: 'medium' as const }; },
  });
  try {
    // Only the door's models allowed: no detector, so the fused subject is the AF point alone.
    const gate = (id: string) => (['siglip2-base-p16-224-int8', 'sam21-hiera-tiny'].includes(id) ? { ok: true as const, id, verdict: 'amber' as const } : { ok: false as const, id, why: 'switched-off' as const });
    const runners = createPipelineRunners({ fileOf: () => null, gate, halfDevelop: null });
    assert.deepEqual(Object.keys(runners.models).sort(), ['labels', 'mask']);
    const p = createPhotoPipeline({ plan, runners });
    p.add(photo('a', { role: 'pick' }));
    await settle();
    const r = p.results('a')!;
    assert.deepEqual(r.labels, [{ label: 'raptor', score: 0.21 }]);
    assert.equal(r.subject?.source, 'focus-point');
    assert.equal(r.mask?.source, 'model');
    assert.equal(r.mask?.alpha?.confidence, 'medium');
    assert.deepEqual(asked, [{ box: { x: 0.4, y: 0.4, w: 0.05, h: 0.05 }, options: { afBox: { x: 0.4, y: 0.4, w: 0.05, h: 0.05 }, score: 0 } }],
      'the AF area is a point to prompt at, not the subject\'s extent');

    // Not downloaded (or no consent yet): the classical answers, and no picture is read for them.
    usable = false;
    let reads = 0;
    const q = createPhotoPipeline({ plan, runners: createPipelineRunners({ fileOf: () => null, gate, halfDevelop: null }) });
    q.add(photo('b', { role: 'pick', picture: async () => { reads += 1; return picture; } }));
    await settle();
    assert.equal(q.readiness('b').labels, 'classical');
    assert.equal(q.readiness('b').mask, 'classical');
    assert.equal(reads, 0);
  } finally {
    Object.assign(PACK_PROVIDERS, saved);
  }
});

test('the labels follow the subject finder: a detector box is offered for a crop read, an AF point alone is not', async () => {
  const saved = { ...PACK_PROVIDERS };
  const offered: unknown[] = [];
  PACK_PROVIDERS.labels = async () => ({ labelsUsable: async () => true, labelPicture: async (_picture, _signal, options) => { offered.push(options?.subjectBox ?? null); return []; } });
  PACK_PROVIDERS.mask = null;
  try {
    const labelsOnly = (id: string) => (id === 'siglip2-base-p16-224-int8' ? { ok: true as const, id, verdict: 'amber' as const } : { ok: false as const, id, why: 'switched-off' as const });
    const p = createPhotoPipeline({ plan, runners: createPipelineRunners({ fileOf: () => null, gate: labelsOnly, halfDevelop: null }) });
    p.add(photo('af'));
    await settle();
    assert.deepEqual(offered, [null], 'an AF point is not the subject\'s extent');

    // With a detector, the labels wait for its box and are given it.
    const log: string[] = [];
    const runners = stubRunners(log);
    const seen: unknown[] = [];
    runners.labels = async (_picture, _signal, hints) => { log.push('labels'); seen.push(hints?.subject?.box ?? null); return []; };
    const q = createPhotoPipeline({ plan, runners });
    q.add(photo('det'));
    await settle();
    assert.ok(log.indexOf('boxes') < log.indexOf('labels'));
    assert.deepEqual(seen, [{ x: 0.35, y: 0.35, w: 0.2, h: 0.2 }]);
  } finally {
    Object.assign(PACK_PROVIDERS, saved);
  }
});

test('a small subject\'s species crop comes from the larger picture when there is one; a large subject stays on the preview', async () => {
  const { speciesSource, SMALL_SPECIES_PX } = await import('./pipelineRunners');
  const larger = async () => null;
  const preview = { width: 512, height: 384, larger };
  // A heron far off: 12 x 27 preview pixels.
  assert.equal(speciesSource(preview, { x: 0.41, y: 0.54, w: 12 / 512, h: 27 / 384 }), true);
  // A robin filling a third of the frame.
  assert.equal(speciesSource(preview, { x: 0.2, y: 0.3, w: 0.25, h: 0.6 }), false);
  // No larger picture offered: the preview it is.
  assert.equal(speciesSource({ width: 512, height: 384 }, { x: 0.41, y: 0.54, w: 0.02, h: 0.07 }), false);
  assert.equal(SMALL_SPECIES_PX, 64);
});

test('an aircraft with no finder box (a helicopter) is outlined from a rough box; a bird with none is not, and no class is invented', async () => {
  const { foundFrom } = await import('./found');
  const run = async (label: string) => {
    const asked: unknown[] = [];
    const runners = stubRunners();
    runners.boxes = async () => [];
    runners.labels = async () => [{ label, score: 0.2 }];
    runners.mask = async (_picture, box) => { asked.push(box); return { width: 4, height: 4, data: [0, 0, 0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 0, 0, 0], confidence: 'high' as const }; };
    const p = createPhotoPipeline({ plan, runners });
    p.add(photo('a', { role: 'pick', focusBox: null }));
    await settle();
    return { asked, results: p.results('a')!, readiness: p.readiness('a') };
  };
  const heli = await run('helicopter');
  assert.deepEqual(heli.asked, [null], 'the masking engine is asked with no box: it prompts from the classical subject');
  assert.equal(heli.results.subject?.box ?? null, null, 'no finder box is made up');
  assert.equal(heli.results.mask?.prompt, 'rough');
  assert.deepEqual(heli.results.mask?.box, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
  const found = foundFrom(heli.results)!;
  assert.equal(found.subject?.source, 'outline');
  assert.equal(found.subject?.prompt, 'rough-box');
  assert.equal(found.subject?.confidence, 'medium', 'a rough-box outline is never high');
  assert.equal(found.kind, 'helicopter');
  assert.equal(found.species, null);

  const bird = await run('bird');
  assert.deepEqual(bird.asked, [], 'only aircraft get a rough-box outline');
  assert.equal(bird.readiness.mask, 'classical');
});

test('pre-warm: a likely pick is half-developed and analysed but never edited; picking it hands the develop to Edit', async () => {
  const log: string[] = [];
  const p = createPhotoPipeline({ plan, runners: stubRunners(log) });
  p.add(photo('a', { role: 'likely' }));
  await settle();
  const r = p.readiness('a');
  assert.equal(r.develop, 'done');
  assert.equal(r.mask, 'done');
  assert.equal(r.edit, 'skipped', 'not edited before the person chooses');
  assert.ok(!log.includes('edit'));
  p.setRole('a', 'pick');
  await settle();
  assert.equal(p.readiness('a').edit, 'done', 'once picked, its edit runs on the develop already made');
  assert.equal(log.filter((s) => s === 'develop').length, 1, 'developed once, not again');
});

test('pre-warm: a likely pick that stops being likely lets its develop go', async () => {
  const p = createPhotoPipeline({ plan, runners: stubRunners() });
  p.add(photo('a', { role: 'likely' }));
  await settle();
  assert.equal(p.readiness('a').develop, 'done');
  p.setRole('a', 'rest');
  await settle();
  assert.equal(p.takeDevelop('a'), null, 'nothing held for a photo no longer wanted');
  assert.equal(p.readiness('a').develop, 'skipped');
});

test('a pick set aside while its develop runs: the develop is stopped and nothing is held or edited', async () => {
  const log: string[] = [];
  let aborted = false;
  let release: (() => void) | null = null;
  const runners = {
    ...stubRunners(log),
    develop: (_id: string, signal: AbortSignal) => new Promise<{ half: boolean }>((resolve, reject) => {
      log.push('develop');
      release = () => resolve({ half: true });
      signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); });
    }),
  } as PipelineRunners;
  const p = createPhotoPipeline({ plan, runners });
  p.add(photo('a', { role: 'pick' }));
  await settle();
  assert.equal(p.readiness('a').develop, 'running');
  p.setRole('a', 'rest');
  await settle();
  assert.equal(aborted, true, 'the running develop is told to stop');
  (release as (() => void) | null)?.();
  await settle();
  assert.equal(p.takeDevelop('a'), null, 'nothing held for a photo set aside');
  assert.equal(log.filter((s) => s === 'develop').length, 1, 'not started again');
  assert.ok(!log.includes('edit'), 'never edited');
});

test('a likely pick set aside before its develop starts never develops', async () => {
  const log: string[] = [];
  // One develop slot, taken by another photo's develop until it is let finish: 'a' waits behind it.
  let finishBusy: (() => void) | null = null;
  const runners = {
    ...stubRunners(log),
    develop: (id: string) => {
      log.push(`develop:${id}`);
      return id === 'busy' ? new Promise<{ half: boolean }>((resolve) => { finishBusy = () => resolve({ half: true }); }) : Promise.resolve({ half: true });
    },
  } as PipelineRunners;
  const p = createPhotoPipeline({ plan, runners });
  p.add(photo('busy', { role: 'pick' }));
  p.add(photo('a', { role: 'likely' }));
  await settle();
  assert.ok(!log.includes('develop:a'), 'waiting behind the busy develop');
  p.setRole('a', 'rest');
  (finishBusy as (() => void) | null)?.();
  await settle();
  assert.ok(!log.includes('develop:a'), 'its waiting develop was dropped, not run once the slot came free');
  assert.equal(p.readiness('a').develop, 'skipped');
});

test('cloud lanes: a shoot routed to the cloud is analysed as wide as the service takes, not one photo per model', async () => {
  let inFlight = 0;
  let most = 0;
  const gates: (() => void)[] = [];
  const held = () => new Promise<void>((resolve) => { inFlight += 1; most = Math.max(most, inFlight); gates.push(() => { inFlight -= 1; resolve(); }); });
  const runners: PipelineRunners = {
    ...stubRunners(),
    boxes: async () => { await held(); return []; },
    cloudLanes: { boxes: async () => 6 },
  };
  const p = createPhotoPipeline({ plan: { workers: 2, developSlots: 1, memoryBudgetMB: 600 }, runners });
  for (let i = 0; i < 10; i += 1) p.add(photo(`p${i}`));
  await settle();
  assert.equal(most, 6, 'six boxes requests at once (the service\'s lanes), though this device has two workers and one RF-DETR session');
  while (gates.length) { gates.shift()!(); await settle(); }
  for (let i = 0; i < 10; i += 1) assert.equal(p.readiness(`p${i}`).subject, 'done');
  p.dispose();
});

test('cloud lanes: with the cloud not routed (0 lanes) the model stays one photo at a time on this device', async () => {
  let inFlight = 0;
  let most = 0;
  const runners: PipelineRunners = {
    ...stubRunners(),
    boxes: async () => { inFlight += 1; most = Math.max(most, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight -= 1; return []; },
    cloudLanes: { boxes: async () => 0 },
  };
  const p = createPhotoPipeline({ plan, runners });
  for (let i = 0; i < 5; i += 1) p.add(photo(`q${i}`));
  for (let i = 0; i < 20 && most < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.equal(most, 1);
});

/** Wait for a real asynchronous stage transition without relying on a fixed number of event-loop ticks. */
async function waitForPipeline(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !predicate(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(predicate(), 'pipeline did not settle');
}

test('a hung model status, cache or cloud-lane check cannot strand the pick before its edit', async () => {
  const runners = stubRunners();
  const never = <T>(): Promise<T> => new Promise(() => {});
  runners.usable = { boxes: () => never<boolean>() };
  runners.cloudLanes = { labels: () => never<number>() };
  const p = createPhotoPipeline({
    plan, runners, preflightTimeoutMs: 5,
    cache: { get: () => never<unknown>(), put: () => {} },
  });
  try {
    p.add(photo('blocked', { role: 'pick' }));
    await waitForPipeline(() => p.readiness('blocked').edit === 'done');
    assert.equal(p.readiness('blocked').subject, 'classical');
    assert.equal(p.readiness('blocked').labels, 'done');
    assert.equal(p.readiness('blocked').readyToEdit, true);
  } finally { p.dispose(); }
});

test('a hung preview falls back and a late bitmap is released exactly once', async () => {
  const runners = stubRunners();
  let finish!: (value: typeof picture & { release: () => void }) => void;
  let released = 0;
  const pending = new Promise<typeof picture & { release: () => void }>((resolve) => { finish = resolve; });
  const p = createPhotoPipeline({ plan, runners, pictureTimeoutMs: 5 });
  try {
    p.add(photo('blocked-preview', { role: 'pick', picture: () => pending }));
    await waitForPipeline(() => p.readiness('blocked-preview').edit === 'done');
    assert.equal(p.readiness('blocked-preview').subject, 'classical');
    assert.equal(p.readiness('blocked-preview').mask, 'classical');
    finish({ ...picture, release: () => { released += 1; } });
    await waitForPipeline(() => released === 1);
    await settle();
    assert.equal(released, 1);
  } finally { p.dispose(); }
});

test('replacing the same id invalidates an outstanding answer for its old file', async () => {
  const runners = stubRunners();
  let oldAnswer!: (value: Awaited<ReturnType<NonNullable<PipelineRunners['boxes']>>>) => void;
  const pending = new Promise<Awaited<ReturnType<NonNullable<PipelineRunners['boxes']>>>>((resolve) => { oldAnswer = resolve; });
  let reads = 0;
  runners.boxes = async () => ++reads === 1 ? pending : [];
  const p = createPhotoPipeline({ plan, runners });
  try {
    p.add(photo('replaced'));
    await waitForPipeline(() => reads === 1);
    p.add(photo('replaced', { key: 'new-file' }));
    oldAnswer([{ label: 'bird', score: 0.99, box: { x: 0.35, y: 0.35, w: 0.2, h: 0.2 } }]);
    await waitForPipeline(() => p.readiness('replaced').labels === 'done');
    assert.equal(p.results('replaced')?.subject?.source, 'focus-point');
    assert.equal(reads, 2);
  } finally { p.dispose(); }
});

test('a model run that never answers falls back after its limit, and the photos behind it on that model are not held', async () => {
  // The owner's desktop test (1 Dec): tiles stayed on "Finding subject". One run that never settles held its own photo,
  // and, because each model runs one photo at a time, every photo queued behind it on the same model.
  const runners = stubRunners();
  let maskRuns = 0;
  runners.mask = () => { maskRuns += 1; return new Promise(() => {}); };
  const p = createPhotoPipeline({ plan, runners, runTimeoutMs: 20 });
  try {
    p.add(photo('first', { role: 'pick' }));
    p.add(photo('second', { role: 'pick' }));
    await waitForPipeline(() => p.readiness('first').edit === 'done' && p.readiness('second').edit === 'done');
    for (const id of ['first', 'second']) {
      assert.equal(p.readiness(id).mask, 'classical', `${id}: the classical outline after the limit`);
      assert.equal(p.readiness(id).readyToEdit, true);
    }
    assert.equal(p.readiness('first').subject, 'done', 'other models still ran');
    assert.equal(maskRuns, 1, 'after one run went silent the model is not asked again this session');
  } finally { p.dispose(); }
});

test('a bird the finder boxed is still named when the whole frame reads as the river or the sky', async () => {
  // The owner's dipper on river rocks (1 Dec): "Bird" and never a species. The frame's label ("the sea", "a landscape")
  // made the photo non-living, so BioCLIP 2 was never asked, although the finder had boxed a bird.
  for (const frame of ['seascape', 'landscape', 'sky']) {
    const log: string[] = [];
    const runners = stubRunners(log);
    runners.labels = async () => [{ label: frame, score: 0.07 }];
    runners.boxes = async () => [{ label: 'bird', score: 0.8, box: { x: 0.35, y: 0.35, w: 0.2, h: 0.2 } }];
    const p = createPhotoPipeline({ plan, runners });
    p.add(photo('a', { role: 'pick' }));
    await settle();
    assert.deepEqual(p.results('a')!.labels, [], `${frame}: the background is not the photo's kind`);
    assert.equal(p.readiness('a').species, 'done', `${frame}: the species model runs on the bird`);
    assert.deepEqual(p.results('a')!.species, { common: 'Dipper', scientific: 'Cinclus cinclus', share: 0.9 });
    p.dispose();
  }
});

test('a camera on a table is not called a vehicle when the finder saw no car', async () => {
  const runners = stubRunners();
  runners.labels = async () => [{ label: 'vehicle', score: 0.07 }];
  runners.boxes = async () => [];
  const p = createPhotoPipeline({ plan, runners });
  p.add(photo('a'));
  await settle();
  assert.equal(p.readiness('a').labels, 'done');
  assert.deepEqual(p.results('a')!.labels, [], 'unknown, not "Vehicle"');
  p.dispose();
});

test('a pick that came back prepared from an earlier session is not developed or edited ahead, and is still ready to edit', async () => {
  const log: string[] = [];
  const p = createPhotoPipeline({ plan, runners: stubRunners(log) });
  p.add(photo('a', { role: 'pick', prepared: () => true }));
  await settle();
  assert.deepEqual(p.readiness('a'), { subject: 'done', labels: 'done', species: 'done', mask: 'done', develop: 'skipped', edit: 'skipped', readyToEdit: true });
  assert.ok(!log.includes('develop') && !log.includes('edit'), 'nothing heavy runs again on reopening');
});

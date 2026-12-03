/**
 * The background pipeline's scheduler, as pure code (pipelineScheduler.test.ts, stub tasks, no model).
 *
 * The pipeline (pipeline.ts) runs ahead of the person: for every photo it finds subject labels, subject boxes, species,
 * a subject mask, a half-size develop and the automatic edit, and caches them so Edit opens at once. This file decides
 * what runs when:
 *
 * - The pool is sized from the processor count AND the free memory (`planPool`): one core is always left for the
 *   interface, and a task only starts when its memory fits what is left of the budget.
 * - A model's loaded session is counted against the budget from the first task that loads it until it is released
 *   (`release`), not only while a task runs: providers keep their sessions loaded between photos, so a loaded model
 *   still holds its memory when it is idle (`residentMB`).
 * - Light tasks (a small model on the ≤512 px preview) run wide. A model keeps one session (one worker), so two tasks
 *   for the same model never run at once (`modelKey`), but different models run side by side.
 * - RAW develops are capped: about 1 GB each, and at most `developSlots` at once.
 * - A model task the cloud will run (`lane: 'cloud'`, opt-in cloud processing) waits on the network, not on this
 *   device: it takes none of the device's workers, memory or its model's one session, only one of the `cloudSlots`
 *   (the service's photos at once across its instances). So a shoot of hundreds is analysed as wide as the service
 *   can go, not one photo per model at a time. If the cloud fails, the runner keeps the device model to one photo at
 *   a time itself (pipelineRunners.ts).
 * - The photo on screen jumps the queue, then exports, then picks, then the best, then the rest (`URGENCY_ORDER`).
 * - Cancelling a photo drops its waiting tasks and aborts its running ones (their promise rejects with an AbortError).
 *
 * Nothing here knows what a task does: `run` is given by the caller.
 */

export type PipelineStage = 'labels' | 'boxes' | 'species' | 'mask' | 'develop' | 'edit';

/** The order stages are served in for one photo (lowest first), so a photo's own chain is never starved by its later steps. */
export const STAGE_ORDER: Readonly<Record<PipelineStage, number>> = { boxes: 0, labels: 1, mask: 2, species: 3, develop: 4, edit: 5 };

/** How much a photo matters right now. The photo on screen first, exports next, then picks, best and the rest. */
export type Urgency = 'screen' | 'export' | 'pick' | 'best' | 'rest';
export const URGENCY_ORDER: Readonly<Record<Urgency, number>> = { screen: 0, export: 1, pick: 2, best: 3, rest: 4 };

/** What kind of slot a task needs. */
export type Resource = 'light' | 'develop';

/** Memory one half-size RAW develop holds while it runs (the 16-bit buffer, the decoder and the shrink), in MB. */
export const DEVELOP_MB = 1024;
/** Memory kept back for the page itself (interface, previews, the photo on screen), in MB. */
export const INTERFACE_RESERVE_MB = 768;
/** The most workers the pipeline uses, however many cores there are (the measure pool and edit lanes run too). */
export const MAX_PIPELINE_WORKERS = 8;

export interface PoolInput {
  /** navigator.hardwareConcurrency (undefined when the browser does not say). */
  cores?: number;
  /** navigator.deviceMemory in GB (Chromium rounds and caps it at 8; undefined elsewhere). */
  deviceMemoryGB?: number;
  /** Free memory measured by the platform (the desktop shell can ask the system), in MB. Preferred when known. */
  freeMemoryMB?: number;
  /**
   * Tasks at once from the import lane of the core budget (src/core/v3LaneBudget.ts `pipelineWorkers`): the one source of
   * this number in the app. When missing, one fewer than the cores (tests and callers without a budget).
   */
  workers?: number;
}

export interface PoolPlan {
  /** Tasks running at once, of any kind. */
  workers: number;
  /** RAW develops running at once. */
  developSlots: number;
  /** Memory the running tasks may hold together, in MB. */
  memoryBudgetMB: number;
}

const finite = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * The pool for this device. Workers: the core budget's share when given, else one fewer than the cores (at least 1, at
 * most `MAX_PIPELINE_WORKERS`). Memory: the measured free memory when known, else half the device memory (the browser
 * shares the rest), else a cautious 2 GB; the interface reserve comes off first. Develop slots: as many 1 GB develops
 * as the budget holds, never more than half the workers, and at least one so a pick can always be developed (it then
 * runs alone when memory is tight).
 */
export function planPool(input: PoolInput = {}): PoolPlan {
  const cores = finite(input.cores) ? Math.floor(input.cores) : 2;
  const wanted = typeof input.workers === 'number' && !Number.isNaN(input.workers) ? Math.floor(input.workers) : cores - 1;
  const workers = Math.max(1, Math.min(MAX_PIPELINE_WORKERS, wanted));
  // Zero is a measured pressure signal, not missing data: never replace it with a larger capacity-based estimate.
  const measuredFree = input.freeMemoryMB;
  const free = typeof measuredFree === 'number' && Number.isFinite(measuredFree) && measuredFree >= 0
    ? measuredFree : finite(input.deviceMemoryGB) ? input.deviceMemoryGB * 1024 * 0.5 : 2048;
  const memoryBudgetMB = Math.max(256, Math.floor(free - INTERFACE_RESERVE_MB));
  const developSlots = Math.max(1, Math.min(Math.floor(memoryBudgetMB / DEVELOP_MB), Math.floor(workers / 2)));
  return { workers, developSlots, memoryBudgetMB };
}

export interface PipelineTask {
  photo: string;
  stage: PipelineStage;
  resource: Resource;
  /** Working memory the task holds while it runs, in MB, NOT counting its model's loaded session (that is `modelMB`). */
  memoryMB: number;
  /**
   * Memory the model's loaded session holds, in MB: counted from the first task that loads it and kept counted after
   * the task ends (the provider keeps the session for the next photo), until `release(modelKey)`.
   */
  modelMB?: number;
  /** The model it runs, when it runs one: one session per model, so one task per model at a time. */
  modelKey?: string | null;
  /** `cloud`: sent to the processing service; counted against `cloudSlots` only (see the file comment). */
  lane?: 'device' | 'cloud';
}

/** The most cloud tasks at once, whatever the service says (each holds its photo's preview while it waits). */
export const MAX_CLOUD_SLOTS = 32;

interface Waiting<T> {
  task: PipelineTask;
  seq: number;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

interface Running {
  task: PipelineTask;
  controller: AbortController;
}

export const abortError = (why = 'Cancelled'): Error => {
  const error = new Error(why);
  error.name = 'AbortError';
  return error;
};

export type TaskRunner<T> = (task: PipelineTask, signal: AbortSignal) => Promise<T>;

/**
 * The scheduler. `enqueue` returns the task's result; `urgency` re-orders waiting tasks of a photo at any time.
 * `pump` is called after every change, so tasks start as soon as a slot and the memory for them are free.
 */
export class PipelineScheduler<T = unknown> {
  private waiting: Waiting<T>[] = [];
  private readonly runningTasks = new Set<Running>();
  private readonly urgencies = new Map<string, Urgency>();
  /** Loaded model sessions (modelKey → MB), counted against the budget until released. */
  private readonly resident = new Map<string, number>();
  private seq = 0;
  private cloudSlots = 4;
  private paused = false;
  private closed = false;
  private pumping = false;

  constructor(private plan: PoolPlan, private readonly run: TaskRunner<T>) {}

  get pool(): PoolPlan { return this.plan; }

  /** Use a new pool plan (memory measured again); running tasks finish, new ones follow the new plan. */
  replan(plan: PoolPlan): void { this.plan = plan; this.pump(); }

  urgencyOf(photo: string): Urgency { return this.urgencies.get(photo) ?? 'rest'; }

  setUrgency(photo: string, urgency: Urgency): void {
    if (urgency === 'rest') this.urgencies.delete(photo); else this.urgencies.set(photo, urgency);
    this.pump();
  }

  /** Cloud tasks at once: the service's photos at once across its instances (1 to MAX_CLOUD_SLOTS). */
  setCloudSlots(slots: number): void {
    const next = Math.max(1, Math.min(MAX_CLOUD_SLOTS, Math.floor(Number.isFinite(slots) ? slots : 1)));
    if (next === this.cloudSlots) return;
    this.cloudSlots = next;
    this.pump();
  }
  get cloudSlotCount(): number { return this.cloudSlots; }

  /** Hold new starts (a slider is held, or the page is hidden); running tasks finish. */
  pause(paused: boolean): void { this.paused = paused; this.pump(); }

  enqueue(task: PipelineTask): Promise<T> {
    if (this.closed) return Promise.reject(abortError('The pipeline is closed'));
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({ task, seq: (this.seq += 1), resolve, reject });
      this.pump();
    });
  }

  /** Drop a photo's waiting tasks and abort its running ones. */
  cancel(photo: string, stages?: readonly PipelineStage[]): void {
    // With `stages`, only those of the photo's tasks (a photo set aside lets its develop and edit go, not its analyses).
    const hit = (task: PipelineTask) => task.photo === photo && (!stages || stages.includes(task.stage));
    const dropped = this.waiting.filter((w) => hit(w.task));
    this.waiting = this.waiting.filter((w) => !hit(w.task));
    for (const w of dropped) w.reject(abortError());
    for (const r of this.runningTasks) if (hit(r.task)) r.controller.abort(abortError());
    if (!stages) this.urgencies.delete(photo);
    this.pump();
  }

  /** Drop everything (clear, or the page leaving). With `close`, nothing new is accepted. */
  cancelAll(close = false): void {
    // Abort listeners may enqueue replacement work synchronously. A closed scheduler must reject it too.
    if (close) this.closed = true;
    const dropped = this.waiting;
    this.waiting = [];
    for (const w of dropped) w.reject(abortError());
    for (const r of this.runningTasks) r.controller.abort(abortError());
    this.urgencies.clear();
  }

  /** Tasks waiting or running: the pipeline is busy while this is above 0 (cheap: no sort). */
  pending(): number { return this.waiting.length + this.runningTasks.size; }
  /** Tasks running now (for tests and the speed marks). */
  running(): PipelineTask[] { return [...this.runningTasks].map((r) => r.task); }
  /** Tasks waiting, in the order they would start if every slot were free. */
  queued(): PipelineTask[] { return [...this.waiting].sort((a, b) => this.compare(a, b)).map((w) => w.task); }
  /** Memory held now: the running tasks' working memory plus every loaded model session. */
  usedMemoryMB(): number { let sum = this.residentMB(); for (const r of this.deviceRunning()) sum += r.task.memoryMB; return sum; }
  /** Memory the loaded model sessions hold, running or idle. */
  residentMB(): number { let sum = 0; for (const mb of this.resident.values()) sum += mb; return sum; }
  /** Models counted as loaded now. */
  loadedModels(): string[] { return [...this.resident.keys()]; }
  /** A model's session was let go (the provider disposed it): its memory is free for other tasks. */
  release(modelKey: string): void { if (this.resident.delete(modelKey)) this.pump(); }

  /** What starting this task adds to the memory held: its working memory, and its model's session when not loaded yet. */
  private addedMB(task: PipelineTask): number {
    const load = task.modelKey && task.modelMB && !this.resident.has(task.modelKey) ? task.modelMB : 0;
    return task.memoryMB + load;
  }

  private compare(a: Waiting<T>, b: Waiting<T>): number {
    return URGENCY_ORDER[this.urgencyOf(a.task.photo)] - URGENCY_ORDER[this.urgencyOf(b.task.photo)]
      || STAGE_ORDER[a.task.stage] - STAGE_ORDER[b.task.stage]
      || a.seq - b.seq;
  }

  private deviceRunning(): Running[] { return [...this.runningTasks].filter((r) => r.task.lane !== 'cloud'); }

  /** Whether a task may start beside the ones running now. */
  private fits(task: PipelineTask): boolean {
    if (task.lane === 'cloud') return [...this.runningTasks].filter((r) => r.task.lane === 'cloud').length < this.cloudSlots;
    const running = this.deviceRunning();
    if (running.length >= this.plan.workers) return false;
    if (task.resource === 'develop' && running.filter((r) => r.task.resource === 'develop').length >= this.plan.developSlots) return false;
    if (task.modelKey && running.some((r) => r.task.modelKey === task.modelKey)) return false;
    // A task bigger than what is left still runs, but only when nothing else runs: it must never wait for ever.
    if (running.length === 0) return true;
    return this.usedMemoryMB() + this.addedMB(task) <= this.plan.memoryBudgetMB;
  }

  private pump(): void {
    if (this.pumping || this.paused || this.closed) return;
    this.pumping = true;
    try {
      // Starting a runner may synchronously replan, pause, cancel, enqueue or change urgency. Admit one task at a time
      // from the live queue, then look again. Re-entering a pass over an old snapshot can start the same task twice,
      // or start work that was just cancelled. Running tasks still overlap up to the existing resource limits.
      while (!this.paused && !this.closed && this.waiting.length) {
        const order = [...this.waiting].sort((a, b) => this.compare(a, b));
        // Cloud tasks hold none of this device's slots or memory, so neither side waits for the other.
        let next = order.find((item) => item.task.lane === 'cloud' && this.fits(item.task));
        if (!next) {
          if (this.deviceRunning().length >= this.plan.workers) break;
          for (const item of order) {
            if (item.task.lane === 'cloud') continue;
            if (this.fits(item.task)) { next = item; break; }
            // Protect the screen task's next memory/develop slot. A busy model session alone does not block other models.
            const modelBusy = !!item.task.modelKey && this.deviceRunning().some((r) => r.task.modelKey === item.task.modelKey);
            if (this.urgencyOf(item.task.photo) === 'screen' && !modelBusy) break;
          }
        }
        if (!next) break;
        this.start(next);
      }
    } finally {
      this.pumping = false;
    }
  }

  private start(item: Waiting<T>): void {
    this.waiting = this.waiting.filter((w) => w !== item);
    const running: Running = { task: item.task, controller: new AbortController() };
    if (item.task.lane !== 'cloud' && item.task.modelKey && item.task.modelMB) this.resident.set(item.task.modelKey, item.task.modelMB);
    this.runningTasks.add(running);
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      this.runningTasks.delete(running);
      this.pump();
    };
    let promise: Promise<T>;
    try { promise = this.run(item.task, running.controller.signal); } catch (error) { promise = Promise.reject(error); }
    promise.then(
      (value) => { finish(); if (running.controller.signal.aborted) item.reject(abortError()); else item.resolve(value); },
      (error) => { finish(); item.reject(running.controller.signal.aborted ? abortError() : error); },
    );
  }
}

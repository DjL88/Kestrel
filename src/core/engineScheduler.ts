/**
 * Shared device-bounded engine scheduler. Each batch advances one confirmed item
 * at a time. Interactive work can enter between photograph boundaries without
 * redoing completed exports. No cloud transport or upload is performed here.
 *
 * runItem must resolve only after its save or catalogue commit has succeeded.
 * Async engine results must be applied through commitIfCurrent.
 */
import { tasks, type SchedulerTaskHandle, type TaskItemInfo, type TaskLocation } from './taskStore.ts';
import { admitBackground, type ProcessingMode, type Reservation, type ResourceSample } from './resourcePolicy';

export type EngineResource = 'cpu' | 'gpu' | 'io';
export type EngineKind = 'import' | 'raw' | 'preview' | 'thumbnail' | 'cull' | 'detect' | 'mask' |
  'denoise' | 'auto-edit' | 'vision' | 'export' | 'collage' | 'backup' | 'other';
export type ItemState = TaskItemInfo['state'];
export interface DeviceLimits { cpu: number; gpu: number; io: number }
export interface JobJournal {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}
interface StoredCheckpoint {
  version: 1;
  fingerprint: string;
  completed: string[];
  updatedAt: number;
}
export interface ScheduledContext {
  readonly signal: AbortSignal;
  stage(stage: string): void;
  /** Report real sub-stage/photo counts for one-shot engines such as culling. */
  reportProgress(done: number, total: number, detail?: string): void;
  /** For a scan-wide job which decides only after analysing all photographs. */
  setSubitems(items: readonly { id: string; label: string }[]): void;
  updateSubitem(id: string, state: ItemState, detail?: string): void;
  /** Reflect the verified processing runner, including cloud-to-local fallback. */
  setLocation(location: TaskLocation): void;
  /** Prevent cancelled, superseded or stale asynchronous engine results from applying. */
  commitIfCurrent(commit: () => void): boolean;
  checkCancelled(): void;
  /** Called immediately after an irreversible output has been confirmed by its destination. */
  acknowledgeCommitted(): void;
}
export interface BatchDefinition<Item, Snapshot = undefined> {
  title: string;
  kind: EngineKind;
  items: readonly Item[];
  itemId(item: Item): string;
  itemLabel(item: Item): string;
  runItem(item: Readonly<Item>, snapshot: Readonly<Snapshot>, ctx: ScheduledContext): Promise<void>;
  snapshot: Snapshot;
  resource?: EngineResource;
  /** Conservative estimated peak reservation; never advertised as measured usage. */
  reservation?: Partial<Reservation>;
  priority?: number;
  location?: TaskLocation;
  /** Only offer pause when a photo or stage boundary genuinely exists. */
  pauseable?: boolean;
  /**
   * One photo the person just asked for and is waiting on (Select subject, a deep look). Without measured capacity it
   * may start beside one running background job on another resource, never beside another interactive job, so a
   * shoot-wide Auto pick that cannot pause no longer holds a one-photo mask until every photo is analysed.
   */
  interactive?: boolean;
  /**
   * Small, quick work for what is on screen now (the thumbnail of a tile the person can see). Always admitted, whatever
   * the load or other work, up to LIGHT_AT_ONCE at a time, so tiles appear one by one ahead of develops and analysis.
   */
  light?: boolean;
  /**
   * Small per-photo work shown as ONE task row per group (owner, 27 Nov: "could just have a growing number, 5/120"): every
   * job with the same key shares a row titled `title`, counting up as each finishes, with the photos under its list.
   * The jobs stay separate here, so priority (tiles on screen first), cancelling one and the watchdog work as before.
   */
  group?: { key: string; title: string };
  /**
   * How long one photo may go without a new stage or progress before the watchdog stops it, fails it with a plain
   * message and gives its slot back (default STALL_MS; cloud work STALL_CLOUD_MS). Work that takes longer than this
   * legitimately reports progress as it goes.
   */
  stallMs?: number;
  recovery?: {
    key: string;
    journal: JobJournal;
    /** Required to verify previously saved outputs before any restart recovery. */
    verifyCompleted(item: Item): Promise<boolean>;
  };
}
export interface SchedulerTicket {
  readonly taskId: number;
  /** Still waiting to start (not running, not finished). */
  queued(): boolean;
  readonly finished: Promise<'done' | 'failed' | 'cancelled'>;
  cancel(): boolean;
  pause(): boolean;
  resume(): boolean;
  jumpQueue(): boolean;
  retryFailed(): Promise<SchedulerTicket | null>;
}
interface WorkItem<Item> {
  input: Item;
  id: string;
  label: string;
  state: ItemState;
  detail?: string;
  uncertain?: boolean;
  confirmed?: boolean;
  checkpointed?: boolean;
}
interface WorkBatch {
  id: number;
  order: number;
  priority: number;
  resource: EngineResource;
  reservation: Reservation;
  interactive: boolean;
  light: boolean;
  pauseable: boolean;
  paused: boolean;
  pauseRequested: boolean;
  active: boolean;
  cancelled: boolean;
  controller: AbortController | null;
  /** Give back the processing slot of the photo now running (once). Set while one runs. */
  releaseSlot: (() => void) | null;
  /** When the running photo last showed a sign of life (dispatch, stage, progress, sub-items). */
  lastActivity: number;
  stallMs: number | undefined;
  cloud: boolean;
  /** The waiting reason last shown on this task, so it is written once rather than on every pump. */
  waitShown?: string;
  /** The person chose Start now: it starts at once, whatever the load and however many other jobs run. */
  forced?: boolean;
  handle: SchedulerTaskHandle;
  items: WorkItem<unknown>[];
  manualProgress: boolean;
  subitems?: TaskItemInfo[];
  work(index: number, ctx: ScheduledContext): Promise<void>;
  saveCheckpoint(): void;
  retry(): Promise<SchedulerTicket | null>;
  finish(result: 'done' | 'failed' | 'cancelled'): void;
}

/** How many light jobs (on-screen thumbnails) run at once. */
export const LIGHT_AT_ONCE = 3;

/** A photo with no new stage or progress for this long is stuck: the watchdog fails it and frees its slot. */
export const STALL_MS = 5 * 60_000;
/** Cloud work waits on the network and a remote queue, so it gets longer. */
export const STALL_CLOUD_MS = 15 * 60_000;
/** The words the watchdog leaves on a stuck photo, so nothing waits for ever in silence. */
export const stalledMessage = (minutes: number) =>
  `Stopped after ${minutes} minutes with no progress, so other work can go on. Nothing was changed. Retry failed items only to try again.`;

export function limitsForDevice(device: { hardwareConcurrency?: number; deviceMemory?: number; mobile?: boolean } = {}): DeviceLimits {
  const cores = Number.isFinite(device.hardwareConcurrency) ? Math.max(1, Math.floor(device.hardwareConcurrency!)) : 2;
  const lowMemory = device.mobile || (device.deviceMemory !== undefined && device.deviceMemory <= 4);
  return { cpu: lowMemory ? 1 : Math.max(1, Math.min(3, cores - 1)), gpu: 1, io: lowMemory ? 1 : 2 };
}

/** Build once per app lifecycle; always reuse the existing taskStore singleton. */
export function createEngineScheduler(options: {
  taskStore?: typeof tasks;
  limits?: DeviceLimits;
  /** Only native or otherwise trustworthy live measurements belong here. */
  resourceSample?: ResourceSample | null;
  mode?: ProcessingMode;
  now?: () => number;
  /** How often the watchdog looks for stuck photos (ms). 0: never on its own (tests call checkStalls with their own clock). */
  watchdogMs?: number;
} = {}) {
  const store = options.taskStore ?? tasks;
  const limits: DeviceLimits = { ...(options.limits ?? limitsForDevice()) };
  const now = options.now ?? Date.now;
  const used: DeviceLimits = { cpu: 0, gpu: 0, io: 0 };
  const emptyReservation = (): Reservation => ({ memoryBytes: 0, gpuBytes: 0, diskBytes: 0 });
  // These are conservative scheduling reservations, NOT observations of RAM,
  // VRAM or disk usage. Actual available capacity must come from the device.
  const estimatedReservation = (resource: EngineResource, supplied?: Partial<Reservation>): Reservation => {
    const MiB = 1024 * 1024;
    const baseline = resource === 'gpu'
      ? { memoryBytes: 512 * MiB, gpuBytes: 256 * MiB, diskBytes: 0 }
      : resource === 'cpu'
        ? { memoryBytes: 192 * MiB, gpuBytes: 0, diskBytes: 0 }
        : { memoryBytes: 64 * MiB, gpuBytes: 0, diskBytes: 0 };
    return { ...baseline, ...supplied };
  };
  let resourceSample = options.resourceSample ?? null;
  let mode: ProcessingMode = options.mode ?? 'balanced';
  let blockedReason: string | null = null;
  let admissionChecks = 0;
  const admitted = (job: WorkBatch): boolean => {
    admissionChecks += 1;
    if (job.forced) { blockedReason = null; return true; }
    if (job.light) return [...jobs.values()].filter(other => other.active && other.light).length < LIGHT_AT_ONCE;
    if (used[job.resource] >= limits[job.resource]) return false;
    const occupied = [...jobs.values()].filter(other => other.active);
    const busy = occupied.filter(other => other.resource !== 'io');
    if (job.resource !== 'io') {
      // Never starve: with none of InFlight's own heavy work running, one job always starts, however busy other
      // programs keep the computer. The measurements only decide whether MORE than one runs at once. (Owner's test: at
      // 100% CPU from other programs, TrueDetail, the full-size develop and the colour check all sat "Queued" for ever.)
      if (!busy.length) { blockedReason = null; return true; }
      // A job the person started themselves (one photo: denoise, tap to select, find subject...) starts as soon as no
      // other such job runs; background work yields to it, one photo at a time.
      if (job.interactive && !busy.some(other => other.interactive)) { blockedReason = null; return true; }
    } else if (!occupied.some(other => other.resource === 'io' && !other.light)) {
      // Reading files is never held by the load either: with no other read running, one starts.
      blockedReason = null; return true;
    }
    const held = occupied.reduce((sum, other) => ({
      memoryBytes: sum.memoryBytes + other.reservation.memoryBytes,
      gpuBytes: sum.gpuBytes + other.reservation.gpuBytes,
      diskBytes: sum.diskBytes + other.reservation.diskBytes,
    }), emptyReservation());
    if (resourceSample) {
      const outcome = admitBackground(resourceSample, held, job.reservation, mode);
      if (outcome.allowed) { blockedReason = null; return true; }
      if (outcome.reason !== 'unknown') {
        blockedReason = outcome.reason ?? 'capacity';
        return false;
      }
    }
    // Browser and mobile builds often cannot measure *available* RAM/VRAM.
    // Do not invent capacity. Run just one heavy engine at a time while
    // measurements are unknown; interactive editing still gets first priority.
    const heavy = occupied.filter(other => other.resource !== 'io');
    const safe = job.resource === 'io' ? used.io < 1
      : !heavy.length || (job.interactive && heavy.length === 1 && !heavy[0].interactive && heavy[0].resource !== job.resource);
    if (!safe) blockedReason = 'unknown capacity';
    return safe;
  };
  const jobs = new Map<number, WorkBatch>();
  // The words for a task waiting on the computer's capacity; the app supplies them in the person's language.
  let waitWords: (reason: string) => string = (reason) => (reason === 'memory'
    ? 'Waiting: memory is low, so this starts when the task before it finishes.'
    : 'Waiting: the computer is busy, so this starts when the task before it finishes.');
  const capacityReasons = new Set(['cpu', 'gpu', 'memory', 'gpu-memory', 'disk', 'thermal']);
  const failedJobs = new Map<number, WorkBatch>();
  // The signal handed to each running photograph. Engine work called with one of these is already inside a
  // batch: it must run there, not queue a second batch behind the one waiting for it (one heavy job at a time).
  const batchSignals = new WeakSet<AbortSignal>();
  let sequence = 0;
  let highest = 100;
  let pausedAll = false;

  const updateItems = (job: WorkBatch, detail?: string) => job.handle.patch({
    items: job.subitems ?? job.items.map(({ id, label, state, detail: explanation }) => ({ id, label, state, ...(explanation ? { detail: explanation } : {}) })),
    ...(detail !== undefined ? { detail } : {}),
  });
  const countDone = (job: WorkBatch) => job.items.filter(item => item.state === 'done').length;
  const publishProgress = (job: WorkBatch) => {
    if (job.manualProgress) { updateItems(job); return; }
    const done = countDone(job);
    job.handle.progress(done, job.items.length, `${done} of ${job.items.length} completed`);
    updateItems(job);
  };
  const finishJob = (job: WorkBatch) => {
    if (job.cancelled) return job.finish('cancelled');
    const failed = job.items.filter(item => item.state === 'failed');
    if (failed.length) {
      job.handle.fail(`${failed.length} of ${job.items.length} items failed. Retry failed items only.`);
      return job.finish('failed');
    }
    job.handle.finish(`${job.items.length} of ${job.items.length} completed`);
    job.finish('done');
  };
  /**
   * The watchdog: a running photo that shows no sign of life for its limit is stopped, failed with a plain message and
   * its slot given back, so one hung read or model never leaves every other task "waiting for processing slot" at 0%
   * CPU. Its late result, if it ever comes, is never committed. The rest of its task carries on.
   */
  let watchdog: ReturnType<typeof setInterval> | null = null;
  const checkStalls = () => {
    const at = now();
    let anyActive = false;
    for (const job of jobs.values()) {
      if (!job.active || !job.releaseSlot) continue;
      anyActive = true;
      const limit = job.stallMs ?? (job.cloud ? STALL_CLOUD_MS : STALL_MS);
      if (at - job.lastActivity < limit) continue;
      const item = job.items.find(candidate => candidate.state === 'running');
      if (item && !item.confirmed) { item.state = 'failed'; item.detail = stalledMessage(Math.round(limit / 60_000)); }
      job.controller?.abort();
      job.releaseSlot();
      if (job.cancelled) { job.finish('cancelled'); continue; }
      publishProgress(job);
      if (job.items.some(candidate => candidate.state === 'queued')) {
        job.handle.transition('queued', `${countDone(job)} of ${job.items.length} completed; waiting for processing slot`);
      } else finishJob(job);
    }
    if (!anyActive && watchdog) { clearInterval(watchdog); watchdog = null; }
    pump();
  };
  const startWatchdog = () => {
    if (watchdog || options.watchdogMs === 0) return;
    watchdog = setInterval(checkStalls, options.watchdogMs ?? 30_000);
    // In Node (tests), never keep the process alive just for the watchdog; in the app the page stays open anyway.
    (watchdog as { unref?: () => void }).unref?.();
  };

  /** Queued tasks held back by the computer's capacity say so, instead of a silent "Queued". */
  const showWaiting = () => {
    // The words say it starts when the task before it finishes, so they are shown only while one is running.
    const running = [...jobs.values()].some(job => job.active);
    const reason = running && blockedReason && capacityReasons.has(blockedReason) ? blockedReason : null;
    for (const job of jobs.values()) {
      if (job.active || job.paused || job.cancelled || !job.items.some(item => item.state === 'queued')) continue;
      const words = reason ? waitWords(reason) : undefined;
      if (!words || job.waitShown === words) continue;
      job.waitShown = words;
      job.handle.patch({ detail: words });
    }
  };
  const pump = () => {
    if (pausedAll) return;
    // Each dispatch covers only one photograph, then reconsider priority.
    let dispatched = true;
    while (dispatched) {
      dispatched = false;
      const eligible = [...jobs.values()].filter(j => !j.active && !j.paused && !j.pauseRequested && !j.cancelled &&
        j.items.some(item => item.state === 'queued') && admitted(j));
      eligible.sort((a, b) => b.priority - a.priority || a.order - b.order);
      const job = eligible[0];
      if (!job) { showWaiting(); break; }
      const index = job.items.findIndex(item => item.state === 'queued');
      if (index < 0) break;
      dispatched = true;
      job.active = true;
      job.waitShown = undefined;
      job.order = ++sequence;
      job.lastActivity = now();
      used[job.resource]++;
      startWatchdog();
      // The slot is given back when the photo finishes, or at once when its task is cancelled: a photo that ignores
      // the stop (a hung read, a stuck analysis) must never keep every other task "waiting for processing slot".
      let holding = true;
      const releaseThisSlot = () => {
        if (!holding) return;
        holding = false;
        job.active = false;
        job.controller = null;
        job.releaseSlot = null;
        used[job.resource] = Math.max(0, used[job.resource] - 1);
      };
      job.releaseSlot = releaseThisSlot;
      const item = job.items[index];
      const controller = new AbortController();
      job.controller = controller;
      batchSignals.add(controller.signal);
      item.state = 'running';
      item.detail = undefined;
      job.handle.transition('running', `Working on ${item.label}`);
      updateItems(job);
      const ctx: ScheduledContext = {
        signal: controller.signal,
        stage(stage) {
          if (holding && !job.cancelled && !controller.signal.aborted) {
            job.lastActivity = now();
            item.detail = stage;
            job.handle.patch({ stage, detail: `${item.label}: ${stage}` });
            updateItems(job);
          }
        },
        reportProgress(done, total, detail) {
          if (holding && !job.cancelled && !controller.signal.aborted) {
            job.lastActivity = now();
            job.manualProgress = true;
            job.handle.progress(done, total, detail);
          }
        },
        setSubitems(subitems) {
          if (!holding || job.cancelled || controller.signal.aborted) return;
          job.lastActivity = now();
          job.subitems = subitems.map(sub => ({ ...sub, state: 'queued' }));
          updateItems(job);
        },
        updateSubitem(id, state, detail) {
          if (!holding || job.cancelled || controller.signal.aborted || !job.subitems) return;
          job.lastActivity = now();
          job.subitems = job.subitems.map(sub => sub.id === id ? { ...sub, state, ...(detail ? { detail } : {}) } : sub);
          updateItems(job);
        },
        setLocation(location) {
          if (!holding || job.cancelled || controller.signal.aborted) return;
          job.cloud = location === 'cloud';
          job.lastActivity = now();
          job.handle.patch({ location });
        },
        checkCancelled() {
          controller.signal.throwIfAborted();
          if (job.cancelled) throw new Error('Job cancelled.');
        },
        commitIfCurrent(commit) {
          if (!holding || job.cancelled || controller.signal.aborted || (item.state !== 'running' && !item.confirmed)) return false;
          commit();
          return true;
        },
        acknowledgeCommitted() {
          // Once a destination confirmed the final bytes, cancellation cannot
          // pretend that output was never saved. A failed checkpoint requires
          // manual destination verification before any retry.
          item.confirmed = true;
          item.state = 'done';
          if (!item.checkpointed) {
            try { job.saveCheckpoint(); item.checkpointed = true; }
            catch (error) {
              item.uncertain = true;
              throw new Error(`Could not checkpoint confirmed output for ${item.label}: ${error instanceof Error ? error.message : String(error)}. Check the destination before retrying.`);
            }
          }
          publishProgress(job);
        },
      };
      void (async () => {
        try {
          await job.work(index, ctx);
          // A watchdog may have started another photo in this same batch. Its predecessor
          // must not overwrite the watchdog's failure or mutate the successor's state.
          // A confirmed irreversible output is recorded separately by acknowledgeCommitted.
          if (!holding) return;
          if ((controller.signal.aborted || job.cancelled) && !item.confirmed) {
            item.state = 'cancelled';
          } else {
            // Worker has already confirmed actual save. If the checkpoint fails,
            // the destination may still contain the file: forbid blind retry.
            item.state = 'done';
            try { if (!item.checkpointed) job.saveCheckpoint(); } catch (error) {
              item.uncertain = true;
              throw new Error(`Could not checkpoint confirmed output for ${item.label}: ${error instanceof Error ? error.message : String(error)}. Verify the destination before retrying.`);
            }
          }
        } catch (error) {
          // A late AbortError belongs to the abandoned photo, not the live batch.
          if (!holding) return;
          // A cancelled native save picker is cancellation, not a failed image.
          if (error instanceof DOMException && error.name === 'AbortError' && !job.cancelled)
            store.cancel(job.id);
          if (item.uncertain) {
            item.state = 'failed';
            item.detail = error instanceof Error ? error.message : String(error);
          } else if (item.confirmed) item.state = 'done';
          else if (controller.signal.aborted || job.cancelled) item.state = 'cancelled';
          else {
            item.state = 'failed';
            item.detail = error instanceof Error ? error.message : String(error);
          }
        } finally {
          // Cancel or the watchdog may already have released this dispatch. Never call
          // job.releaseSlot here: it can now belong to a different photo in the same batch.
          const abandoned = !holding;
          releaseThisSlot();
          if (abandoned) { setTimeout(pump, 0); return; }
          if (job.cancelled) { job.finish('cancelled'); }
          else {
            publishProgress(job);
            if ((job.paused || job.pauseRequested || pausedAll) && job.items.some(item => item.state === 'queued')) {
              job.paused = true;
              job.pauseRequested = false;
              job.handle.transition('paused', `${countDone(job)} of ${job.items.length} completed; paused at a safe boundary`);
            } else if (job.items.some(item => item.state === 'queued')) {
              job.handle.transition('queued', `${countDone(job)} of ${job.items.length} completed; waiting for processing slot`);
            } else finishJob(job);
          }
          // Yield one event-loop turn at a photograph boundary. Even when
          // every individual item returns synchronously, a 300-photo import
          // must let canvas interaction, keyboard and touch events paint.
          setTimeout(pump, 0);
        }
      })();
    }
  };

  type MemberState = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';
  /** A shown row standing for several jobs (BatchDefinition.group). */
  interface Group {
    key: string;
    handle: SchedulerTaskHandle;
    members: Map<number, { state: MemberState; done: number; total: number; items: TaskItemInfo[]; cancel: () => void }>;
    closed: boolean;
    detail?: string;
    /** Paused from its row while held open: a job that joins it waits, paused, until Resume. */
    paused: boolean;
  }
  const openGroups = new Map<string, Group>();
  /**
   * Holds on a group key (holdGroup): while one is held, its row stays open between jobs instead of finishing when the
   * last one ends, so a queue that adds one photo at a time keeps one row. Each hold learns when the row is cancelled.
   */
  const groupHolds = new Map<string, Set<{ onCancel?: () => void }>>();
  const held = (key: string) => (groupHolds.get(key)?.size ?? 0) > 0;
  const closeGroup = (group: Group) => {
    group.closed = true;
    if (openGroups.get(group.key) === group) openGroups.delete(group.key);
  };
  /** The jobs a grouped row stands for, or null when the id is an ordinary task. */
  const membersOf = (id: number): number[] | null => { const group = groupsByTask.get(id); return group ? [...group.members.keys()] : null; };
  const groupsByTask = new Map<number, Group>();
  let virtualIds = 0;
  const refreshGroup = (group: Group) => {
    const members = [...group.members.values()];
    const done = members.reduce((sum, m) => sum + m.done, 0);
    const total = members.reduce((sum, m) => sum + m.total, 0);
    group.handle.patch({ items: members.flatMap(m => m.items), done, total, detail: group.detail ?? `${done} of ${total} completed` });
    const live = members.filter(m => m.state === 'running' || m.state === 'queued' || m.state === 'paused');
    if (live.length) {
      const next = members.some(m => m.state === 'running') ? 'running' : members.some(m => m.state === 'queued') ? 'queued' : 'paused';
      group.handle.transition(next);
      return;
    }
    // Held open (holdGroup): the row waits for the next job instead of finishing.
    if (!group.closed && held(group.key)) { group.handle.transition(group.paused ? 'paused' : 'queued'); return; }
    // Every member has ended: the row finishes once, and the next job with this key starts a new row.
    closeGroup(group);
    group.handle.transition('running');
    group.handle.progress(done, total);
    const failed = members.filter(m => m.state === 'failed').length;
    if (failed) group.handle.fail(`${failed} of ${total} items failed. Retry failed items only.`);
    else if (members.every(m => m.state === 'cancelled')) store.cancel(group.handle.id);
    else group.handle.finish(`${done} of ${total} completed`);
  };
  const groupFor = (key: string, title: string, kind: string, priority: number): Group => {
    const open = openGroups.get(key);
    if (open && !open.closed) return open;
    let group!: Group;
    const handle = store.enqueue(title, {
      total: 0, kind, location: 'local', priority, pauseable: true,
      // Cancel on the row stops every job in it, and tells whoever held it open.
      cancel: () => {
        const wasHeld = held(key);
        closeGroup(group);
        for (const member of [...group.members.values()]) member.cancel();
        if (!wasHeld) return;
        const holds = [...groupHolds.get(key)!];
        groupHolds.delete(key);
        for (const hold of holds) hold.onCancel?.();
      },
    });
    group = { key, handle, members: new Map(), closed: false, paused: false };
    openGroups.set(key, group);
    groupsByTask.set(handle.id, group);
    while (groupsByTask.size > 50) groupsByTask.delete(groupsByTask.keys().next().value!);
    return group;
  };
  /** A job's handle inside a group: its changes update the group's one row instead of a row of its own. */
  const memberHandle = (group: Group, id: number, total: number, cancel: () => void): SchedulerTaskHandle => {
    const member = { state: 'queued' as MemberState, done: 0, total, items: [] as TaskItemInfo[], cancel };
    group.members.set(id, member);
    let cancelled = false;
    const live = () => member.state === 'queued' || member.state === 'running' || member.state === 'paused';
    const end = (state: 'done' | 'failed' | 'cancelled') => { if (!live()) return; member.state = state; if (state === 'done') member.done = member.total; refreshGroup(group); };
    return {
      id,
      progress: (done, totalNow) => { if (!live()) return; member.done = done; if (typeof totalNow === 'number') member.total = totalNow; refreshGroup(group); },
      finish: () => end('done'),
      fail: () => end('failed'),
      get cancelled() { return cancelled; },
      transition: (next, detail) => { if (!live()) return; member.state = next; if (detail !== undefined && next === 'running') group.detail = undefined; refreshGroup(group); },
      patch: change => {
        if (change.items) member.items = [...change.items];
        if (change.detail !== undefined || change.stage !== undefined) group.detail = change.detail ?? (change.stage ? `${change.stage}` : group.detail);
        if (change.priority !== undefined) group.handle.patch({ priority: Math.max(change.priority, 0) });
        refreshGroup(group);
      },
      markCancelled: () => { cancelled = true; member.state = 'cancelled'; refreshGroup(group); },
    } as SchedulerTaskHandle & { markCancelled(): void };
  };

  async function submit<Item, Snapshot>(definition: BatchDefinition<Item, Snapshot>): Promise<SchedulerTicket> {
    if (!definition.items.length) throw new Error('A processing batch needs at least one item.');
    const ids = definition.items.map(definition.itemId);
    if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('Batch item identities must be unique and non-empty.');
    const snapshot = structuredClone(definition.snapshot);
    // Only serialisable metadata belongs in the recovery fingerprint.
    // Never journal source bytes, handles, model weights or photographs.
    const recovery = definition.recovery;
    // A full photo recipe may contain dense mask arrays. Never stringify
    // those enormous records unless a verified recovery journal is enabled.
    const fingerprint = recovery ? JSON.stringify({ kind: definition.kind, items: ids, snapshot }) : '';
    const completed = new Set<string>();
    if (recovery) {
      const priorText = recovery.journal.getItem(recovery.key);
      if (priorText) {
        const prior = JSON.parse(priorText) as StoredCheckpoint;
        if (prior.version !== 1 || prior.fingerprint !== fingerprint || !Array.isArray(prior.completed))
          throw new Error('The saved job does not match these sources and settings. Start a new batch.');
        for (const id of prior.completed) {
          const index = ids.indexOf(id);
          if (index >= 0) {
            if (!await recovery.verifyCompleted(definition.items[index]))
              throw new Error(`Cannot verify saved output for ${id}. Reconnect the destination before resuming.`);
            completed.add(id);
          }
        }
      }
    }
    const items: WorkItem<Item>[] = definition.items.map((input, i) => ({
      input, id: ids[i], label: definition.itemLabel(input), state: completed.has(ids[i]) ? 'done' : 'queued',
    }));
    let resolveFinished!: (result: 'done' | 'failed' | 'cancelled') => void;
    const finished = new Promise<'done' | 'failed' | 'cancelled'>(resolve => { resolveFinished = resolve; });
    let job!: WorkBatch;
    let retryInFlight = false;
    const cancelJob = () => {
        job.cancelled = true;
        job.controller?.abort();
        for (const item of job.items) {
          if (item.state === 'queued' || (item.state === 'running' && !item.confirmed)) item.state = 'cancelled';
        }
        updateItems(job);
        // Free the slot now rather than when the running photo notices the stop, which a hung read never does.
        job.releaseSlot?.();
        job.finish('cancelled');
        pump();
    };
    const group = definition.group ? groupFor(definition.group.key, definition.group.title, definition.kind, definition.priority ?? 0) : null;
    const handle: SchedulerTaskHandle = group
      ? memberHandle(group, --virtualIds, items.length, () => { if (!job.cancelled && jobs.has(job.id)) { (handle as SchedulerTaskHandle & { markCancelled(): void }).markCancelled(); cancelJob(); } })
      : store.enqueue(definition.title, {
        total: items.length, kind: definition.kind, location: definition.location ?? 'local', priority: definition.priority ?? 0,
        pauseable: definition.pauseable !== false && items.length > 1,
        cancel: cancelJob,
      });
    const ticket: SchedulerTicket = {
      taskId: group ? group.handle.id : handle.id, finished,
      queued: () => jobs.has(handle.id) && !job.active && !job.cancelled && job.items.some(item => item.state === 'queued'),
      cancel: () => {
        if (!group) return store.cancel(handle.id);
        if (job.cancelled || !jobs.has(job.id)) return false;
        group.members.get(handle.id)?.cancel();
        return true;
      },
      pause: () => pause(handle.id),
      resume: () => resume(handle.id),
      jumpQueue: () => jumpQueue(handle.id),
      retryFailed: async () => job.retry(),
    };
    job = {
      id: handle.id, order: ++sequence, priority: definition.priority ?? 0,
      resource: definition.resource ?? 'cpu', reservation: estimatedReservation(definition.resource ?? 'cpu', definition.reservation),
      // One photo the person is waiting on; or an export of several, which they asked for and are waiting on too.
      interactive: definition.interactive === true && (items.length === 1 || definition.kind === 'export'),
      light: definition.light === true,
      pauseable: definition.pauseable !== false && items.length > 1,
      active: false, paused: false, pauseRequested: false, cancelled: false, controller: null, releaseSlot: null,
      lastActivity: now(), stallMs: definition.stallMs, cloud: (definition.location ?? 'local') === 'cloud',
      handle, items: items as WorkItem<unknown>[], manualProgress: false,
      work: (index, ctx) => definition.runItem(items[index].input, snapshot, ctx),
      saveCheckpoint: () => {
        if (!recovery) return;
        const data: StoredCheckpoint = { version: 1, fingerprint,
          completed: items.filter(item => item.state === 'done').map(item => item.id), updatedAt: now() };
        recovery.journal.setItem(recovery.key, JSON.stringify(data));
      },
      retry: async () => {
        const failures = items.filter(item => item.state === 'failed' && !item.uncertain);
        // A recoverable batch must retain its original fingerprint and verify
        // every completed output before retrying. Submitting only failures
        // with the old journal key mismatches the saved fingerprint.
        if (!failures.length || jobs.has(job.id) || job.cancelled || retryInFlight) return null;
        if (recovery && items.some(item => item.uncertain || (item.state !== 'done' && item.state !== 'failed'))) return null;
        retryInFlight = true;
        try {
          const ticket = await submit({ ...definition, title: `${definition.title} — retry failed`,
            snapshot, items: recovery ? definition.items : failures.map(item => item.input) });
          failedJobs.delete(job.id);
          return ticket;
        } catch (error) {
          retryInFlight = false;
          throw error;
        }
      },
      finish: result => {
        if (!jobs.has(handle.id)) return;
        jobs.delete(handle.id);
        if (result === 'failed') {
          failedJobs.set(handle.id, job);
          while (failedJobs.size > 5) failedJobs.delete(failedJobs.keys().next().value!);
        }
        resolveFinished(result);
      },
    };
    jobs.set(handle.id, job);
    updateItems(job);
    // A job joining a held row the person paused waits, paused, like the rest of that row.
    if (group?.paused && held(group.key)) { job.paused = true; handle.transition('paused', 'Paused before the next photograph'); }
    if (completed.size) {
      handle.transition('running');
      publishProgress(job);
      handle.transition('queued');
    }
    if (items.every(item => item.state === 'done')) finishJob(job);
    else pump();
    return ticket;
  }

  const pause = (id: number): boolean => {
    const job = jobs.get(id);
    if (!job || job.cancelled || !job.pauseable || job.paused || job.pauseRequested) return false;
    if (job.active) { job.pauseRequested = true; job.handle.patch({ detail: 'Pausing after the current photograph' }); }
    else { job.paused = true; job.handle.transition('paused', 'Paused before the next photograph'); }
    return true;
  };
  const resume = (id: number): boolean => {
    const job = jobs.get(id);
    if (!job || job.cancelled || (!job.paused && !job.pauseRequested)) return false;
    job.paused = false;
    job.pauseRequested = false;
    if (!job.active) job.handle.transition('queued', 'Ready to resume');
    pump();
    return true;
  };
  const jumpQueue = (id: number): boolean => {
    const job = jobs.get(id);
    if (!job || job.cancelled || job.paused) return false;
    job.priority = ++highest;
    job.order = --sequence;
    job.handle.patch({ priority: job.priority, detail: 'Prioritised for the next available processing slot' });
    pump();
    return true;
  };
  /** Start now: the person's choice overrides the load check (and the one-at-a-time limit) for this task. */
  const startNow = (id: number): boolean => {
    const job = jobs.get(id);
    if (!job || job.cancelled || job.paused || job.active || !job.items.some(item => item.state === 'queued')) return false;
    job.forced = true;
    job.priority = ++highest;
    pump();
    return true;
  };
  const reorder = (ids: readonly number[]): boolean => {
    if (new Set(ids).size !== ids.length || ids.some(id => !jobs.has(id) || jobs.get(id)?.active)) return false;
    for (const id of [...ids].reverse()) {
      const job = jobs.get(id)!;
      job.order = ++sequence;
      job.priority = ++highest;
      job.handle.patch({ priority: job.priority });
    }
    pump();
    return true;
  };
  /**
   * The photos-at-once policy (photoParallelism.ts) for this plan and device sets the CPU limit. Running work is never
   * stopped by a lower limit; it only stops new photos starting until the count is under it.
   */
  const setCpuLimit = (cpu: number) => {
    if (!Number.isSafeInteger(cpu) || cpu < 1) return;
    limits.cpu = cpu;
    pump();
  };
  return {
    submit, setCpuLimit,
    // A grouped row's buttons act on every job in it (BatchDefinition.group); other rows on their one job.
    pause: (id: number) => {
      const members = membersOf(id);
      if (!members) return pause(id);
      const group = groupsByTask.get(id)!;
      // A held row pauses as a whole: what runs now finishes, and the next job to join waits.
      let any = false;
      if (!group.closed && held(group.key) && !group.paused) { group.paused = true; any = true; }
      for (const member of members) {
        const job = jobs.get(member);
        if (!job || job.cancelled || job.paused) continue;
        if (job.active) { any = pause(member) || any; continue; }
        if (!job.items.some(item => item.state === 'queued')) continue;
        job.paused = true;
        job.handle.transition('paused', 'Paused before the next photograph');
        any = true;
      }
      if (any && held(group.key)) refreshGroup(group);
      return any;
    },
    resume: (id: number) => {
      const members = membersOf(id);
      if (!members) return resume(id);
      const group = groupsByTask.get(id)!;
      const wasPaused = group.paused;
      group.paused = false;
      const any = members.map(member => resume(member)).some(Boolean) || wasPaused;
      if (wasPaused && !group.closed) refreshGroup(group);
      return any;
    },
    /**
     * Keep the row of this group key open between its jobs until the returned release is called (a queue that submits
     * one photo at a time, as the photos arrive). Cancel on the row calls `onCancel` and ends the hold.
     */
    holdGroup: (key: string, onCancel?: () => void): (() => void) => {
      const hold = { onCancel };
      if (!groupHolds.has(key)) groupHolds.set(key, new Set());
      groupHolds.get(key)!.add(hold);
      return () => {
        const holds = groupHolds.get(key);
        if (!holds?.delete(hold)) return;
        if (!holds.size) groupHolds.delete(key);
        const group = openGroups.get(key);
        if (group && !held(key)) { group.paused = false; refreshGroup(group); }
      };
    },
    jumpQueue: (id: number) => (membersOf(id)?.map(member => jumpQueue(member)).some(Boolean) ?? jumpQueue(id)),
    startNow: (id: number) => (membersOf(id)?.map(member => startNow(member)).some(Boolean) ?? startNow(id)),
    reorder: (ids: readonly number[]) => reorder(ids.flatMap(id => membersOf(id)?.filter(member => jobs.has(member) && !jobs.get(member)!.active) ?? [id])),
    /** Whether this task is waiting for the computer's capacity (it then offers Start now). */
    isWaitingForCapacity: (id: number) => (membersOf(id) ?? [id]).some(member => { const job = jobs.get(member); return Boolean(job && !job.active && !job.cancelled && job.waitShown); }),
    /** Whether work the person started (one photo: TrueDetail, tap to select...) is running or waiting. Quiet
     * background helpers outside the scheduler (the species scan) step aside while it is. */
    personWorkPending: () => [...jobs.values()].some(job => job.interactive && !job.cancelled && (job.active || job.items.some(item => item.state === 'queued'))),
    /** How many admission checks have run (tests: waiting must not re-check in a loop). */
    admissionChecks: () => admissionChecks,
    /** Look for stuck photos now (the watchdog does this every 30 s). */
    checkStalls,
    cpuLimit: () => limits.cpu,
    cancel: (id: number) => store.cancel(id),
    canRetryFailed: (id: number) => (membersOf(id) ?? [id]).some(member => {
      const job = jobs.get(member) ?? failedJobs.get(member);
      return Boolean(job && !jobs.has(member) && job.items.some(item => item.state === 'failed' && !item.uncertain));
    }),
    retryFailed: async (id: number) => {
      let first: SchedulerTicket | null = null;
      for (const member of membersOf(id) ?? [id]) {
        const job = jobs.get(member) ?? failedJobs.get(member);
        const ticket = await job?.retry() ?? null;
        if (ticket) { failedJobs.delete(member); first ??= ticket; }
      }
      return first;
    },
    pauseAll() {
      pausedAll = true;
      for (const job of jobs.values()) if (job.pauseable) pause(job.id);
    },
    resumeAll() {
      pausedAll = false;
      for (const job of jobs.values()) if (job.paused || job.pauseRequested) resume(job.id);
      // Resume all also clears a hold: the first task waiting for capacity starts if nothing of InFlight's is running,
      // so the person never has to restart the app to get work moving.
      pump();
      if (![...jobs.values()].some(job => job.active)) {
        const first = [...jobs.values()].filter(job => job.waitShown && !job.paused && !job.cancelled).sort((a, b) => b.priority - a.priority || a.order - b.order)[0];
        if (first) startNow(first.id);
      }
    },
    list: () => store.list(),
    subscribe: store.subscribe,
    runningResourceCount: () => ({ ...used }),
    isPausedAll: () => pausedAll,
    /** True when `signal` is the one a running batch gave its current photograph. */
    isBatchSignal: (signal?: AbortSignal | null) => Boolean(signal && batchSignals.has(signal)),
    /** Updates should come from OS-native telemetry; no manufactured percentages. */
    updateResourceSample(sample: ResourceSample | null) {
      resourceSample = sample ? { ...sample } : null;
      blockedReason = null;
      pump();
    },
    setProcessingMode(next: ProcessingMode) { mode = next; pump(); },
    /** The waiting words in the person's language (reason: cpu, memory, thermal...). */
    setWaitWords(words: (reason: string) => string) { waitWords = words; },
    resourceStatus: () => ({ active: { ...used }, measured: resourceSample !== null, mode, blockedReason }),
  };
}

const nav: Partial<Navigator & { deviceMemory?: number }> = typeof navigator === 'undefined' ? {} : navigator;
export const engineScheduler = createEngineScheduler({
  limits: limitsForDevice({ hardwareConcurrency: nav.hardwareConcurrency, deviceMemory: nav.deviceMemory,
    mobile: typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent) }),
});

/** Resolves once no work the person started is running or waiting. It listens to Tasks; it never polls. */
export function personWorkClear(scheduler: { personWorkPending(): boolean; subscribe(listener: () => void): () => void } = engineScheduler): Promise<void> {
  if (!scheduler.personWorkPending()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = scheduler.subscribe(() => { if (!scheduler.personWorkPending()) { stop(); resolve(); } });
  });
}

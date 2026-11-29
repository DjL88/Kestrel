import { assertSubjectActive } from '../core/subjectCancellation';
import { answerSubjectStep, type SubjectStepAnswer, type SubjectStepRequest } from './subjectStepsAnswer';

export type { SubjectStepRequest } from './subjectStepsAnswer';

/**
 * The subject outline's and the eye search's arithmetic, in a worker (subjectStepsWorker.ts), so it never holds the
 * interface: on the page it held it for up to 776 ms in one task under load (tests/v2-responsive-under-load.spec.ts).
 * The page still draws and reads every canvas exactly as before and hands the pixels over, so the masks and the eye
 * are the same. Where a worker cannot start, or has stopped, the same functions run on the page, as before.
 *
 * Nothing is handed over until the worker has said it is running ('ready'): a worker can be made and still never run
 * (its script blocked or missing, or no module workers in a WebView). Until then the steps wait here with their own
 * pixels, so if it never starts they are worked out on the page instead, with the same answers.
 */

type Reply = { id: number; answer?: unknown; error?: string };
/** How a step ended: its answer, or what to reject with. */
type Outcome = { answer: unknown } | { problem: unknown };
interface Step { id: number; request: SubjectStepRequest; signal?: AbortSignal; done: (outcome: Outcome) => void }

/** How long a worker may take to start before the steps waiting for it are worked out on the page. */
export const STEPS_WORKER_START_MS = 10_000;

let worker: Worker | null = null;
let ready = false;
let broken = false;
let startTimer: ReturnType<typeof setTimeout> | null = null;
let nextId = 0;
/** Steps waiting for the worker to start: not sent yet, so they still hold their pixels. */
const queued: Step[] = [];
/** Steps sent to the worker: their pixels went with them. */
const sent = new Map<number, Step>();

/** A step that cannot be finished, said for what it was doing (the eye search is not the subject outline). */
function lostMessage(request: SubjectStepRequest): string {
  return request.type === 'eye'
    ? 'The eye could not be looked for. Try again.'
    : 'The subject outline could not be worked out. Try again.';
}

/** A step worked out here, exactly as the worker would (or its AbortError, for a cancelled photo). */
function settleOnPage(step: Step) {
  try {
    assertSubjectActive(step.signal);
    step.done({ answer: answerSubjectStep(step.request) });
  } catch (problem) {
    step.done({ problem });
  }
}

function stopped(problem: string) {
  broken = true;
  ready = false;
  worker?.terminate();
  worker = null;
  if (startTimer !== null) clearTimeout(startTimer);
  startTimer = null;
  console.warn(`The subject steps worker ${problem}; the subject outline is worked out on the page instead.`);
  // Steps not sent yet still hold their pixels, so they are worked out here, with the same answers.
  for (const step of queued.splice(0)) settleOnPage(step);
  // Steps already sent took their pixels with them, so these few fail as any failed subject search does.
  for (const step of sent.values()) step.done({ problem: new Error(lostMessage(step.request)) });
  sent.clear();
}

/** The input arrays, handed to the worker rather than copied: the caller must not use them afterwards. */
function inputBuffers(request: SubjectStepRequest): ArrayBuffer[] {
  const buffers: ArrayBufferLike[] = [];
  if ('rgba' in request) buffers.push(request.rgba.buffer);
  if ('map' in request) buffers.push(request.map.buffer);
  return [...new Set(buffers)].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}

function send(target: Worker, step: Step) {
  if (step.signal?.aborted) { settleOnPage(step); return; } // a cancelled photo's step is never sent
  sent.set(step.id, step);
  try {
    target.postMessage({ request: step.request, id: step.id }, inputBuffers(step.request));
  } catch (problem) {
    // Not sent (it could not be copied): nothing was handed over, so it is worked out here.
    sent.delete(step.id);
    console.warn('A subject step could not be sent to its worker; it is worked out on the page instead.', problem);
    settleOnPage(step);
  }
}

function ensure(): Worker | null {
  if (worker || broken || typeof Worker === 'undefined') return worker;
  let started: Worker;
  try {
    started = new Worker(new URL('./subjectStepsWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    stopped('could not start');
    return null;
  }
  worker = started;
  started.onmessage = (event: MessageEvent<Reply & { type?: 'ready' | 'lost' }>) => {
    if (worker !== started) return;
    const data = event.data;
    if (data.type === 'ready') {
      ready = true;
      if (startTimer !== null) clearTimeout(startTimer);
      startTimer = null;
      for (const step of queued.splice(0)) send(started, step);
      return;
    }
    if (data.type === 'lost') { stopped('could not read a step'); return; }
    const step = sent.get(data.id);
    sent.delete(data.id);
    step?.done(data.error !== undefined ? { problem: new Error(data.error) } : { answer: data.answer });
  };
  started.onerror = (event) => {
    event.preventDefault();
    if (worker === started) stopped(ready ? 'stopped' : 'did not start');
  };
  // An answer that cannot be read here: its step is unknown, so the worker is treated as stopped.
  started.onmessageerror = () => { if (worker === started) stopped('sent an answer that could not be read'); };
  startTimer = setTimeout(() => { if (worker === started && !ready) stopped('did not start in time'); }, STEPS_WORKER_START_MS);
  return started;
}

/**
 * One step, in the worker where it can run, otherwise here. Resolves with exactly what answerSubjectStep gives, and
 * rejects with the same message when it throws (an invalid map). The request's arrays are handed over, not copied.
 * With `signal`, a step for a photo that was cancelled is never sent and rejects with an AbortError.
 */
export async function subjectStep<R extends SubjectStepRequest>(request: R, signal?: AbortSignal): Promise<SubjectStepAnswer<R>> {
  assertSubjectActive(signal);
  const target = ensure();
  if (!target) return answerSubjectStep(request);
  const outcome = await new Promise<Outcome>((resolve) => {
    const step: Step = { id: (nextId += 1), request, signal, done: resolve };
    if (ready) send(target, step);
    else queued.push(step);
  });
  if ('problem' in outcome) throw outcome.problem;
  return outcome.answer as SubjectStepAnswer<R>;
}

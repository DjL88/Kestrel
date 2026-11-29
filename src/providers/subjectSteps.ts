import { answerSubjectStep, type SubjectStepAnswer, type SubjectStepRequest } from './subjectStepsAnswer';

export type { SubjectStepRequest } from './subjectStepsAnswer';

/**
 * The subject outline's and the eye search's arithmetic, in a worker (subjectStepsWorker.ts), so it never holds the
 * interface: on the page it held it for up to 776 ms in one task under load (tests/v2-responsive-under-load.spec.ts).
 * The page still draws and reads every canvas exactly as before and hands the pixels over, so the masks and the eye
 * are the same. Where a worker cannot start (or has stopped), the same functions run on the page, as before.
 */

type Reply = { id: number; answer?: unknown; error?: string };

let worker: Worker | null = null;
let broken = false;
let nextId = 0;
const waiting = new Map<number, (reply: Reply) => void>();

function stopped(problem: string) {
  broken = true;
  worker = null;
  console.warn(`The subject steps worker ${problem}; the subject outline is worked out on the page instead.`);
}

function ensure(): Worker | null {
  if (worker || broken || typeof Worker === 'undefined') return worker;
  try {
    const started = new Worker(new URL('./subjectStepsWorker.ts', import.meta.url), { type: 'module' });
    started.onmessage = (event: MessageEvent<Reply>) => {
      const done = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      done?.(event.data);
    };
    started.onerror = (event) => {
      event.preventDefault();
      started.terminate();
      stopped('stopped');
      // Their pixels went to the worker with them, so these few fail as any failed subject search does; later ones run here.
      for (const [id, done] of waiting) done({ id, error: 'The subject outline could not be worked out. Try again.' });
      waiting.clear();
    };
    worker = started;
  } catch {
    stopped('could not start');
  }
  return worker;
}

/** The input arrays, handed to the worker rather than copied: the caller must not use them afterwards. */
function inputBuffers(request: SubjectStepRequest): ArrayBuffer[] {
  const buffers: ArrayBufferLike[] = [];
  if ('rgba' in request) buffers.push(request.rgba.buffer);
  if ('map' in request) buffers.push(request.map.buffer);
  return [...new Set(buffers)].filter((buffer): buffer is ArrayBuffer => buffer instanceof ArrayBuffer);
}

/**
 * One step, in the worker where it can run, otherwise here. Resolves with exactly what answerSubjectStep gives, and
 * rejects with the same message when it throws (an invalid map). The request's arrays are handed over, not copied.
 */
export async function subjectStep<R extends SubjectStepRequest>(request: R): Promise<SubjectStepAnswer<R>> {
  const target = ensure();
  if (!target) return answerSubjectStep(request);
  const id = (nextId += 1);
  const reply = await new Promise<Reply>((resolve) => {
    waiting.set(id, resolve);
    target.postMessage({ request, id }, inputBuffers(request));
  });
  if (reply.error !== undefined) throw new Error(reply.error);
  return reply.answer as SubjectStepAnswer<R>;
}

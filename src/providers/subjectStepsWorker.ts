/// <reference lib="webworker" />
/**
 * The subject outline's and the eye search's arithmetic, off the interface thread (started by subjectSteps.ts). Pure
 * maths from src/core, exactly what the page would work out; the page draws and reads the canvases and sends the pixels.
 * It says 'ready' as soon as it runs, and the page hands nothing over before that.
 */
import { answerSubjectStep, answerTransfer, type SubjectStepRequest } from './subjectStepsAnswer';

self.onmessage = (event: MessageEvent<{ id: number; request: SubjectStepRequest }>) => {
  const { id, request } = event.data;
  try {
    const answer = answerSubjectStep(request);
    self.postMessage({ id, answer }, answerTransfer(answer));
  } catch (problem) {
    self.postMessage({ id, error: problem instanceof Error ? problem.message : String(problem) });
  }
};
// A step that could not be read here (its id is unknown too): the page stops using this worker.
self.onmessageerror = () => self.postMessage({ type: 'lost' });
self.postMessage({ type: 'ready' });

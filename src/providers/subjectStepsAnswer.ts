import { lumaOf, type EyeCandidate } from '../core/eyeFinder';
import type { SubjectGrid } from '../core/maskTypes';
import type { SubjectAssessment } from '../core/subjectModel';
import { detailStep, outlineStep, standInMapStep } from '../core/subjectSteps';
import { eyeInCrop, type CropBox } from '../core/eyeCrop';

/**
 * What subjectSteps.ts asks its worker (subjectStepsWorker.ts) to work out, and how the answer is found: the same code
 * on either side, and the page's own fallback. Kept apart from subjectSteps.ts so the worker does not bundle the code
 * that starts it. Requests carry pixels the page has already read from its canvases, exactly as before.
 */
export type SubjectStepRequest =
  | { type: 'standInMap'; rgba: Uint8ClampedArray; size: number }
  | { type: 'outline'; map: Float32Array; size: number; w: number; h: number; maxCoverage?: number }
  | { type: 'detail'; map: Float32Array; size: number; rgba: Uint8ClampedArray; w: number; h: number }
  | { type: 'eye'; rgba: Uint8ClampedArray; width: number; height: number; grid: SubjectGrid | null; region: CropBox };

export interface SubjectStepAnswers {
  standInMap: Float32Array;
  outline: { grid: SubjectGrid; assessment: SubjectAssessment };
  detail: SubjectGrid;
  eye: { eye: EyeCandidate | null; weighted: boolean };
}

export type SubjectStepAnswer<R extends SubjectStepRequest> = SubjectStepAnswers[R['type']];

/** One step's answer, worked out here: what the worker runs, and the page's fallback. */
export function answerSubjectStep<R extends SubjectStepRequest>(request: R): SubjectStepAnswer<R> {
  switch (request.type) {
    case 'standInMap': return standInMapStep(request.rgba, request.size) as SubjectStepAnswer<R>;
    case 'outline': return outlineStep(request.map, request.size, request.w, request.h, request.maxCoverage) as SubjectStepAnswer<R>;
    case 'detail': return detailStep(request.map, request.size, request.rgba, request.w, request.h) as SubjectStepAnswer<R>;
    case 'eye': return eyeInCrop(lumaOf(request.rgba, request.width, request.height), request.width, request.height, request.grid, request.region) as SubjectStepAnswer<R>;
    default: throw new Error('Unknown subject step.');
  }
}

/** The buffers an answer can hand back without copying. */
export function answerTransfer(answer: unknown): Transferable[] {
  return answer instanceof Float32Array ? [answer.buffer] : [];
}


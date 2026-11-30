/**
 * The size of a subject's fine outline grid (SubjectDetail). Kept apart from src/core/subjectModel.ts, which also names
 * that model's file, so classical and V3 code can size an outline without reaching a model module.
 */

/** Longest side of a subject's fine outline grid. Recipes stay small; the validator allows 512. */
export const DETAIL_EDGE = 384;

/** Size of the fine outline grid for a cut-out of this many pixels: never more cells than pixels, never below 8. */
export function detailSizeFor(width: number, height: number): { w: number; h: number } {
  const scale = Math.min(1, DETAIL_EDGE / Math.max(width, height));
  return { w: Math.max(8, Math.round(width * scale)), h: Math.max(8, Math.round(height * scale)) };
}

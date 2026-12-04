/**
 * Zoom burst (effects B3): streaks out from the frame centre, as if the lens were zoomed during the exposure. The
 * centre stays sharp and the streaks lengthen toward the edges. It reuses the radial blur of the effects module
 * (src/core/effects/zoomBurst.ts) on the 16-bit picture after glow and before vignette and grain (master16.ts,
 * finishAfterToneRgb16), so the fit preview and the export use the same maths. Streak length is a share of the
 * picture's size, so a small preview and a full-size export streak alike (parity: effectsParity.test.ts).
 */
// No import of the effects module here: photoEdits imports this file, and the effects module imports photoEdits
// (through common.ts), so the pixel work lives in zoomBurstApply.ts.

/** amount: 0 (none) to 1. */
export interface ZoomBurst { amount: number }

export const validZoomBurst = (value: unknown): value is ZoomBurst => typeof value === 'object' && value !== null && !Array.isArray(value)
  && Object.keys(value).every((k) => k === 'amount')
  && typeof (value as ZoomBurst).amount === 'number' && Number.isFinite((value as ZoomBurst).amount)
  && (value as ZoomBurst).amount >= 0 && (value as ZoomBurst).amount <= 1;
export const hasZoomBurst = (value: unknown): value is ZoomBurst => validZoomBurst(value) && value.amount > 0;


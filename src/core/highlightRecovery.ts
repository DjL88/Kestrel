/**
 * When a RAW is developed with its highlights brought back (crates/kestrel-raw/src/highlight_fill.rs): the band the
 * default develop rounds to pure white is refilled from a develop that is `recoveryEv` darker, with the sensor's own
 * data. It is a develop input in the recipe (`PhotoEdit.recoveryEv`), so it is reversible, reopens identically, and the
 * export, the 100% view and the editing copy all develop the same way. Off by default: a photo is only developed this
 * way when Auto suggests it or the person pulls Highlights down hard, and Undo or Reset takes it away again.
 *
 * Pure: the engine (src/v3/engine/engine.ts) measures, asks the decoder for the offset and re-develops.
 */
import type { PhotoEdit } from './photoEdits';

/**
 * Auto suggests the recovery develop when at least this share of the default develop is pure white (every channel at
 * the top level). Calibrated on the CC0 frames in raw-samples/ (half-size develop, as the editing copy is): the three
 * Nikon Z 8 frames of the RAW gate, with blown sky, are 8.7 %, 9.5 % and 10.0 % pure white; the Sony A7 IV frame
 * 0.11 %, the Pentax K-3 III frame and the synthetic Z 8 DNG 0 %. One per cent sits well clear of both groups. Only
 * three clipped frames from one camera, so it is a starting point, not a measured optimum.
 */
export const RECOVERY_WHITE_SHARE = 0.01;
/** Below this share there is nothing worth bringing back: the decoder is not even asked for an offset. */
export const RECOVERY_ANY_WHITE = 0.0005;
/** Pulling Highlights to this or lower (the slider runs from -2 to 2) asks for the recovery develop too. */
export const RECOVERY_HIGHLIGHTS_PULL = -1;
/** The decoder's range for the offset, in EV. */
export const RECOVERY_MAX_EV = 3;
/** Top level counted as pure white: what rounds to 255 of 255 (the same rule as the Rust reports). */
const WHITE = Math.floor((65535 * 254.5) / 255);

/** The share of pixels, 0 to 1, with every channel at pure white. Sampled on a grid of at most about 250,000 points. */
export function pureWhiteShare(picture: { width: number; height: number; data: Uint16Array }): number {
  const { width, height, data } = picture;
  const pixels = width * height;
  if (pixels <= 0 || data.length < pixels * 3) return 0;
  const step = Math.max(1, Math.floor(Math.sqrt(pixels / 250_000)));
  let white = 0;
  let seen = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 3;
      seen += 1;
      if (data[i] >= WHITE && data[i + 1] >= WHITE && data[i + 2] >= WHITE) white += 1;
    }
  }
  return seen ? white / seen : 0;
}

/** The recovery a recipe asks the develop for, in EV (negative), or undefined for the default develop. */
export function recoveryEvOf(recipe: PhotoEdit | null | undefined): number | undefined {
  const ev = recipe?.recoveryEv;
  if (typeof ev !== 'number' || !Number.isFinite(ev) || ev >= 0) return undefined;
  // Thousandths, as the decoder takes it, so the same recipe always develops the same picture.
  return Math.max(-RECOVERY_MAX_EV, Math.round(ev * 1000) / 1000);
}

/** Whether two recipes need different develops. */
export const sameDevelop = (a: PhotoEdit | null | undefined, b: PhotoEdit | null | undefined) => recoveryEvOf(a) === recoveryEvOf(b);

/** Whether Auto should suggest bringing the highlights back, from the default develop's pure-white share. */
export const autoWantsRecovery = (whiteShare: number | undefined): boolean => typeof whiteShare === 'number' && whiteShare >= RECOVERY_WHITE_SHARE;

/** The recipe with the recovery develop (offset below 0), or unchanged when there is nothing to bring back. */
export function withRecovery(recipe: PhotoEdit, offset: number | null | undefined): PhotoEdit {
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset >= 0) return recipe;
  return { ...recipe, recoveryEv: Math.max(-RECOVERY_MAX_EV, Math.round(offset * 1000) / 1000) };
}

/**
 * The person's own ask: Highlights pulled to RECOVERY_HIGHLIGHTS_PULL or lower, on a recipe without the recovery
 * develop yet. Once added it stays with that step (Undo, Reset or strength 0 take it away), so letting the slider back
 * a little never flips the develop to and fro.
 */
export const pulledForRecovery = (recipe: PhotoEdit): boolean =>
  recoveryEvOf(recipe) === undefined && typeof recipe.highlights === 'number' && recipe.highlights <= RECOVERY_HIGHLIGHTS_PULL;

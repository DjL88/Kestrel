/**
 * The pure rules behind Edit's Adjust, Masks, Frame and History tabs (package P6a). No DOM; unit-tested in
 * adjustLogic.test.ts.
 *
 * - Auto's value for a slider is what Auto alone (its switched-on parts at this strength) gives, 0 when Auto did not
 *   touch it. Backspace, a double-click, a dial press and "Back to Auto" all go there, and nowhere else.
 * - Slider keys follow the standard pattern: arrows step, Shift+arrow and Page Up/Down step ten, Home is the minimum,
 *   End the maximum.
 * - Calm readouts say an amount in words instead of a number.
 * - History is a list of named steps, each with the state it left, so "go back to this step" can walk the engine's own
 *   Undo/Redo until the state matches (the engine has no history list of its own yet: see HistoryLog).
 */
import { AUTO_MASK_IDS as AUTO_MASK_ID_LIST, recipeWithParts, type AutoPartId } from '../../core/autoParts';
import { MAX_MASKS, validMasks, type Mask } from '../../core/maskTypes';
import { isRangeHelper, V3_MAX_LAYERS, type MaskBuild, type MaskRefusal } from '../../core/v3Masks';
import type { PhotoEdit } from '../../core/photoEdits';
import { DEFAULT_FRAMING, type PhotoFraming } from '../../core/photoFraming';
import { baseRect, cleanBaseFrame } from '../../core/v3Framing';
import type { V3EditState } from '../contract';
import type { SliderField, SliderSpec } from './sliders';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- Auto's values

/** What Auto alone gives for this photo now (switched-on parts at the current strength), or null before Auto ran. */
export function autoBase(edit: Pick<V3EditState, 'auto' | 'strength' | 'autoParts'>): PhotoEdit | null {
  if (!edit.auto) return null;
  const off = (edit.autoParts ?? []).filter((part) => !part.on).map((part) => part.part as AutoPartId);
  const strength = finite(edit.strength) ? edit.strength : 1;
  return recipeWithParts(edit.auto.recipe, strength, off);
}

/** A recipe field as a slider reads it: absent is 0. */
export function fieldValue(recipe: PhotoEdit | null | undefined, field: SliderField): number {
  const value = recipe ? (recipe as unknown as Record<string, unknown>)[field] : undefined;
  return finite(value) ? value : 0;
}

/** Auto's value for one slider: 0 when Auto did not touch it (or there is no Auto). */
export function autoValueOf(base: PhotoEdit | null, field: SliderField): number {
  return fieldValue(base, field);
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.004;

/** True when any slider of the group differs from Auto's value: the group shows "Changed". */
export function groupChanged(recipe: PhotoEdit | null | undefined, base: PhotoEdit | null, sliders: readonly SliderSpec[]): boolean {
  if (!recipe) return false;
  return sliders.some((spec) => !near(fieldValue(recipe, spec.field), autoValueOf(base, spec.field)));
}

/** True when the temperature in kelvin differs from Auto's (Auto never sets one: as shot). */
export function whiteBalanceChanged(recipe: PhotoEdit | null | undefined, base: PhotoEdit | null): boolean {
  if (!recipe) return false;
  const k = (edit: PhotoEdit | null | undefined) => {
    const wb = edit?.whiteBalance;
    return wb && Number.isFinite(wb.kelvin) && Number.isFinite(wb.asShotK) && Math.abs(wb.kelvin - wb.asShotK) >= 1 ? `${wb.asShotK}:${wb.kelvin}` : '';
  };
  return k(recipe) !== k(base);
}

/**
 * The one patch that puts a group back to Auto. A field Auto did not set is removed (undefined), so the recipe reads
 * exactly as Auto left it and the tab's "Changed" word goes.
 */
export function backToAutoPatch(base: PhotoEdit | null, sliders: readonly SliderSpec[]): Partial<PhotoEdit> {
  const patch: Record<string, number | undefined> = {};
  const source = (base ?? {}) as unknown as Record<string, unknown>;
  for (const spec of sliders) {
    const value = source[spec.field];
    patch[spec.field] = finite(value) ? value : undefined;
  }
  return patch as Partial<PhotoEdit>;
}

/** The patch for one slider at a value, kept inside the slider and on its step. */
export function sliderAt(spec: SliderSpec, value: number): number {
  const clamped = clamp(finite(value) ? value : 0, spec.min, spec.max);
  return Math.round(Math.round(clamped / spec.step) * spec.step * 100) / 100;
}

// ---------------------------------------------------------------- keys

/**
 * The value a key gives a slider, or null when the key is not the slider's. Arrows step (Shift ×10), Page Up/Down
 * step ten, Home is the minimum and End the maximum, Backspace and Delete go back to Auto.
 */
export function sliderKeyValue(
  key: string, shift: boolean, value: number, spec: Pick<SliderSpec, 'min' | 'max' | 'step'>, autoValue: number,
): number | null {
  const step = spec.step > 0 ? spec.step : 1;
  const move = (n: number) => clamp(Math.round((value + n * step) / step) * step, spec.min, spec.max);
  switch (key) {
    case 'ArrowRight': case 'ArrowUp': return round(move(shift ? 10 : 1));
    case 'ArrowLeft': case 'ArrowDown': return round(move(shift ? -10 : -1));
    case 'PageUp': return round(move(10));
    case 'PageDown': return round(move(-10));
    case 'Home': return spec.min;
    case 'End': return spec.max;
    case 'Backspace': case 'Delete': return clamp(autoValue, spec.min, spec.max);
    default: return null;
  }
}
const round = (v: number) => Math.round(v * 10000) / 10000;

// ---------------------------------------------------------------- calm readouts and end words

export type CalmAmount = 'none' | 'little' | 'more' | 'lot';

/** How far from 0 a value is, in words: none, a little (under a sixth of the side), more (under half), a lot. */
export function calmAmount(value: number, spec: Pick<SliderSpec, 'min' | 'max'>): CalmAmount {
  if (!finite(value) || Math.abs(value) < 0.004) return 'none';
  const side = value > 0 ? spec.max : -spec.min;
  const share = side > 0 ? Math.abs(value) / side : 1;
  return share < 1 / 6 ? 'little' : share < 0.5 ? 'more' : 'lot';
}

/** Words at each end of a slider (the phone's one wide slider says them: "Darker … Brighter"). */
export const END_WORDS: Readonly<Record<SliderField, readonly [string, string]>> = {
  exposure: ['adjEndDarker', 'adjEndBrighter'],
  contrast: ['adjEndFlatter', 'adjEndPunchier'],
  highlights: ['adjEndDarker', 'adjEndBrighter'],
  shadows: ['adjEndDarker', 'adjEndBrighter'],
  whites: ['adjEndDarker', 'adjEndBrighter'],
  blacks: ['adjEndDarker', 'adjEndBrighter'],
  warmth: ['adjEndCooler', 'adjEndWarmer'],
  tint: ['adjEndGreener', 'adjEndPinker'],
  vibrance: ['adjEndDuller', 'adjEndRicher'],
  colour: ['adjEndDuller', 'adjEndRicher'],
  denoiseOwn: ['adjEndNone', 'adjEndSmoother'],
  texture: ['adjEndSofter', 'adjEndCrisper'],
  clarity: ['adjEndSofter', 'adjEndCrisper'],
  sharpen: ['adjEndNone', 'adjEndSharper'],
};

/** The end word for the side a value is on (or null at 0). */
export function sideWord(field: SliderField, value: number): string | null {
  if (!finite(value) || Math.abs(value) < 0.004) return null;
  return END_WORDS[field][value > 0 ? 1 : 0];
}

// ---------------------------------------------------------------- frame

export type RatioChoice = 'shot' | 'free' | 'r45' | 'r11' | 'r32' | 'r169';
export const RATIO_CHOICES: readonly RatioChoice[] = ['shot', 'free', 'r45', 'r11', 'r32', 'r169'];

/**
 * The width/height a ratio chip asks for on a picture of this upright shape. 4:5 is always upright (the social shape);
 * 3:2 and 16:9 follow the picture (2:3 and 9:16 on an upright photo). As shot and Free return null.
 */
export function ratioFor(choice: RatioChoice, uprightWidth: number, uprightHeight: number): number | null {
  const tall = uprightHeight > uprightWidth;
  switch (choice) {
    case 'r45': return 4 / 5;
    case 'r11': return 1;
    case 'r32': return tall ? 2 / 3 : 3 / 2;
    case 'r169': return tall ? 9 / 16 : 16 / 9;
    default: return null;
  }
}

/** Which chip a frame shows as chosen. */
export function ratioChoiceOf(framing: PhotoFraming | null | undefined, uprightWidth: number, uprightHeight: number): RatioChoice {
  if (!framing || framing.ratio === null) return 'shot';
  for (const choice of ['r45', 'r11', 'r32', 'r169'] as const) {
    const ratio = ratioFor(choice, uprightWidth, uprightHeight);
    if (ratio !== null && Math.abs(ratio - framing.ratio) < 1e-3 && !framing.free) return choice;
  }
  return 'free';
}

/** A quarter turn of the base frame (clockwise 1, anticlockwise -1). The crop goes back to the whole picture. */
export function turnFrame(framing: PhotoFraming, direction: 1 | -1): PhotoFraming {
  const turns = (((framing.turns + direction) % 4) + 4) % 4;
  return { ratio: null, turns, straighten: framing.straighten, ...(framing.perspective ? { perspective: framing.perspective } : {}), x: 0.5, y: 0.5 };
}

/**
 * Where a rectangle on the upright picture (after the frame's quarter turns) sits on the picture as stored, so the
 * frame can be drawn over the unturned photo on screen.
 */
export function uprightToStored(rect: { x0: number; y0: number; x1: number; y1: number }, turns: number): { x0: number; y0: number; x1: number; y1: number } {
  const t = ((turns % 4) + 4) % 4;
  // A point (u, v) on the upright picture comes from (x, y) on the stored one: turns of 90° clockwise.
  const back = (u: number, v: number): [number, number] => (t === 0 ? [u, v] : t === 1 ? [v, 1 - u] : t === 2 ? [1 - u, 1 - v] : [1 - v, u]);
  const [ax, ay] = back(rect.x0, rect.y0);
  const [bx, by] = back(rect.x1, rect.y1);
  return { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) };
}

// ---------------------------------------------------------------- similar area: a selection to a stored grid

/** A selection from `selectSimilar` (structural, so this module does not import the selection code). */
export interface SelectionLike { mask: { w: number; h: number; data: ArrayLike<number>; soft?: ArrayLike<number> }; share: number; refused: null | 'spreads' }

/** Cells on the long edge of a stored Similar area grid. */
export const SIMILAR_GRID_EDGE = 128;

function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * A selection as the `{ w, h, data }` grid a subject-kind mask stores (base64 of 0..255 cells), averaged down to at
 * most SIMILAR_GRID_EDGE cells on its long edge. The soft edge is used where there is one.
 */
export function selectionToGrid(selection: SelectionLike, edge = SIMILAR_GRID_EDGE): { mask: { w: number; h: number; data: string }; share: number; refused: null | 'spreads' } {
  const { w, h, data, soft } = selection.mask;
  const scale = Math.min(1, edge / Math.max(1, w, h));
  const gw = Math.max(1, Math.round(w * scale)), gh = Math.max(1, Math.round(h * scale));
  const sum = new Float64Array(gw * gh), count = new Float64Array(gw * gh);
  for (let y = 0; y < h; y += 1) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / h));
    for (let x = 0; x < w; x += 1) {
      const gx = Math.min(gw - 1, Math.floor((x * gw) / w));
      const i = y * w + x;
      const value = soft && soft.length === w * h ? Number(soft[i]) : Number(data[i]) > 0 ? 255 : 0;
      sum[gy * gw + gx] += value;
      count[gy * gw + gx] += 1;
    }
  }
  const cells = new Uint8Array(gw * gh);
  for (let i = 0; i < cells.length; i += 1) cells[i] = count[i] ? Math.round(sum[i] / count[i]) : 0;
  return { mask: { w: gw, h: gh, data: base64(cells) }, share: selection.share, refused: selection.refused };
}

// ---------------------------------------------------------------- the person's own areas

const AUTO_MASK_IDS = new Set(AUTO_MASK_ID_LIST);

/** The areas the person made (Auto's masks, shown on the Auto tab, and brightness helpers left out). */
export function userLayers(masks: readonly Mask[] | undefined): Mask[] {
  return (masks ?? []).filter((mask) => !isRangeHelper(mask) && !AUTO_MASK_IDS.has(mask.id));
}

/** Add a built area: refused at six of the person's own, or past the recipe's limit; never half-valid. */
export function addUserLayer(masks: readonly Mask[], build: MaskBuild): { ok: true; masks: Mask[] } | { ok: false; reason: MaskRefusal } {
  if (!build.ok) return build;
  if (userLayers(masks).length >= V3_MAX_LAYERS || masks.length >= MAX_MASKS) return { ok: false, reason: 'full' };
  if (masks.some((mask) => mask.id === build.mask.id)) return { ok: false, reason: 'invalid' };
  const next = [...masks, build.mask];
  return validMasks(next) ? { ok: true, masks: next } : { ok: false, reason: 'invalid' };
}

// ---------------------------------------------------------------- brush

/** The pen's pressure as the brush hook reports it (its size scaled 0.35..1.6 of the set size), back to 0..1. */
export function pressureFromFeel(feltSize: number, setSize: number): number {
  if (!(setSize > 0) || !finite(feltSize)) return 0.5;
  return clamp((feltSize / setSize - 0.35) / (1.6 - 0.35), 0, 1);
}

// ---------------------------------------------------------------- history

/** What a step left behind: enough to tell two states apart, and the same for the same state. */
export function editSignature(edit: Pick<V3EditState, 'recipe' | 'strength' | 'framing' | 'autoParts'>): string {
  return JSON.stringify([edit.recipe ?? null, Math.round((finite(edit.strength) ? edit.strength : 1) * 1000), edit.framing ?? null,
    (edit.autoParts ?? []).filter((p) => !p.on).map((p) => p.part).sort()]);
}

export interface HistoryEntry { label: string; signature: string }

/**
 * The named steps of each photo, newest last, starting with how the photo opened. A new step after going back drops
 * the steps that were ahead (as Undo does). The position is the newest entry whose state matches the photo now, or -1
 * when the photo is in a state no named step left (a change from elsewhere).
 */
export class HistoryLog {
  private readonly lists = new Map<string, HistoryEntry[]>();

  entries(id: string): readonly HistoryEntry[] { return this.lists.get(id) ?? []; }

  /** The first state seen for a photo, named (e.g. "Opened"). Ignored once the photo has entries. */
  start(id: string, label: string, signature: string): void {
    if (!this.lists.has(id)) this.lists.set(id, [{ label, signature }]);
  }

  /** A step made, with the state before it (to place it) and after it. A step that changed nothing is not listed. */
  record(id: string, label: string, before: string, after: string): void {
    if (before === after) return;
    const list = this.lists.get(id) ?? [{ label: '', signature: before }];
    const at = this.position(id, before, list);
    const kept = at >= 0 ? list.slice(0, at + 1) : [...list, { label: '', signature: before }];
    kept.push({ label, signature: after });
    this.lists.set(id, kept.slice(-100));
  }

  position(id: string, signature: string, list = this.lists.get(id) ?? []): number {
    for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].signature === signature) return i;
    return -1;
  }
}

/** Which way to walk from the state now to a listed step: 'undo', 'redo', or null when there already. */
export function walkDirection(now: number, target: number): 'undo' | 'redo' | null {
  if (now === target) return null;
  return now < 0 || target < now ? 'undo' : 'redo';
}

/**
 * The saved base frame as a rectangle on the stored (unturned) picture, 0..1, for the Edit canvas outside the Frame tab;
 * null when there is no frame, it is the whole photo, or the size is unknown. Without it a frame saved with Done changed
 * the recipe and the export but the canvas kept showing the whole photo, so the crop looked unsaved (owner, 4 Dec 2026).
 */
export function savedFrameRect(framing: PhotoFraming | null | undefined, width: number, height: number): { x0: number; y0: number; x1: number; y1: number; straighten: number } | null {
  if (!framing || !(width > 0) || !(height > 0)) return null;
  const clean = cleanBaseFrame(framing);
  if (JSON.stringify(clean) === JSON.stringify(cleanBaseFrame(DEFAULT_FRAMING))) return null;
  const rect = uprightToStored(baseRect(width, height, clean), clean.turns);
  return { ...rect, straighten: clean.turns % 2 ? 0 : clean.straighten };
}

/**
 * Settings › "Learn my style from my library": the one-off, opt-in calibration from the person's RAW files and the
 * finished JPEGs they made from them (src/core/styleCalibration.ts). Everything runs on this device; files are only
 * read. Nothing runs until the person has seen how many pairs were found and pressed Start.
 *
 * This file holds the pure parts (pairing, the run loop with its steps passed in, the summary model) and a small
 * in-memory store, so a run started in Settings keeps going (as a Jobs item) when Settings closes. The browser steps
 * (develop, decode, EXIF) are in styleLearnSteps.ts.
 */
import {
  aggregate, fitPair, isFit, parsePairSamples, priorSamples, STYLE_SAMPLES_SCHEMA,
  type Calibration, type LeftOutReason, type PairFit, type StylePairSamples,
} from '../../core/styleCalibration';
import { crossCheck, mapLrPhoto, preferCatalogue, readLrcatLines, type CrossCheck, type LrMapped } from '../../core/lrcatStyleMap';
import { removePriors, seedPriors, priorPhotos, type EditStyle } from '../../core/editStyle';
import type { PhotoEdit } from '../../core/photoEdits';

const RAW_EXT = /\.(nef|nrw|cr2|cr3|crw|arw|srf|sr2|raf|orf|rw2|pef|dng|3fr|iiq|rwl|srw|x3f|erf|kdc|mrw|mos)$/i;
const JPEG_EXT = /\.(jpe?g)$/i;

/** A chosen file and where it sits in the chosen folders ("Trip/DSC_0001.NEF"). */
export interface LibraryFile<F = File> { file: F; path: string }

/** Capture facts for pairing across folders (model + DateTimeOriginal + sub-seconds), when they could be read. */
export interface CaptureFacts { model?: string; time?: string; subSec?: string }

export interface FoundPair<F = File> { raw: LibraryFile<F>; final: LibraryFile<F>; by: 'same-folder' | 'capture-time' }

const folderOf = (path: string) => path.replace(/\\/g, '/').split('/').slice(0, -1).join('/').toLowerCase();
const stemOf = (path: string) => (path.replace(/\\/g, '/').split('/').pop() ?? '').replace(/\.[^.]+$/, '').toLowerCase();
const captureKey = (f?: CaptureFacts) => (f?.model && f.time && f.subSec ? `${f.model.trim().toLowerCase()}|${f.time.trim()}|${f.subSec.trim()}` : null);

/**
 * Pair RAWs with finished JPEGs, the desktop tool's way (camera_profile/pairs.rs): same folder and base name ignoring
 * case first; then, across folders, the same model, capture time and sub-seconds when exactly one JPEG matches.
 */
export function pairLibrary<F>(files: readonly LibraryFile<F>[], facts: ReadonlyMap<string, CaptureFacts> = new Map()) {
  const raws = files.filter((f) => RAW_EXT.test(f.path)).sort((a, b) => a.path.localeCompare(b.path));
  const jpegs = files.filter((f) => JPEG_EXT.test(f.path)).sort((a, b) => a.path.localeCompare(b.path));
  const byName = new Map<string, LibraryFile<F>[]>();
  for (const j of jpegs) {
    const key = `${folderOf(j.path)}|${stemOf(j.path)}`;
    byName.set(key, [...(byName.get(key) ?? []), j]);
  }
  const used = new Set<LibraryFile<F>>();
  const pairs: FoundPair<F>[] = [];
  const left: LibraryFile<F>[] = [];
  for (const raw of raws) {
    const hit = (byName.get(`${folderOf(raw.path)}|${stemOf(raw.path)}`) ?? []).find((j) => !used.has(j));
    if (hit) { used.add(hit); pairs.push({ raw, final: hit, by: 'same-folder' }); } else left.push(raw);
  }
  const byTime = new Map<string, LibraryFile<F>[]>();
  for (const j of jpegs) {
    const key = used.has(j) ? null : captureKey(facts.get(j.path));
    if (key) byTime.set(key, [...(byTime.get(key) ?? []), j]);
  }
  const unpaired: LibraryFile<F>[] = [];
  for (const raw of left) {
    const key = captureKey(facts.get(raw.path));
    const candidates = key ? byTime.get(key) ?? [] : [];
    if (candidates.length === 1 && !used.has(candidates[0])) {
      used.add(candidates[0]);
      pairs.push({ raw, final: candidates[0], by: 'capture-time' });
    } else unpaired.push(raw);
  }
  return { pairs, unpaired, rawCount: raws.length, jpegCount: jpegs.length };
}

/** An opaque id for a pair (FNV-1a of the lower-cased paths and the RAW's size): for resuming, never shown or sent. */
export function pairId(rawPath: string, finalPath: string, rawSize: number): string {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(`style|${rawPath.toLowerCase()}|${finalPath.toLowerCase()}|${rawSize}`)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** What one pair gives the run: its samples and Auto's own suggestion for its neutral develop, or a reason. */
export type PairOutcome =
  | { samples: StylePairSamples; auto: Partial<PhotoEdit> | null }
  | { reason: 'camera-original' | 'unreadable' };

export type RunLeftOut = LeftOutReason | 'camera-original' | 'unreadable';

export interface StyleResult {
  calibration: Calibration;
  leftOut: Partial<Record<RunLeftOut, number>>;
  fits: PairFit[];
  /** Auto's suggestion per pair id, for seeding the personal style. */
  autos: Record<string, Partial<PhotoEdit>>;
  catalogue: { matched: number; agreeing: string[] } | null;
  stopped: boolean;
}

/**
 * Run the calibration over `count` pairs. `step(i)` does the device work for pair i (develop, decode, align, sample,
 * Auto); this loop fits, counts and reports, yielding between pairs so the page stays responsive. Stops after the
 * current pair when `signal` aborts, and keeps what it learnt so far.
 */
export async function runCalibration(
  count: number,
  step: (index: number) => Promise<PairOutcome>,
  report: (done: number, total: number) => void,
  signal: AbortSignal,
  catalogue: ReadonlyMap<string, LrMapped> | null = null,
  stemOfPair: (index: number) => string = () => '',
): Promise<StyleResult> {
  const results: ReturnType<typeof fitPair>[] = [];
  const extra: Partial<Record<RunLeftOut, number>> = {};
  const autos: Record<string, Partial<PhotoEdit>> = {};
  const stems = new Map<string, string>();
  let stopped = false;
  for (let i = 0; i < count; i += 1) {
    if (signal.aborted) { stopped = true; break; }
    let outcome: PairOutcome;
    try { outcome = await step(i); } catch { outcome = { reason: 'unreadable' }; }
    if ('reason' in outcome) extra[outcome.reason] = (extra[outcome.reason] ?? 0) + 1;
    else {
      const fit = fitPair(outcome.samples);
      results.push(fit);
      if (isFit(fit)) {
        if (outcome.auto) autos[fit.id] = outcome.auto;
        stems.set(fit.id, stemOfPair(i));
      }
    }
    report(i + 1, count);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  let fits = results.filter(isFit);
  let catalogueNote: StyleResult['catalogue'] = null;
  if (catalogue && catalogue.size) {
    const both = fits.flatMap((fit) => {
      const c = catalogue.get(stems.get(fit.id) ?? '');
      return c ? [{ fit, c }] : [];
    });
    const checks: CrossCheck[] = crossCheck(both.map(({ fit, c }) => ({ catalogue: c.values, pixels: fit.recipe })));
    const byId = new Map(both.map(({ fit, c }) => [fit.id, c]));
    fits = fits.map((fit) => (byId.has(fit.id) ? { ...fit, recipe: preferCatalogue(byId.get(fit.id)!.values, fit.recipe, checks) } : fit));
    catalogueNote = { matched: both.length, agreeing: checks.filter((c) => c.agrees).map((c) => c.key) };
  }
  const calibration = aggregate([...fits, ...results.filter((r) => !isFit(r))], count);
  const leftOut: StyleResult['leftOut'] = { ...calibration.leftOut, ...extra };
  return { calibration, leftOut, fits, autos, catalogue: catalogueNote, stopped };
}

/** Read the desktop tool's style-samples.json: every pair parsed strictly; malformed ones are counted. */
export function readSamplesFile(text: string): { pairs: StylePairSamples[]; malformed: number } | null {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== 'object' || (data as { schema?: unknown }).schema !== STYLE_SAMPLES_SCHEMA) return null;
  const list = (data as { pairs?: unknown }).pairs;
  if (!Array.isArray(list)) return null;
  const pairs: StylePairSamples[] = [];
  let malformed = 0;
  for (const item of list) {
    const p = parsePairSamples(item);
    if (p) pairs.push(p); else malformed += 1;
  }
  return { pairs, malformed };
}

/** Lightroom settings (read_lrcat.py JSON lines) by the photo's lower-case base name, for matching to pairs. */
export function catalogueByStem(text: string): { byStem: Map<string, LrMapped>; photos: number } {
  const { photos } = readLrcatLines(text);
  const byStem = new Map<string, LrMapped>();
  for (const photo of photos) {
    const mapped = mapLrPhoto(photo);
    if (!('values' in mapped) || !photo.file) continue;
    byStem.set(stemOf(photo.file), mapped);
  }
  return { byStem, photos: photos.length };
}

/** Apply: the fitted pairs become the personal style's starting examples (priors), replacing any earlier ones. */
export function applyResult(style: EditStyle, result: StyleResult, at = Date.now()): EditStyle {
  return seedPriors(style, priorSamples(result.fits, (fit) => result.autos[fit.id] ?? null, at));
}

export { removePriors, priorPhotos };

// ---------------------------------------------------------------- a tiny store, so a run outlives the Settings sheet

export type StylePhase =
  | { kind: 'idle' }
  | { kind: 'found'; pairs: number; cameras: number; unpaired: number; source: 'folders' | 'scan' }
  | { kind: 'running'; jobId: string | null }
  | { kind: 'done'; result: StyleResult }
  | { kind: 'applied'; photos: number };

let phase: StylePhase = { kind: 'idle' };
const listeners = new Set<() => void>();
export const stylePhase = () => phase;
export function setStylePhase(next: StylePhase): void {
  phase = next;
  for (const listener of listeners) listener();
}
export function subscribeStylePhase(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

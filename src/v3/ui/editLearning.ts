/**
 * Watches the engine and keeps the edit history (editHistory.ts) for every photo opened in Edit whose edit started from
 * Auto: a record is written a few seconds after the last change (latest wins), when Edit is left, and when the page
 * goes. The person's style is learnt by the ONE personal model shared with V2 and the library calibration
 * (src/core/editStyle.ts, stored under `kestrel.edit-style.v1`), here per camera and subject kind: each photo teaches
 * it once, when the person moves on. When "Learn from my edits" is on and the model has a leaning for this camera, the
 * first time a photo is opened its Auto result is leaned: one named, undoable step ("Tuned to your edits"), shown on the
 * Auto tab with a Reset. Never applied to originals; a photo already tuned, reset or changed is never tuned again.
 */
import { version as appVersion } from '../../../package.json';
import { cameraLabel, editRecord, normaliseCamera, untouchedAuto, type SliderValues } from '../../core/editLearning';
import { learnedLeanings, leanProposal, recordOutcome, styleCameraKey, type Leaning, type StyleKey } from '../../core/editStyle';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { loadEditStyle, saveEditStyle } from '../../v2/engineClient/editStyleStore';
import type { V3Engine, V3Photo } from '../contract';
import { historyEntry, historyKey, historyReady, historyRecords, learningSwitches, loadHistory, putRecord } from './editHistory';
import { namedStep } from './historyStore';
import { queueShare } from './editLearningShare';
import { offParts } from './autoLines';
import { T } from './text';

/** Write a record this long after the photo's last change. */
export const RECORD_IDLE_MS = 4000;

/** The photo's identity on this device: file name, size, capture time and copy number, hashed (the name never leaves this file). */
export const photoHistoryKey = (photo: Pick<V3Photo, 'name' | 'size' | 'exif' | 'copyNumber'>) =>
  historyKey(`${photo.name}|${photo.size}|${photo.exif.takenAt ?? ''}|${photo.copyNumber ?? 1}`);

/** What tuning did to one photo: each leaned slider's change (added on top of Auto), and how many examples it rests on. */
interface Tuned { delta: Partial<Record<StyleKey, number>>; examples: number; camera: string; leanings: Leaning[] }

const seen = new Set<string>();
const checked = new Set<string>();
const tuned = new Map<string, Tuned>();
const reset = new Set<string>();
const taught = new Set<string>();
let lastSeen: string | null = null;
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const listeners = new Set<() => void>();
let current: V3Engine | null = null;

const edited = (photo: V3Photo) => !!photo.edit.auto && !!photo.edit.recipe && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');

function photoById(id: string): V3Photo | null {
  return current?.snapshot().photos.find((p) => p.id === id) ?? null;
}

/**
 * The tuning shown on the Auto tab for this photo, or null (none, undone, or reset). After the app reopens, the tuning
 * kept in the photo's record is shown without the count (`samples` 0): the tuned values are still in its recipe.
 */
export function tuningFor(photo: V3Photo): { samples: number; camera: string; patch: SliderValues } | null {
  if (!photo.edit.auto || untouchedAuto(photo.edit.recipe, photo.edit.auto.recipe)) return null;
  const t = tuned.get(photo.id);
  if (t) return { samples: t.examples, camera: t.camera, patch: t.delta as SliderValues };
  if (reset.has(photo.id)) return null;
  const kept = historyEntry(photoHistoryKey(photo))?.record;
  return kept?.tuning ? { samples: 0, camera: cameraLabel(kept.camera) ?? '', patch: kept.tuning } : null;
}

let tuneVersion = 0;
export const tuningVersion = () => tuneVersion;
export function subscribeTuning(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const told = () => { tuneVersion += 1; for (const l of listeners) l(); };

function writeRecord(photo: V3Photo) {
  const auto = photo.edit.auto;
  if (!auto || !photo.edit.recipe) return;
  const key = photoHistoryKey(photo);
  const t = tuned.get(photo.id);
  const untouched = untouchedAuto(photo.edit.recipe, auto.recipe);
  const earlier = reset.has(photo.id) || untouched ? null : historyEntry(key)?.record.tuning ?? null;
  const parts = offParts(photo.edit.autoParts);
  const record = editRecord({
    autoRecipe: auto.recipe, finalRecipe: photo.edit.recipe, strength: photo.edit.strength,
    allPartsOff: parts.length >= 8,
    exif: photo.exif, subjectKind: photo.found?.kind ?? null, labels: photo.found?.labels ?? null,
    tuning: t ? (untouched ? null : t.delta as SliderValues) : earlier, appVersion, nowMs: Date.now(),
  });
  const entry = putRecord(key, record);
  queueShare(entry.key);
}

function schedule(photo: V3Photo, delay = RECORD_IDLE_MS) {
  const id = photo.id;
  const pending = timers.get(id);
  if (pending) clearTimeout(pending);
  timers.set(id, setTimeout(() => {
    timers.delete(id);
    const now = photoById(id);
    if (now && edited(now)) writeRecord(now);
  }, delay));
}

/** First look at a photo in Edit: tune it once if the person's history says so. */
function maybeTune(engine: V3Engine, photo: V3Photo) {
  // Before the stored history is read, a photo tuned in an earlier session would look new: wait for it.
  if (checked.has(photo.id) || !edited(photo) || !historyReady()) return;
  checked.add(photo.id);
  if (!learningSwitches().learnFromEdits || photo.edit.status !== 'ready') return;
  const key = photoHistoryKey(photo);
  if (historyEntry(key)) return; // seen before (tuned, reset or edited): never tuned again
  const auto = photo.edit.auto!;
  if (Math.abs(photo.edit.strength - 1) > 0.004 || !untouchedAuto(photo.edit.recipe, auto.recipe)) return;
  const camera = normaliseCamera(photo.exif.make, photo.exif.model);
  if (!camera) return;
  const leanings = learnedLeanings(loadEditStyle(), { camera: styleCameraKey(camera.make, camera.model), kind: photo.found?.kind ?? null });
  if (!leanings.length) return;
  const recipe = photo.edit.recipe!;
  const { edit, applied } = leanProposal(DEFAULT_EDIT, recipe, leanings);
  if (!applied.length) return;
  const patch: Partial<PhotoEdit> = {};
  const delta: Tuned['delta'] = {};
  for (const leaning of applied) {
    const next = (edit as unknown as Record<string, number>)[leaning.key];
    (patch as Record<string, number>)[leaning.key] = next;
    delta[leaning.key] = Math.round((next - num(recipe, leaning.key)) * 1000) / 1000;
  }
  namedStep(engine, photo.id, T.learnTunedStep, () => engine.updateRecipe(photo.id, patch));
  tuned.set(photo.id, { delta, examples: Math.max(...applied.map((l) => l.examples)), camera: cameraLabel(camera) ?? '', leanings: applied });
  writeRecord(photoById(photo.id) ?? photo);
  told();
}

const num = (edit: Partial<PhotoEdit> | null | undefined, key: string) => {
  const value = (edit as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
};

/**
 * The person moved on from a photo (another photo, leaving Edit, the page going): it teaches the shared style model
 * once — how much of Auto's change they kept, per slider, for this camera and subject kind.
 */
function teachStyle(photo: V3Photo) {
  if (taught.has(photo.id) || !edited(photo)) return;
  taught.add(photo.id);
  const auto = photo.edit.auto!.recipe;
  const camera = normaliseCamera(photo.exif.make, photo.exif.model);
  const t = tuned.get(photo.id);
  const multipliers = Object.fromEntries((t?.leanings ?? []).map((l) => [l.key, l.multiplier]));
  const shown = t ? { ...auto, ...Object.fromEntries(Object.entries(t.delta).map(([k, d]) => [k, num(auto, k) + (d ?? 0)])) } as PhotoEdit : auto;
  saveEditStyle(recordOutcome(loadEditStyle(), {
    base: DEFAULT_EDIT, applied: shown, final: photo.edit.recipe!, multipliers, at: Date.now(),
    ...(camera ? { camera: styleCameraKey(camera.make, camera.model) } : {}), ...(photo.found?.kind ? { kind: photo.found.kind } : {}),
  }));
}

/** The photo on screen in Edit (null when none). */
export function noteEditSeen(id: string | null) {
  if (lastSeen && lastSeen !== id) { const before = photoById(lastSeen); if (before) teachStyle(before); }
  lastSeen = id;
  if (!id || !current) return;
  seen.add(id);
  void loadHistory().then(() => {
    const photo = photoById(id);
    if (photo && current) maybeTune(current, photo);
  });
}

/** Reset on the Auto tab: take the tuning back off (one undoable step); this photo is not tuned again. */
export function resetTuning(engine: V3Engine, photo: V3Photo) {
  const t = tuningFor(photo);
  if (!t) return;
  const patch: Record<string, number> = {};
  for (const [key, delta] of Object.entries(t.patch)) if (typeof delta === 'number' && delta !== 0) patch[key] = Math.round((num(photo.edit.recipe, key) - delta) * 1000) / 1000;
  if (Object.keys(patch).length) namedStep(engine, photo.id, T.learnResetStep, () => engine.updateRecipe(photo.id, patch as Partial<PhotoEdit>));
  tuned.delete(photo.id);
  reset.add(photo.id);
  const now = photoById(photo.id);
  if (now) writeRecord(now);
  told();
}

/** Write every record waiting on its idle timer now (leaving Edit, the page going). */
export function flushEditLearning(leaving = false) {
  if (leaving && lastSeen) { const photo = photoById(lastSeen); if (photo) teachStyle(photo); lastSeen = null; }
  for (const [id, timer] of timers) {
    clearTimeout(timer);
    const photo = photoById(id);
    if (photo && edited(photo)) writeRecord(photo);
  }
  timers.clear();
}

/** Start watching an engine; returns a stop function. */
export function startEditLearning(engine: V3Engine): () => void {
  current = engine;
  void loadHistory();
  let last = new Map<string, unknown>();
  const onChange = () => {
    const next = new Map<string, unknown>();
    for (const photo of engine.snapshot().photos) {
      if (!seen.has(photo.id) || !edited(photo)) continue;
      const signature = photo.edit.recipe;
      next.set(photo.id, signature);
      if (last.get(photo.id) !== signature) {
        if (!checked.has(photo.id)) maybeTune(engine, photo);
        schedule(photo);
      }
    }
    last = next;
  };
  const stop = engine.subscribe(onChange);
  const leave = () => flushEditLearning(true);
  window.addEventListener('pagehide', leave);
  return () => {
    stop();
    window.removeEventListener('pagehide', leave);
    flushEditLearning(true);
    if (current === engine) current = null;
  };
}

/** For tests. */
export function resetEditLearningForTests() { seen.clear(); checked.clear(); tuned.clear(); reset.clear(); taught.clear(); lastSeen = null; for (const t of timers.values()) clearTimeout(t); timers.clear(); current = null; }

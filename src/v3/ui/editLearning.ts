/**
 * Watches the engine and keeps the edit history (editHistory.ts) for every photo opened in Edit whose edit started from
 * Auto: a record is written a few seconds after the last change (latest wins), when Edit is left, and when the page
 * goes. When "Learn from my edits" is on and this person has corrected Auto consistently on this camera, the first time
 * a photo is opened its Auto result gets their own correction on top: one named, undoable step ("Tuned to your edits"),
 * shown on the Auto tab with a Reset. Never applied to originals; a photo already tuned, reset or changed is never tuned again.
 */
import { version as appVersion } from '../../../package.json';
import {
  biasPatch, cameraLabel, editRecord, normaliseCamera, personalAutoBias, untouchedAuto, type PersonalBias, type SliderValues,
} from '../../core/editLearning';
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

interface Tuned { bias: PersonalBias; patch: SliderValues }

const seen = new Set<string>();
const checked = new Set<string>();
const tuned = new Map<string, Tuned>();
const reset = new Set<string>();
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
  if (t) return { samples: t.bias.samples, camera: cameraLabel(t.bias.camera) ?? '', patch: t.patch };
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
    tuning: t ? (untouched ? null : t.patch) : earlier, appVersion, nowMs: Date.now(),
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
  const bias = personalAutoBias(historyRecords(key), normaliseCamera(photo.exif.make, photo.exif.model), photo.found?.kind ?? null);
  if (!bias) return;
  const patch = biasPatch(photo.edit.recipe, bias.sliders);
  if (!Object.keys(patch).length) return;
  namedStep(engine, photo.id, T.learnTunedStep, () => engine.updateRecipe(photo.id, patch));
  tuned.set(photo.id, { bias, patch: bias.sliders });
  writeRecord(photoById(photo.id) ?? photo);
  told();
}

/** The photo on screen in Edit (null when none). */
export function noteEditSeen(id: string | null) {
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
  const patch = biasPatch(photo.edit.recipe, t.patch, -1);
  if (Object.keys(patch).length) namedStep(engine, photo.id, T.learnResetStep, () => engine.updateRecipe(photo.id, patch));
  tuned.delete(photo.id);
  reset.add(photo.id);
  const now = photoById(photo.id);
  if (now) writeRecord(now);
  told();
}

/** Write every record waiting on its idle timer now (leaving Edit, the page going). */
export function flushEditLearning() {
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
  const leave = () => flushEditLearning();
  window.addEventListener('pagehide', leave);
  return () => {
    stop();
    window.removeEventListener('pagehide', leave);
    flushEditLearning();
    if (current === engine) current = null;
  };
}

/** For tests. */
export function resetEditLearningForTests() { seen.clear(); checked.clear(); tuned.clear(); reset.clear(); for (const t of timers.values()) clearTimeout(t); timers.clear(); current = null; }

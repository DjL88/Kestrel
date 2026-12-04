/**
 * Changing several photos at once (owner, 1 Dec 2026: "apply corrections in bulk, e.g. type of aircraft, along with
 * applying edits in bulk if wanted"):
 * - Set subject…: one name on every selected photo, marked as the person's own (sure; a later model run never
 *   overwrites it);
 * - Apply edits to selected…: the shown photo's edits copied to the selection, only the parts the person ticks
 *   (engine.copyEditTo, reused from Copy to similar).
 * Each batch is ONE Undo step (its receipt in Jobs has Undo) and leaves a receipt in Jobs saying what changed. Undoing
 * a batch steps back only the photos still as the batch left them (same name, same edits), so a later change of the person's is never
 * thrown away. Pure apart from the small registry of undo steps here.
 */
import { addCollection, addKeywords, cleanCollection, parseKeywords } from '../../core/keywordsCollections';
import type { V3Engine, V3Photo } from '../contract';
import { cleanSubjectName, subjectNameBatch } from '../../core/subjectName';
import type { EditPart } from '../engine/editParts';
import { editSignature } from './adjustLogic';
import { personNameOf } from './subjectNames';
import { T, say, type TextKey } from './text';

type BulkEngine = Pick<V3Engine, 'snapshot' | 'setSubjectNames' | 'copyEditTo' | 'undo' | 'startTask'> & Partial<Pick<V3Engine, 'setTags'>>;

/** `undo` returns how many photos went back, or null when it cannot be done just now (the step stays on offer). */
interface UndoStep { undo: () => number | null; done: boolean; undoneWords?: string }
const steps = new Map<string, UndoStep>();
const listeners = new Set<() => void>();
let version = 0;
const told = () => { version += 1; for (const listener of listeners) listener(); };
export const bulkVersion = () => version;
export function subscribeBulk(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** True while this receipt's batch can still be undone. */
export const canUndoBatch = (jobId: string): boolean => steps.get(jobId)?.done === false;
export const batchUndone = (jobId: string): boolean => steps.get(jobId)?.done === true;

/**
 * Undo a whole batch in one step; returns how many photos went back (0 when it was already undone), or null when it
 * cannot be undone just now (it stays on offer).
 */
export function undoBatch(jobId: string): number | null {
  const step = steps.get(jobId);
  if (!step || step.done) return 0;
  const count = step.undo();
  if (count === null) return null;
  step.done = true;
  told();
  return count;
}

/** What an undone receipt says instead of the batch words, when its job gave its own ("The panorama was taken out…"). */
export const undoneWordsOf = (jobId: string): string | null => steps.get(jobId)?.undoneWords ?? null;

/**
 * Offer one Undo on a job's receipt for work that was not a batch of changes (a photo made from several): the same
 * button, the same one step. `undoneWords` is what the receipt says once it is undone.
 */
export function offerUndo(jobId: string, undo: () => number | null, undoneWords?: string): void {
  steps.set(jobId, { undo, done: false, ...(undoneWords ? { undoneWords } : {}) });
  told();
}

/** For tests: forget every batch. */
export function resetBulk(): void { steps.clear(); told(); }

const PART_WORD: Record<EditPart, TextKey> = {
  light: 'bulkPartLight', colour: 'bulkPartColour', detail: 'bulkPartDetail', masks: 'bulkPartMasks', heal: 'bulkPartHeal', crop: 'bulkPartCrop',
};
export const partWord = (part: EditPart): string => T[PART_WORD[part]];

/** The receipt as a job: the change is already made; the job carries its words and the batch's Undo. */
function receipt(engine: BulkEngine, name: string, count: number, notes: string[], undo: () => number): string {
  const jobId = engine.startTask({
    kind: 'batch', name, total: count,
    run: async (report) => { report(count, count); return { failed: [], notes }; },
  });
  steps.set(jobId, { undo, done: false });
  told();
  return jobId;
}

export interface BatchResult { count: number; jobId: string | null }

/**
 * Set one subject name on these photos (null or empty: take the person's own name off, so the suggestion shows again).
 * One engine call, one receipt, one Undo. Photos that already have that name are left out.
 */
export function setSubjectForPhotos(engine: BulkEngine, ids: readonly string[], typed: string | null): BatchResult {
  const byId = new Map(engine.snapshot().photos.map((photo) => [photo.id, photo] as const));
  const name = cleanSubjectName(typed);
  const batch = subjectNameBatch(ids.filter((id) => byId.has(id)), name, (id) => personNameOf(byId.get(id)));
  if (!batch.apply.length) return { count: 0, jobId: null };
  const count = engine.setSubjectNames(batch.apply);
  if (count === 0) return { count: 0, jobId: null };
  const title = name ? say('bulkSubjectJob', { name }) : T.bulkSubjectJobCleared;
  // Undo puts back only the photos whose own name is still the batch's: a name the person typed since is kept.
  const undo = () => {
    const now = new Map(engine.snapshot().photos.map((photo) => [photo.id, photo] as const));
    const still = batch.undo.filter((change) => cleanSubjectName(personNameOf(now.get(change.id))) === name);
    if (still.length) engine.setSubjectNames(still);
    return still.length;
  };
  const jobId = receipt(engine, title, batch.apply.length, [say('bulkReceipt', { count: batch.apply.length })], undo);
  return { count: batch.apply.length, jobId };
}

/**
 * Add typed keywords and/or a collection to these photos (what they had is kept). One receipt; Undo puts back each
 * photo's keywords and collections as they were before.
 */
export function tagPhotos(engine: BulkEngine, ids: readonly string[], typedKeywords: string, collectionName: string): BatchResult {
  if (!engine.setTags) return { count: 0, jobId: null };
  const setTags = engine.setTags;
  const words = parseKeywords(typedKeywords);
  const collection = cleanCollection(collectionName);
  if (!words.length && !collection) return { count: 0, jobId: null };
  const byId = new Map(engine.snapshot().photos.map((photo) => [photo.id, photo] as const));
  const before = ids.filter((id) => byId.has(id)).map((id) => ({
    id, keywords: byId.get(id)!.keywords ?? [], collections: byId.get(id)!.collections ?? [],
  }));
  const count = setTags(before.map((photo) => ({
    id: photo.id,
    ...(words.length ? { keywords: addKeywords(photo.keywords, words) } : {}),
    ...(collection ? { collections: addCollection(photo.collections, collection) } : {}),
  })));
  if (count === 0) return { count: 0, jobId: null };
  const undo = () => setTags(before);
  const jobId = receipt(engine, say('bulkTagsDone', { count }), count, [say('bulkReceipt', { count })], undo);
  return { count, jobId };
}

const signatureOf = (photo: V3Photo | undefined) => (photo ? editSignature(photo.edit) : null);

/**
 * Copy the chosen parts of one photo's edits to these photos (the source itself is left out). One receipt, and Undo
 * steps back each photo that is still as the batch left it.
 */
export function applyEditsToPhotos(engine: BulkEngine, sourceId: string, ids: readonly string[], parts: readonly EditPart[]): BatchResult {
  const before = new Map(engine.snapshot().photos.map((photo) => [photo.id, photo] as const));
  const source = before.get(sourceId);
  const targets = [...new Set(ids)].filter((id) => id !== sourceId && before.has(id));
  if (!source || !targets.length || !parts.length) return { count: 0, jobId: null };
  const count = engine.copyEditTo(sourceId, targets, parts);
  if (count === 0) return { count: 0, jobId: null };
  const after = new Map(engine.snapshot().photos.map((photo) => [photo.id, photo] as const));
  // Only photos the copy really changed are stepped back (a photo that could not take the edit is never undone).
  const changed = targets.filter((id) => signatureOf(after.get(id)) !== signatureOf(before.get(id)));
  const left = new Map(changed.map((id) => [id, signatureOf(after.get(id))] as const));
  const undo = () => {
    const now = new Map(engine.snapshot().photos.map((photo) => [photo.id, photo] as const));
    let back = 0;
    for (const [id, signature] of left) {
      // Changed again since the batch: the person's later change is kept.
      if (signatureOf(now.get(id)) !== signature) continue;
      engine.undo(id);
      back += 1;
    }
    return back;
  };
  const notes = [say('bulkReceipt', { count }), say('bulkReceiptParts', { parts: parts.map(partWord).join(', ') })];
  const jobId = receipt(engine, say('bulkApplyJob', { name: source.name }), count, notes, undo);
  return { count, jobId };
}

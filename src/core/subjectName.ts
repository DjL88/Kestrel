/**
 * A photo's subject name, kept apart from how sure it is (owner, 1 Dec 2026: "the subject field should not be
 * 'probably Puffin' it should be 'Puffin' with an indicator next to it and the ability to overtype").
 *
 * - `name` is only ever the name ("Atlantic Puffin", "Spitfire"), never wrapped in "may be" or "probably": the
 *   interface puts its own "Not sure — check" marker beside it when `sure` is false.
 * - `source` says who named it: 'model' (the species pack's suggestion) or 'person' (typed or chosen by the person).
 * - A person's name always wins and is always sure: a later model run never overwrites it (`resolveSubjectName`).
 * - A model's name is sure only at SPECIES_SURE_SHARE or more, and even then it stays a suggestion (its tooltip says
 *   so). Below that it is shown with the marker. Unknown stays unknown (null).
 * Pure: no DOM, no model.
 */
import { speciesShown, type SpeciesGuess, type SubjectKind } from './subjectKinds';

export type SubjectNameSource = 'model' | 'person';

export interface SubjectName {
  /** The plain name, never "may be …". */
  name: string;
  /** False: show the "Not sure — check" marker beside the name. A person's name is always sure. */
  sure: boolean;
  source: SubjectNameSource;
  /** The scientific name, when the species pack gave one. */
  scientific?: string;
}

/** The longest name kept (a typed name is cut here, never refused). */
export const SUBJECT_NAME_MAX = 120;

/** A typed name tidied: trimmed, inner runs of spaces made one, cut to the limit. Empty means "no name of my own". */
export function cleanSubjectName(typed: string | null | undefined): string | null {
  if (typeof typed !== 'string') return null;
  const tidy = typed.replace(/\s+/g, ' ').trim().slice(0, SUBJECT_NAME_MAX).trim();
  return tidy ? tidy : null;
}

/** The species pack's suggestion as a name with its certainty, or null when it named nothing. */
export function modelSubjectName(species: SpeciesGuess | 'unknown' | null | undefined, kind: SubjectKind | null = null): SubjectName | null {
  const shown = speciesShown(species, kind);
  if (!shown) return null;
  const scientific = species && species !== 'unknown' ? species.scientific?.trim() : '';
  return { name: shown.name, sure: shown.sure, source: 'model', ...(scientific ? { scientific } : {}) };
}

/** The name a person gave, sure and theirs; null when they gave none (an empty field). */
export function personSubjectName(typed: string | null | undefined): SubjectName | null {
  const name = cleanSubjectName(typed);
  return name ? { name, sure: true, source: 'person' } : null;
}

/** The name shown: the person's when they gave one (a model never overwrites it), else the model's suggestion. */
export function resolveSubjectName(person: string | null | undefined, model: SubjectName | null): SubjectName | null {
  return personSubjectName(person) ?? model;
}

/** Same name, certainty and source (so a snapshot only changes when something a person can see did). */
export function sameSubjectName(a: SubjectName | null | undefined, b: SubjectName | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.name === b.name && a.sure === b.sure && a.source === b.source && (a.scientific ?? '') === (b.scientific ?? '');
}

/** The name a group may be named after: only a sure one (a person's, or a model's sure suggestion). */
export const sureSubjectName = (name: SubjectName | null | undefined): string | null => (name?.sure ? name.name : null);

export interface SubjectNameChange { id: string; name: string | null }

/**
 * One batch of name changes ("Set subject…" on several photos, or one overtype), and the batch that undoes it: each photo
 * goes back to the person's own name it had before (null = none, so the model's suggestion shows again). Photos whose
 * name would not change are left out, so the receipt counts only real changes.
 */
export function subjectNameBatch(
  ids: readonly string[],
  typed: string | null,
  personNameOf: (id: string) => string | null | undefined,
): { apply: SubjectNameChange[]; undo: SubjectNameChange[] } {
  const name = cleanSubjectName(typed);
  const apply: SubjectNameChange[] = [];
  const undo: SubjectNameChange[] = [];
  for (const id of new Set(ids)) {
    const before = cleanSubjectName(personNameOf(id));
    if (before === name) continue;
    apply.push({ id, name });
    undo.push({ id, name: before });
  }
  return { apply, undo };
}

/** Names offered as you type: those that contain every typed word, names that start with it first, then shorter ones. */
export function suggestSubjectNames(typed: string, names: readonly string[], limit = 8): string[] {
  const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const query = fold(typed.trim());
  if (query.length < 2) return [];
  const words = query.split(/\s+/);
  const seen = new Set<string>();
  const ranked: { name: string; rank: number }[] = [];
  for (const name of names) {
    const folded = fold(name);
    if (!folded || seen.has(folded)) continue;
    if (!words.every((word) => folded.includes(word))) continue;
    seen.add(folded);
    const rank = folded.startsWith(query) ? 0 : folded.split(/[\s-]+/).some((part) => part.startsWith(words[0])) ? 1 : 2;
    ranked.push({ name, rank });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name));
  return ranked.slice(0, limit).map((item) => item.name);
}

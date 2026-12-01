/**
 * Subject kinds and species in the session's language (src/core/subjectKinds.ts; words in src/i18n/areas/v3/found.ts).
 * Species names reuse V2's translated tables (src/core/speciesNames.ts, src/providers/speciesNames.ts: IOC bird names,
 * Wikidata mammal and family names in 14 languages), so a German reader sees "Papageitaucher", not "Atlantic Puffin".
 * Where no table has a local name the scientific name is shown (never a guessed translation), as in V2.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { language } from '../../i18n/messages';
import { kindWordKey, pluralEn, SUBJECT_KINDS, type SubjectKind } from '../../core/subjectKinds';
import { displaySpeciesName, type SpeciesNameIndex } from '../../core/speciesNames';
import { loadSpeciesNames, onSpeciesNamesLoaded, speciesNameIndex } from '../../providers/speciesNames';
import { T } from './text';

/** A kind's plural name ("Birds") in the session's language. */
export const kindWord = (kind: SubjectKind): string => (T as unknown as Record<string, string>)[kindWordKey(kind)] ?? kind;

const isEnglish = (lang: string) => /^en\b/i.test(lang);

/**
 * A stored species name (English common, as the species pack and V2 store it) in the reader's language: the local name,
 * else the scientific name; as stored while the names are loading or when no table knows it.
 */
export function speciesWord(name: string, names: SpeciesNameIndex | undefined = speciesNameIndex(), scientific?: string): string {
  // The scientific name is the surer key (the pack's English spelling can differ from the IOC list's); else the common name.
  if (scientific && names?.lookup(scientific.trim())) return displaySpeciesName(scientific, names).name;
  return displaySpeciesName(name, names).name;
}

/**
 * A species group's name: the English plural in English ("Atlantic Puffins"); in other languages the translated name
 * as given (plural rules differ, so it is never guessed).
 */
export const pluralSpecies = (name: string, names: SpeciesNameIndex | undefined = speciesNameIndex(), lang: string = language): string =>
  (isEnglish(lang) ? pluralEn(name) : speciesWord(name, names));

/** Does the pipeline name a species for this photo (so the translated names are worth loading)? */
export const hasSpeciesGuess = (photo: { found?: { species?: unknown } | null }): boolean => {
  const species = photo.found?.species;
  return Boolean(species) && species !== 'unknown';
};

/**
 * The translated species names, loaded once on first need (English needs none), and a re-render when they arrive.
 * Returns the current index so a caller's memo can depend on it.
 */
export function useSpeciesNames(needed: boolean): SpeciesNameIndex | undefined {
  const names = useSyncExternalStore(onSpeciesNamesLoaded, speciesNameIndex, speciesNameIndex);
  useEffect(() => { if (needed && !isEnglish(language)) void loadSpeciesNames(language); }, [needed]);
  return names;
}

/** The default group names in the session's language, for src/core/shootGroups.ts's keys. */
export const groupWords = (): Record<string, string> => ({
  groupPart: T.chGroupPart, groupSubject: T.chGroupSubject, groupNoSubject: T.chGroupNoSubject, groupAll: T.chGroupAll,
  groupNoCamera: T.chGroupNoCamera, groupNoLens: T.chGroupNoLens, groupPlace: T.placeNear, groupNoPlace: T.chGroupNoPlace,
  chGroupKinds: T.chGroupKinds, chGroupNamedOf: T.chGroupNamedOf,
  ...Object.fromEntries(SUBJECT_KINDS.map((kind) => [kindWordKey(kind), kindWord(kind)])),
});

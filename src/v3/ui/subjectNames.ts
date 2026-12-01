/**
 * Subject names on V3's screens: the name with its certainty for a photo (src/core/subjectName.ts), what a screen reader
 * says, and the names offered as you type. Suggestions reuse V2's lists: every species the app can name (with the
 * person's language where V2 has it, src/providers/speciesNames.ts) and the aircraft and vehicle types V2 recognises
 * (src/assets/vehicle/labels.json; type names are proper names, the same in every language). Both load on first use only.
 */
import type { V3Photo, V3SubjectName } from '../contract';
import { isSubjectKind, type SubjectKind } from '../../core/subjectKinds';
import { modelSubjectName, suggestSubjectNames } from '../../core/subjectName';
import type { SpeciesNameIndex } from '../../core/speciesNames';
import { language } from '../../i18n/messages';
import { loadSpeciesNames, speciesNameIndex } from '../../providers/speciesNames';
import { speciesWord } from './subjectWords';
import { say } from './text';

/** The photo's subject name: the engine's when it sent one, else worked out from what the pipeline found. */
export function subjectNameOf(photo: Pick<V3Photo, 'found' | 'subjectName'>): V3SubjectName | null {
  if (photo.subjectName !== undefined) return photo.subjectName ?? null;
  const kind: SubjectKind | null = isSubjectKind(photo.found?.kind) ? photo.found!.kind as SubjectKind : null;
  return modelSubjectName(photo.found?.species ?? null, kind);
}

/** The name the person gave this photo, or null (a model's suggestion is not theirs). */
export const personNameOf = (photo: Pick<V3Photo, 'found' | 'subjectName'> | null | undefined): string | null => {
  const name = photo ? subjectNameOf(photo) : null;
  return name?.source === 'person' ? name.name : null;
};

/**
 * The name as shown: a species suggestion in the reader's language (V2's translated names, else the scientific name;
 * src/v3/ui/subjectWords.ts), a person's name exactly as they typed it.
 */
export function shownSubjectName(name: V3SubjectName | null, names: SpeciesNameIndex | undefined = speciesNameIndex()): V3SubjectName | null {
  if (!name || name.source !== 'model') return name;
  return { ...name, name: speciesWord(name.name, names, name.scientific) };
}

/** What a screen reader hears: the plain name, with "not sure" after it when it is not. */
export function spokenSubjectName(name: V3SubjectName | null): string | null {
  if (!name) return null;
  return name.sure ? name.name : say('subjectNotSureSpoken', { name: name.name });
}

let names: Promise<string[]> | null = null;

/** Every name offered as you type, loaded once (about 2 MB of species names, fetched only when a person types). */
export function loadSuggestionNames(): Promise<string[]> {
  names ??= (async () => {
    const [{ loadSpeciesSearchData }, vehicles] = await Promise.all([
      import('../../providers/speciesSearchData'),
      import('../../assets/vehicle/labels.json').then((file) => (file.default ?? file) as { types?: { name?: unknown }[] }).catch(() => ({ types: [] })),
    ]);
    const [species, index] = await Promise.all([loadSpeciesSearchData(), loadSpeciesNames(language).catch(() => undefined)]);
    const local = (scientific: string, common: string) => index?.lookup(scientific)?.local ?? common;
    const out: string[] = [];
    for (const entry of species.entries) out.push(local(entry.scientific, entry.common));
    for (const type of vehicles.types ?? []) if (typeof type.name === 'string' && type.name) out.push(type.name);
    if (!out.length) names = null; // try again next time (offline first use, files missing)
    return out;
  })();
  return names;
}

/** Up to eight names for what was typed; empty until the lists have loaded or fewer than two letters are typed. */
export const suggestionsFor = (typed: string, all: readonly string[]): string[] => suggestSubjectNames(typed, all, 8);

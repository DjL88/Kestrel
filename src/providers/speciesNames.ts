import { buildSpeciesNameIndex, type SpeciesNameIndex, type SpeciesNameTable } from '../core/speciesNames';

/**
 * Loads species names for the session's language once, on demand, from `public/models/species-names/` (built by
 * `tools/species/make_names.mjs` and `family_names.mjs`): `index.json` (every species, scientific and English, about
 * 0.5 MB), `families.json` (family names in every language, about 45 KB) and, where the
 * IOC list covers the language, `<code>.json` (about 0.45 MB). English needs neither. Another source, such as the owner's
 * own translation database, can be laid over the IOC names with `addSpeciesNameTable`; it then wins.
 */
let index: SpeciesNameIndex | undefined;
let loading: Promise<SpeciesNameIndex | undefined> | undefined;
let loaded: SpeciesNameTable | undefined;
let loadedLanguage = '';
const extra: SpeciesNameTable[] = [];
const listeners = new Set<() => void>();

/** Languages with a names file (IOC bird names and Wikidata mammal names); others show the scientific name. */
export const NAME_LANGUAGES = ['da', 'nl', 'fi', 'fr', 'de', 'it', 'nb', 'pt', 'es', 'sv', 'is', 'cy', 'gd', 'ga'];

export function speciesNameIndex(): SpeciesNameIndex | undefined {
  return index;
}

export function onSpeciesNamesLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function rebuild() {
  index = buildSpeciesNameIndex(loadedLanguage, [...extra, ...(loaded ? [loaded] : [])]);
  for (const listener of listeners) listener();
}

/** Lays another name table over the IOC names (first wins), for example the owner's own database. */
export function addSpeciesNameTable(table: SpeciesNameTable) {
  extra.unshift(table);
  if (loadedLanguage) rebuild();
}

export interface IndexFile { attribution: string; source: string; species: ([string, string] | [string])[]; families?: [string, string][] }
export interface LanguageFile { names: Record<string, string> }
export interface FamiliesFile { names: Record<string, Record<string, string>> }

/**
 * One language's table from the three files (pure; V2 and V3 both read names through it). Throws when the files are not
 * in the expected format.
 */
export function speciesNameTable(language: string, all: IndexFile, local: LanguageFile, familyNames: FamiliesFile): SpeciesNameTable {
  const families = familyNames.names?.[language.split('-')[0]] ?? {};
  if (!Array.isArray(all.species) || typeof local.names !== 'object') throw new Error('species names are not in the expected format');
  return { source: all.source, attribution: all.attribution, language, names: [
    // A species with no English name is stored once, as its scientific name.
    ...all.species.map(([scientific, english]): [string, string, string | null] => [scientific, english ?? scientific, local.names[scientific] ?? null]),
    // A photo named only by family ("Owls") shows the family's local name, else the scientific family.
    ...(all.families ?? []).map(([scientific, english]): [string, string, string | null] => [scientific, english, families[scientific] ?? null]),
  ] };
}

export function loadSpeciesNames(language: string): Promise<SpeciesNameIndex | undefined> {
  if (language === 'en' || language.startsWith('en-')) return Promise.resolve(undefined);
  const code = language.split('-')[0];
  loading ??= (async () => {
    try {
      const base = `${(import.meta.env?.BASE_URL as string | undefined) ?? '/'}models/species-names/`;
      const read = async <T>(name: string): Promise<T> => {
        const response = await fetch(`${base}${name}`);
        if (!response.ok) throw new Error(`${name} ${response.status}`);
        return response.json() as Promise<T>;
      };
      const [all, local, familyNames] = await Promise.all([
        read<IndexFile>('index.json'),
        NAME_LANGUAGES.includes(code) ? read<LanguageFile>(`${code}.json`).catch((): LanguageFile => ({ names: {} })) : Promise.resolve<LanguageFile>({ names: {} }),
        // Family names (Wikidata, CC0, plus drafts for common families), about 45 KB for every language together.
        read<FamiliesFile>('families.json').catch((): FamiliesFile => ({ names: {} })),
      ]);
      loaded = speciesNameTable(language, all, local, familyNames);
      loadedLanguage = language;
      rebuild();
    } catch (error) {
      // Without the files the stored names are shown as they are; nothing else changes.
      console.warn('Species names unavailable for', language, error);
      loading = undefined;
    }
    return index;
  })();
  return loading;
}

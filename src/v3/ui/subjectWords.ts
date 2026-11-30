/** Subject kinds and species in the session's language (src/core/subjectKinds.ts; words in src/i18n/areas/v3/found.ts). */
import { language } from '../../i18n/messages';
import { kindWordKey, pluralEn, SUBJECT_KINDS, type SubjectKind } from '../../core/subjectKinds';
import { T } from './text';

/** A kind's plural name ("Birds") in the session's language. */
export const kindWord = (kind: SubjectKind): string => (T as unknown as Record<string, string>)[kindWordKey(kind)] ?? kind;

/** A species group is named in the plural in English ("Atlantic Puffins"); other languages show the name as given. */
export const pluralSpecies = (name: string): string => (/^en\b/i.test(language) ? pluralEn(name) : name);

/** The default group names in the session's language, for src/core/shootGroups.ts's keys. */
export const groupWords = (): Record<string, string> => ({
  groupPart: T.chGroupPart, groupSubject: T.chGroupSubject, groupNoSubject: T.chGroupNoSubject, groupAll: T.chGroupAll,
  groupNoCamera: T.chGroupNoCamera, groupNoLens: T.chGroupNoLens,
  chGroupKinds: T.chGroupKinds,
  ...Object.fromEntries(SUBJECT_KINDS.map((kind) => [kindWordKey(kind), kindWord(kind)])),
});

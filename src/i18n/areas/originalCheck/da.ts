import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  checking: `Kontrollerer originalen`,
  changed: `Originalen er ændret`,
  checkingHint: `Du kan allerede vælge, lægge til side og bedømme den. Eksport og Auto venter, til hele filen er kontrolleret.`,
  changedHint: `Denne fil er ikke den, der blev tilføjet. Forbind originalen igen, før du redigerer eller eksporterer den.`,
  task: (n: number) => plural(n, { one: `Kontrollerer 1 original`, other: `Kontrollerer ${n} originaler` }),
  group: `Kontrollerer originaler`,
  stage: `Læser hele originalen`,
  unreadable: (name: string) => `${name} kunne ikke læses, så den er ikke kontrolleret endnu. Eksporten venter på den.`,
  waitExport: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Derefter starter eksporten.`, other: `Først kontrolleres ${n} originaler. Derefter starter eksporten.` }),
  waitCull: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Derefter starter den automatiske udvælgelse.`, other: `Først kontrolleres ${n} originaler. Derefter starter den automatiske udvælgelse.` }),
  notExported: (names: string) => `Ikke eksporteret, fordi originalen er ændret eller ikke kunne kontrolleres: ${names}.`,
  changedNotice: (name: string) => `${name} er ikke den tilføjede fil, så Auto så ikke på den. Forbind originalen igen.`,
};

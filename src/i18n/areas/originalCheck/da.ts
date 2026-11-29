import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Danish. DRAFT: written without a native speaker's check. */
export const da: AreaTranslation<typeof source> = {
  checking: `Kontrollerer originalen`,
  changed: `Originalen er ændret`,
  unchecked: `Ikke kontrolleret endnu`,
  checkingHint: `Du kan allerede vælge, lægge til side og bedømme den. Eksport og Auto venter, til hele filen er kontrolleret.`,
  changedHint: `Denne fil er ikke den, der blev tilføjet. Fjern billedet, og tilføj filen igen for at arbejde med det.`,
  uncheckedHint: `Hele filen er ikke kontrolleret. Eksport og Auto kontrollerer den først og udelader den, hvis den ikke kan læses.`,
  task: (n: number) => plural(n, { one: `Kontrollerer 1 original`, other: `Kontrollerer ${n} originaler` }),
  group: `Kontrollerer originaler`,
  stage: `Læser hele originalen`,
  unreadable: (name: string) => `${name} kunne ikke læses, så den er ikke kontrolleret endnu. Den eksporteres ikke, før den er kontrolleret.`,
  waitExport: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Derefter starter eksporten.`, other: `Først kontrolleres ${n} originaler. Derefter starter eksporten.` }),
  waitCull: (n: number) => plural(n, { one: `Først kontrolleres 1 original. Derefter starter den automatiske udvælgelse.`, other: `Først kontrolleres ${n} originaler. Derefter starter den automatiske udvælgelse.` }),
  waitAuto: `Denne original kontrolleres først. Derefter starter Auto.`,
  someNames: (names: string, more: number) => (more > 0 ? `${names} og ${more} mere` : names),
  notExported: (n: number, names: string) => plural(n, { one: `1 billede blev ikke eksporteret, fordi originalen er ændret eller ikke kunne kontrolleres: ${names}.`, other: `${n} billeder blev ikke eksporteret, fordi originalerne er ændret eller ikke kunne kontrolleres: ${names}.` }),
  nothingExported: (n: number, names: string) => plural(n, { one: `Intet blev eksporteret, fordi originalen er ændret eller ikke kunne kontrolleres: ${names}.`, other: `Intet blev eksporteret, fordi originalerne er ændret eller ikke kunne kontrolleres: ${names}.` }),
  leftForReview: (n: number) => plural(n, { one: `1 billede venter på gennemsyn, fordi originalen ikke er kontrolleret endnu.`, other: `${n} billeder venter på gennemsyn, fordi originalerne ikke er kontrolleret endnu.` }),
  changedNotice: (name: string) => `${name} er ikke den tilføjede fil, så Auto så ikke på den. Fjern den, og tilføj filen igen.`,
  reconnectChanged: (n: number) => plural(n, { one: `Originalen til dette billede er ændret, efter det blev tilføjet, så det kan ikke forbindes igen. Fjern det, og tilføj filen igen.`, other: `Originalerne til ${n} billeder er ændret, efter de blev tilføjet, så de kan ikke forbindes igen. Fjern dem, og tilføj filerne igen.` }),
};

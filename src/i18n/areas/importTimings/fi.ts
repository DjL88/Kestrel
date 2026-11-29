import { plural } from '../../../core/locale';
import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Finnish. DRAFT: written without a native speaker's check. */
export const fi: AreaTranslation<typeof source> = {
  heading: `Tuonnin ajat`,
  hint: `Kuinka kauan viimeisimmän tuonnin kukin vaihe kesti tällä laitteella, raporttiin liitettäväksi. Kuvia tai tiedostonimiä ei ole mukana.`,
  none: `Mitään ei ole tuotu sovelluksen avaamisen jälkeen.`,
  running: (n: number) => plural(n, { one: `${n} kuvan tuonti on vielä käynnissä. Jos kopioit nyt, saat tähänastiset ajat.`, other: `${n} kuvan tuonti on vielä käynnissä. Jos kopioit nyt, saat tähänastiset ajat.` }),
  finished: (n: number, seconds: string) => plural(n, { one: `Viimeisin tuonti: ${n} kuva lisätty ${seconds} sekunnissa.`, other: `Viimeisin tuonti: ${n} kuvaa lisätty ${seconds} sekunnissa.` }),
  stopped: (n: number, seconds: string) => plural(n, { one: `Viimeisin tuonti keskeytettiin: ${n} kuva lisätty ${seconds} sekunnissa.`, other: `Viimeisin tuonti keskeytettiin: ${n} kuvaa lisätty ${seconds} sekunnissa.` }),
  failed: (n: number, seconds: string) => plural(n, { one: `Viimeisimmässä tuonnissa oli ongelmia: ${n} kuva lisätty ${seconds} sekunnissa. Joitakin kuvia ei voitu lisätä.`, other: `Viimeisimmässä tuonnissa oli ongelmia: ${n} kuvaa lisätty ${seconds} sekunnissa. Joitakin kuvia ei voitu lisätä.` }),
  copy: `Kopioi tuonnin ajat`,
  copied: `Tuonnin ajat kopioitu.`,
  copyFailed: `Kopiointi ei onnistunut. Valitse alla olevat ajat ja kopioi ne.`,
};

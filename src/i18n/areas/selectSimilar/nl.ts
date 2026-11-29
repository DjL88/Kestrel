import type { AreaTranslation } from '../../localise';
import type { source } from './source';

/** Dutch (u). DRAFT: written without a native speaker's check. */
export const nl: AreaTranslation<typeof source> = {
  tool: `Vergelijkbaar gebied selecteren`,
  about: `Selecteert aangrenzende pixels met een kleur en helderheid die lijken op de plek waarop u tikt. Het vindt of omlijnt het onderwerp niet.`,
  start: `Vergelijkbaar gebied selecteren`,
  reading: `De foto wordt klaargezet…`,
  ready: `Tik op een gebied in de foto. Aangrenzende pixels met een vergelijkbare kleur en helderheid worden geselecteerd.`,
  removeHint: `In de modus Verwijderen, of met Alt ingedrukt, haalt een tik een gebied weg.`,
  working: `De selectie wordt bijgewerkt…`,
  scope: `Waarop u tikt`,
  scopeObject: `Voorwerp of vlak`,
  scopeBackground: `Lucht of achtergrond`,
  scopeNote: `Lucht of achtergrond volgt zachte kleurovergangen, zoals in een lucht. Op een onderwerp kan het te ver uitlopen.`,
  areas: (n: number) => `Geselecteerde gebieden: ${n}`,
  newArea: `Nieuw gebied`,
  tapLayer: `Tik hier om een vergelijkbaar gebied te selecteren`,
  keyboard: `De pijltjestoetsen verplaatsen de aanwijzer. Enter selecteert daar; Alt en Enter halen een gebied weg.`,
  nothing: `Daar is niets geselecteerd. Probeer een andere plek.`,
  spreads: (pct: number) => `Dat gebied besloeg meer dan ${pct}% van de foto, dus er is niets gewijzigd. Kies voor een lucht of achtergrond Lucht of achtergrond.`,
  large: (pct: number) => `De selectie beslaat ongeveer ${pct}% van de foto. Controleer die voordat u bewerkt.`,
  failed: `Vergelijkbaar gebied selecteren is gestopt. Er is niets gewijzigd.`,
  layerName: `Vergelijkbaar gebied`,
  layerNameOutside: `Buiten het vergelijkbare gebied`,
  nextTap: (scope: string) => `Volgende tik: ${scope}.`,
};
